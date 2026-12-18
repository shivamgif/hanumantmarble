'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { istToday } from '@/lib/attendance.mjs';

// Keep the reminder separate from the notification queue. A punch, account
// change or visit to Attendance removes it immediately, even mid-animation.
export function useClockInReminder({ t, enabled, tenantId, userId }) {
  const router = useRouter();
  const [pending, setPending] = useState(null);
  const seen = useRef(null);
  const key = enabled && tenantId && userId ? `hm-clockin-reminder:${tenantId}:${userId}` : null;

  useEffect(() => {
    setPending(null);
    if (!key) return;
    const controller = new AbortController();
    let lastCheck = 0;
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      const day = istToday();
      if (seen.current === key + day) return;
      try {
        if (localStorage.getItem(key) === day) return setPending(null);
      } catch {}
      if (Date.now() - lastCheck < 5 * 60_000) return;
      lastCheck = Date.now();
      try {
        const res = await fetch('/api/stock/attendance/punch', { cache: 'no-store', signal: controller.signal });
        if (!res.ok) return;
        const status = await res.json();
        if (controller.signal.aborted || day !== istToday() || seen.current === key + day) return;
        setPending(status.tracksAttendance && !status.punchedToday
          ? { key, day, phone: status.phonePunch !== false }
          : null);
      } catch {} // The reminder can wait until the next foreground check.
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', check);
    };
  }, [key]);

  const onDismiss = useCallback((id, manual) => {
    seen.current = id;
    if (manual) {
      try { localStorage.setItem(pending.key, pending.day); } catch {}
    }
    setPending((current) => current === pending ? null : current);
  }, [pending]);

  if (!key || pending?.key !== key) return null;
  return {
    id: key + pending.day,
    type: 'reminder',
    message: t(pending.phone ? 'clockInReminder' : 'clockInReminderDevice'),
    action: pending.phone ? { label: t('clockInNow'), onClick: () => router.push('/stock/attendance') } : null,
    dismissLabel: t('clockInLater'),
    duration: 10000,
    onDismiss,
  };
}
