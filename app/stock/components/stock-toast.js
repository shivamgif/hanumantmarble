'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Clock, XCircle, AlertTriangle } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { plainError } from '@/lib/plain-error.mjs';
import { Checkmark } from '@/components/ui/motion';

const ICONS = {
  reminder: <Clock className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />,
  success: <Checkmark className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />,
  error: <XCircle className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" />,
  warning: <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />,
};

// ponytail: the 4 newest; older ones drop off the end of the stack.
const MAX_STACK = 4;
const GAP = 8;
const PEEK = 8;
let nextId = 0;

function ToastItem({ toast, onDismiss, paused, style, measure }) {
  const { language } = useLanguage();
  const ref = useRef(null);
  const dismiss = useCallback((manual = false) => {
    const el = ref.current;
    const gone = () => onDismiss(toast.id, manual);
    if (!el?.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return gone();
    el.style.pointerEvents = 'none';
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, fill: 'forwards' }).finished.then(gone, gone);
  }, [onDismiss, toast.id]);
  // Errors and retry actions stay until dismissed. Only reminders opt into
  // timing out with an action. Pause while a keyboard or mouse is in the stack.
  const persistent = toast.type === 'error' || (toast.action && !toast.duration);
  useEffect(() => {
    if (persistent || paused) return undefined;
    const timer = setTimeout(dismiss, toast.duration ?? 4000);
    return () => clearTimeout(timer);
  }, [persistent, toast.duration, paused, dismiss]);
  useLayoutEffect(() => {
    const el = ref.current;
    const observer = new ResizeObserver(() => measure(toast.id, el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure, toast.id]);

  return (
    <li
      ref={ref}
      style={style}
      className="pointer-events-auto absolute inset-x-0 top-0 flex items-start gap-2 rounded-lg border border-border bg-popover px-4 py-2 text-popover-foreground shadow-float origin-top transition-[transform,opacity] duration-200 ease-out animate-in fade-in-0 slide-in-from-top-2 motion-reduce:animate-none motion-reduce:transition-none sm:bottom-0 sm:top-auto sm:origin-bottom sm:slide-in-from-bottom-2"
      role={toast.type === 'error' ? 'alert' : 'status'}
    >
      <span className="flex h-5 items-center">{ICONS[toast.type] ?? ICONS.success}</span>
      <p className="flex-1 text-sm font-medium leading-5">
        {toast.type === 'error' ? plainError(toast.message, language) : toast.message}
        {toast.action ? (
          <button type="button" onClick={() => { dismiss(); toast.action.onClick(); }} className="hit-area relative ml-2 rounded-lg font-semibold text-brand-primary underline-offset-4 hover:underline focus-ring">
            {toast.action.label}
          </button>
        ) : null}
      </p>
      <button
        type="button"
        onClick={() => dismiss(true)}
        className="hit-area relative -mr-2 rounded-lg px-2 text-lg leading-none text-muted-foreground transition-colors hover:text-foreground focus-ring"
        aria-label={toast.dismissLabel || (language === 'hi' ? 'बंद करें' : 'Dismiss')}
        title={toast.dismissLabel}
      >
        ×
      </button>
    </li>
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

export function Toaster({ reminder = null }) {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [heights, setHeights] = useState({});
  const dismiss = useCallback((id) => setItems((list) => list.filter((t) => t.id !== id)), []);
  // A reminder waits for an empty stack. It never covers a save or drops an error.
  const showReminder = !items.length && reminder;
  const measure = useCallback((id, h) => setHeights((all) => (all[id] === h ? all : { ...all, [id]: h })), []);

  useEffect(() => {
    const add = (t) => setItems((list) => [...list, { ...t, id: ++nextId }].slice(-MAX_STACK));
    listeners.add(add);
    return () => listeners.delete(add);
  }, []);
  useEffect(() => { if (items.length < 2) setOpen(false); }, [items.length]);
  // A tap anywhere else closes an opened stack (touch has no pointer-leave).
  const stackRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!stackRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  // Newest in front. Closed, the older ones tuck behind it as thin edges;
  // open (hover, focus, or a tap on a phone), they fan out into a list. Phones
  // stack from the top, clear of the save bars at the bottom of forms and
  // sheets; wider screens from the bottom right. --dir flips the direction.
  const shown = showReminder ? [reminder] : [...items].reverse();
  let offset = 0;
  const placed = shown.map((item, i) => {
    const y = open ? offset : i * PEEK;
    offset += (heights[item.id] || 44) + GAP;
    return { item, i, y };
  });
  const front = heights[shown[0]?.id] || 44;
  const height = shown.length ? (open ? offset - GAP : front + Math.min(shown.length - 1, 2) * PEEK) : 0;

  return (
    <section
      ref={stackRef}
      data-toasts=""
      aria-label="Notifications"
      className="pointer-events-none print:hidden fixed inset-x-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[9999] [--dir:1] sm:inset-x-auto sm:bottom-6 sm:right-6 sm:top-auto sm:w-96 sm:[--dir:-1]"
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOpen(true); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') setOpen(false); }}
      onFocus={() => setOpen(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
      onPointerDown={(e) => { if (e.pointerType !== 'mouse' && shown.length > 1 && !e.target.closest('button')) setOpen((was) => !was); }}
    >
      <ol aria-live="polite" className="relative transition-[height] duration-200 ease-out motion-reduce:transition-none" style={{ height }}>
        {placed.map(({ item, i, y }) => (
          <ToastItem
            key={item.id}
            toast={item}
            onDismiss={showReminder ? reminder.onDismiss : dismiss}
            paused={open}
            measure={measure}
            style={{
              zIndex: MAX_STACK - i,
              transform: `translateY(calc(var(--dir) * ${y}px)) scale(${open ? 1 : 1 - i * 0.05})`,
              opacity: !open && i > 2 ? 0 : 1,
            }}
          />
        ))}
      </ol>
    </section>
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
