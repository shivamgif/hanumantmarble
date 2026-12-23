'use client';

import { useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { cn } from '@/lib/utils';

// Shared motion pieces, adapted from the catalogue without Framer Motion: CSS
// transitions, SVG strokes and the Web Animations API. Same curve as
// tailwind.config.js and --ease-out. Each one stands still under reduced motion.
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

export const reducedMotion = () => typeof window !== 'undefined'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Success tick: the ring, then the check, drawn in 220ms (globals.css .draw-check). */
export function Checkmark({ className }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={cn('draw-check', className)}>
      <circle cx="12" cy="12" r="10" pathLength="1" transform="rotate(-90 12 12)" />
      <path d="M7.5 12.5l3 3 6-6.5" pathLength="1" />
    </svg>
  );
}

const DIGIT = '1.15em';

function Digit({ value }) {
  return (
    <span className="inline-block overflow-hidden align-bottom" style={{ height: DIGIT }}>
      <span className="block transition-transform duration-250 ease-out motion-reduce:transition-none" style={{ transform: `translateY(calc(-${value} * ${DIGIT}))` }}>
        {'0123456789'.split('').map((n) => <span key={n} className="block text-center" style={{ height: DIGIT, lineHeight: DIGIT }}>{n}</span>)}
      </span>
    </span>
  );
}

/**
 * A number whose digits roll to a new value (250ms). It renders at rest, so
 * only a later change moves. For settled figures (goal, analytics tiles),
 * never for a total that changes while someone types.
 */
export function Odometer({ value, format = (n) => Number(n || 0).toLocaleString('en-IN'), className }) {
  const text = typeof value === 'string' ? value : format(value); // a string is shown as already formatted
  return (
    <span className={cn('inline-flex tabular-nums', className)}>
      <span className="sr-only">{text}</span>
      {/* Keyed from the right, so the ones column stays the ones column. */}
      <span aria-hidden="true" className="inline-flex">
        {text.split('').map((c, i) => (/\d/.test(c) ? <Digit key={i - text.length} value={+c} /> : <span key={i - text.length}>{c}</span>))}
      </span>
    </span>
  );
}

/**
 * Delete collapse: the row fades, then closes its height so the rows around it
 * settle into place. Resolves when it has gone; remove it from state then.
 */
export function collapseOut(el, duration = 220) {
  if (!el || reducedMotion() || !el.animate) return Promise.resolve();
  const height = `${el.getBoundingClientRect().height}px`;
  el.style.overflow = 'hidden';
  el.style.pointerEvents = 'none';
  return el.animate([
    { height, opacity: 1 },
    { height, opacity: 0, offset: 0.35 },
    { height: '0px', opacity: 0, marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px', borderWidth: '0px' },
  ], { duration, easing: EASE_OUT, fill: 'forwards' }).finished.catch(() => {});
}

/**
 * Slides the [data-flip] children of `ref` from where they were to where they
 * are whenever `key` changes (a reorder): neighbours make room during a drag
 * instead of jumping. Positions are measured against the list itself, so a
 * scroll between renders is not mistaken for movement. An item in the hand
 * (data-lifted) follows the pointer, not this.
 */
export function useFlip(ref, key) {
  const places = useRef(new Map());
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const origin = root.getBoundingClientRect();
    const next = new Map();
    const calm = reducedMotion();
    root.querySelectorAll('[data-flip]').forEach((el) => {
      // ponytail: a move interrupted mid-slide restarts from its end point, a small jump at most.
      el.getAnimations?.().forEach((a) => a.cancel());
      const box = el.getBoundingClientRect();
      const at = { x: box.left - origin.left, y: box.top - origin.top };
      const was = places.current.get(el.dataset.flip);
      next.set(el.dataset.flip, at);
      if (!was || calm || 'lifted' in el.dataset) return;
      const dx = was.x - at.x;
      const dy = was.y - at.y;
      if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 200, easing: EASE_OUT });
    });
    places.current = next;
  }, [ref, key]);
}

/**
 * Theme switch as a reveal that grows from the button pressed (280ms). Falls
 * back to a plain switch without View Transitions or with reduced motion.
 */
export function switchTheme(setTheme, next, event) {
  const root = document.documentElement;
  if (!document.startViewTransition || reducedMotion()) {
    setTheme(next);
    return;
  }
  const box = event?.currentTarget?.getBoundingClientRect?.();
  const x = box ? box.left + box.width / 2 : window.innerWidth - 40;
  const y = box ? box.top + box.height / 2 : 40;
  const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const transition = document.startViewTransition(() => {
    // The class next-themes would set, now, so the new frame is captured in the new theme.
    root.classList.remove('light', 'dark');
    root.classList.add(next);
    root.style.colorScheme = next;
    flushSync(() => setTheme(next));
  });
  transition.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 280, easing: EASE_OUT, pseudoElement: '::view-transition-new(root)' },
    );
  }).catch(() => {});
}
