'use client';

import { useContext, useEffect, useState } from 'react';
import { StockSessionContext } from '@/lib/auth-client';

// One request says who is signed in and what they may do. StockShell starts it as
// its code loads; loadStockUser reads the account from the answer, then the first
// checkAccess below takes the same answer for the role and company.
let primed = null;
async function fetchAccess() {
  const response = await fetch('/api/stock/access', { cache: 'no-store' });
  return { ok: response.ok, status: response.status, body: await response.json().catch(() => ({})) };
}
export function primeStockAccess() {
  if (typeof window !== 'undefined') primed ??= fetchAccess();
}

/** For useAuthUser in StockShell: the signed-in account, or null when signed out. */
export async function loadStockUser() {
  primeStockAccess();
  try {
    const { ok, status, body } = await primed;
    if (ok) return body.sessionUser ?? null;
    primed = null; // Not kept: it would outlive the sign-in that follows.
    if (status === 401) return null;
    throw new Error(body.error || `Access request failed (${status})`);
  } catch (error) {
    primed = null;
    throw error;
  }
}

// The same for the stock page's own data, which would otherwise wait for the
// access answer. Only when /stock itself is opened: on another page it could
// sit unused and be stale by the time someone goes there. Used once (getJson).
export const DASHBOARD_URL = '/api/stock/dashboard?packed=1';
let primedDashboard = null;
export function primeDashboard() {
  if (typeof window !== 'undefined' && window.location.pathname === '/stock') primedDashboard ??= fetch(DASHBOARD_URL).catch(() => null);
}
export function takePrimedDashboard() {
  const early = primedDashboard;
  primedDashboard = null;
  return early;
}

export function useStockAccess(user) {
  // Under StockShell: it already checked access, so reuse that (see StockSessionContext).
  const shared = useContext(StockSessionContext);
  const isShared = shared !== null;
  const [accessLoading, setAccessLoading] = useState(true);
  const [hasResolvedAccessOnce, setHasResolvedAccessOnce] = useState(false);
  const [accessApproved, setAccessApproved] = useState(false);
  const [accessMessage, setAccessMessage] = useState('');
  const [accessRole, setAccessRole] = useState('stock_maintainer');
  const [accessUser, setAccessUser] = useState(null);
  // The company this session is working in, and every company it can switch to.
  const [accessTenant, setAccessTenant] = useState(null);
  const [accessTenants, setAccessTenants] = useState([]);

  // Use the user's stable ID string as the dependency, not the full object.
  // This prevents re-running the check when useAuthUser produces a new user
  // object reference for the same account (e.g. after a background refresh).
  // hasResolvedAccessOnce is intentionally NOT in the dep array — it was
  // previously causing a double-fetch: the effect ran, set it to true, which
  // re-triggered the effect and fetched /api/stock/access a second time.
  const userId = user?.id ?? null;

  useEffect(() => {
    let mounted = true;

    async function checkAccess() {
      if (!userId || isShared) {
        return;
      }

      if (!hasResolvedAccessOnce) {
        setAccessLoading(true);
      }
      
      try {
        const early = primed;
        primed = null;
        const { ok, body: result } = await (early || fetchAccess());

        if (!mounted) {
          return;
        }

        if (!ok) {
          setAccessApproved(false);
          setAccessMessage(result.error || 'Access validation failed');
          setHasResolvedAccessOnce(true);
          return;
        }

        setAccessApproved(Boolean(result.approved));
        setAccessMessage(result.message || '');
        setAccessRole(result.role || 'stock_maintainer');
        setAccessUser(result.user || null);
        setAccessTenant(result.tenant || null);
        setAccessTenants(Array.isArray(result.tenants) ? result.tenants : []);
        setHasResolvedAccessOnce(true);
      } catch (accessError) {
        if (!mounted) {
          return;
        }

        setAccessApproved(false);
        setAccessMessage(accessError.message || 'Access connection error');
        setHasResolvedAccessOnce(true);
      } finally {
        if (mounted) {
          setAccessLoading(false);
        }
      }
    }

    checkAccess();

    return () => {
      mounted = false;
    };
  }, [userId, isShared]); // Only re-run when the actual user identity changes.

  if (isShared) return shared.access;
  return { accessLoading, hasResolvedAccessOnce, accessApproved, accessMessage, accessRole, accessUser, accessTenant, accessTenants };
}
