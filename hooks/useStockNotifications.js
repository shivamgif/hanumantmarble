'use client';

import { useState, useCallback, useEffect } from 'react';

const PUSH_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';

function pushSupported() {
  return Boolean(PUSH_KEY) && typeof window !== 'undefined'
    && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

// The push service wants the VAPID key as raw bytes, not base64url text.
function keyBytes(base64url) {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function patchNotifications(body) {
  return fetch('/api/stock/notifications', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Subscribe this device (idempotent: same endpoint, same row) and tell the server who it belongs to. */
async function syncPushSubscription() {
  await navigator.serviceWorker.register('/push-sw.js');
  // register() resolves while a first-time worker is still installing, and
  // subscribe() throws until it is active.
  const registration = await navigator.serviceWorker.ready;
  const subscription = (await registration.pushManager.getSubscription())
    || (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(PUSH_KEY) }));
  await patchNotifications({ action: 'subscribePush', subscription: subscription.toJSON() });
}

/** Signing out: this device stops getting the previous user's alerts. */
export async function forgetPushOnThisDevice() {
  if (!pushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/push-sw.js');
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    await patchNotifications({ action: 'unsubscribePush', endpoint: subscription.endpoint });
    await subscription.unsubscribe();
  } catch {
    // Signing out must not wait on this.
  }
}

export function useStockNotifications({ user, accessApproved }) {
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  // Approvers only: { invoices, shipments, requests, leave } waiting for them.
  const [waiting, setWaiting] = useState(null);
  const [notificationLoading, setNotificationLoading] = useState(false);
  const [notificationError, setNotificationError] = useState(null);
  const [notificationUpdating, setNotificationUpdating] = useState(false);
  // 'unsupported' | 'default' (not asked yet) | 'granted' | 'denied'
  const [pushPermission, setPushPermission] = useState('unsupported');

  const loadNotifications = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setNotificationLoading(true);
    }

    try {
      const response = await fetch('/api/stock/notifications?limit=60', { cache: 'no-store' });
      const json = await response.json();

      if (!response.ok) {
        throw new Error(json.error || 'Failed to load notifications');
      }

      setNotifications(json.notifications || []);
      setUnreadCount(Number(json.unreadCount || 0));
      // Same counts, same object: every page under the shell reads it.
      setWaiting((now) => (JSON.stringify(now) === JSON.stringify(json.waiting || null) ? now : json.waiting || null));
      setNotificationError(null);
    } catch (err) {
      setNotificationError(err.message);
    } finally {
      if (!silent) {
        setNotificationLoading(false);
      }
    }
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    setNotificationUpdating(true);

    try {
      const response = await patchNotifications({ action: 'markAllRead' });

      const json = await response.json();
      if (!response.ok) {
        throw new Error(json.error || 'Failed to mark notifications read');
      }

      await loadNotifications({ silent: true });
    } catch (err) {
      setNotificationError(err.message);
    } finally {
      setNotificationUpdating(false);
    }
  }, [loadNotifications]);

  const markNotificationRead = useCallback(async (notificationId) => {
    try {
      const response = await patchNotifications({ action: 'markRead', id: notificationId });

      if (!response.ok) {
        const json = await response.json();
        throw new Error(json.error || 'Failed to mark notification read');
      }

      await loadNotifications({ silent: true });
    } catch (err) {
      setNotificationError(err.message);
    }
  }, [loadNotifications]);

  const handleNotificationNavigate = useCallback((notification) => {
    if (!notification?.is_read) {
      markNotificationRead(notification.id);
    }
    setNotificationOpen(false);
  }, [markNotificationRead]);

  // Must run from a tap: that is when Android and iOS show the permission prompt.
  const enablePush = useCallback(async () => {
    try {
      const permission = await Notification.requestPermission();
      setPushPermission(permission);
      if (permission === 'granted') await syncPushSubscription();
    } catch (err) {
      setNotificationError(err.message);
    }
  }, []);

  // Depend on the user's stable ID, not the object reference.
  // This prevents the interval from being torn down and restarted when
  // useAuthUser produces a new user object for the same account.
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!accessApproved || !userId) {
      return;
    }

    loadNotifications();

    if (pushSupported()) {
      setPushPermission(Notification.permission);
      // Re-sync every session: push services rotate endpoints, and another
      // person may have used this device before.
      if (Notification.permission === 'granted') syncPushSubscription().catch(() => {});
    }

    // A hidden tab, or one nobody has touched for 5 minutes, doesn't poll: each
    // poll spends a Netlify call (the monthly cap pauses the site) and keeps the
    // database awake. It catches up when the tab is shown or touched again.
    const IDLE_MS = 5 * 60_000;
    let lastInput = Date.now();
    let lastLoad = Date.now();
    const refresh = () => {
      if (document.hidden || Date.now() - lastLoad < 60_000) return;
      lastLoad = Date.now();
      loadNotifications({ silent: true });
    };
    const onInput = () => {
      const wasIdle = Date.now() - lastInput > IDLE_MS;
      lastInput = Date.now();
      if (wasIdle) refresh();
    };
    const intervalId = setInterval(() => {
      if (Date.now() - lastInput < IDLE_MS) refresh();
    }, 120_000);
    document.addEventListener('visibilitychange', refresh);
    document.addEventListener('pointerdown', onInput);
    document.addEventListener('keydown', onInput);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', refresh);
      document.removeEventListener('pointerdown', onInput);
      document.removeEventListener('keydown', onInput);
    };
  }, [accessApproved, userId, loadNotifications]);

  // The app icon's badge, where the platform has one (desktop, iOS home screen).
  // Android shows a dot for alerts in the tray instead and ignores this.
  useEffect(() => {
    if (!('setAppBadge' in navigator)) return;
    (unreadCount > 0 ? navigator.setAppBadge(unreadCount) : navigator.clearAppBadge()).catch(() => {});
  }, [unreadCount]);

  return {
    notificationOpen,
    setNotificationOpen,
    notifications,
    unreadCount,
    waiting,
    loadNotifications,
    notificationLoading,
    notificationError,
    notificationUpdating,
    markAllNotificationsRead,
    handleNotificationNavigate,
    pushPermission,
    enablePush,
  };
}
