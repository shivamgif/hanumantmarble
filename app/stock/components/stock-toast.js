'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, XCircle, AlertTriangle } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { plainError } from '@/lib/plain-error.mjs';

const ICONS = {
  success: <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />,
  error: <XCircle className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" />,
  warning: <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />,
};

// ponytail: the 4 newest; older ones drop off the top of the stack.
const MAX_STACK = 4;
let nextId = 0;

function ToastItem({ toast, onDismiss }) {
  const { language } = useLanguage();
  const dismiss = useCallback(() => onDismiss(toast.id), [onDismiss, toast.id]);
  // Errors stay until dismissed. Auto-hiding the one message someone has to
  // act on is how a failed save goes unnoticed. So does one with an action.
  useEffect(() => {
    if (toast.type === 'error' || toast.action) return undefined;
    const timer = setTimeout(dismiss, 4000);
    return () => clearTimeout(timer);
  }, [toast.type, toast.action, dismiss]);

  return (
    <div
      className="pointer-events-auto flex w-full items-start gap-2 rounded-lg border border-border bg-popover px-4 py-2 text-popover-foreground shadow-float animate-in fade-in-0 slide-in-from-bottom-2 duration-150"
      role={toast.type === 'error' ? 'alert' : 'status'}
    >
      <span className="flex h-5 items-center">{ICONS[toast.type] ?? ICONS.success}</span>
      <p className="flex-1 text-sm font-medium leading-5">
        {toast.type === 'error' ? plainError(toast.message, language) : toast.message}
        {toast.action ? (
          <button type="button" onClick={() => { dismiss(); toast.action.onClick(); }} className="ml-2 rounded-lg font-semibold text-brand-primary underline-offset-4 hover:underline focus-ring">
            {toast.action.label}
          </button>
        ) : null}
      </p>
      <button
        type="button"
        onClick={dismiss}
        className="-mr-2 rounded-lg px-2 text-lg leading-none text-muted-foreground transition-colors hover:text-foreground focus-ring"
        aria-label="Dismiss"
      >
        ×
      </button>
    </div>
  );
}

// One stack for the whole app, mounted once in the stock shell. Call
// `toast.success(msg)` / `toast.error(msg)` / `toast.warning(msg)` from
// anywhere, or `toast({ type, message, action })`. `action: { label, onClick }`
// adds one button, for a failure worth retrying.
const listeners = new Set();
export function toast(t) {
  if (!t?.message) return;
  listeners.forEach((fn) => fn(t));
}
toast.success = (message, extra) => toast({ type: 'success', message, ...extra });
toast.error = (message, extra) => toast({ type: 'error', message, ...extra });
toast.warning = (message, extra) => toast({ type: 'warning', message, ...extra });

export function Toaster() {
  const [items, setItems] = useState([]);
  const dismiss = useCallback((id) => setItems((list) => list.filter((t) => t.id !== id)), []);

  useEffect(() => {
    const add = (t) => setItems((list) => [...list, { ...t, id: ++nextId }].slice(-MAX_STACK));
    listeners.add(add);
    return () => listeners.delete(add);
  }, []);

  return (
    <div className="pointer-events-none fixed bottom-6 right-6 z-[9999] flex w-[min(24rem,calc(100vw-3rem))] flex-col items-end gap-2" aria-live="polite">
      {items.map((item) => (
        <ToastItem key={item.id} toast={item} onDismiss={dismiss} />
      ))}
    </div>
  );
}

// Older pages pass a fresh `toast` object as a prop; forward it to the stack.
export function StockToast({ toast: t }) {
  useEffect(() => { if (t) toast(t); }, [t]);
  return null;
}

// For `{ type, message }` notice state: every notice but 'loading' becomes a toast.
export function useToastNotice(notice) {
  useEffect(() => { if (notice && notice.type !== 'loading') toast(notice); }, [notice]);
}
