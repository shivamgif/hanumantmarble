'use client';

import { useLayoutEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import { tr } from '@/lib/translations';

// The staff app's one sign for "wait": the flower the attendance device shows
// while it asks the app (Motion::bloom in the device's motion.h). Six ringed
// petals round a middle one, and a swell that runs round them every 1.2 s.
// It takes the text colour; the loading places below use the company's accent.
const PETALS = Array.from({ length: 6 }, (_, k) => {
  const angle = (k * Math.PI) / 3;
  return { cx: (16.4 * Math.sin(angle)).toFixed(2), cy: (-16.4 * Math.cos(angle)).toFixed(2), style: { animationDelay: `${k * 200 - 1200}ms` } };
});

let lastSeen = -1000;

/** The flower alone, icon-sized: inside a button or before a word. */
export function Flower({ className }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    // One wait often hands over to the next (sign-in, the page, its list): the
    // new flower goes on from where the old one was instead of opening again.
    const follows = performance.now() - lastSeen < 400;
    ref.current?.getAnimations?.({ subtree: true }).forEach((animation) => {
      if (animation.animationName === 'flower-swell') animation.startTime = 0;
      else if (follows && animation.animationName === 'flower-open') animation.finish();
    });
    return () => { lastSeen = performance.now(); };
  }, []);
  return (
    <svg ref={ref} viewBox="-27 -27 54 54" aria-hidden="true" className={cn('flower h-4 w-4 shrink-0', className)}>
      <circle r="6.1" strokeWidth="5.4" />
      {PETALS.map((petal) => <circle key={petal.style.animationDelay} r="5.9" className="flower-petal" {...petal} />)}
    </svg>
  );
}

/** A part of a page still loading. `rows` holds the height of that many list rows, so little moves when they arrive. */
export function Loading({ rows, label, className }) {
  return (
    <div
      role="status" aria-busy="true" aria-label={label || tr('Loading…')}
      className={cn('flex items-center justify-center text-[rgb(var(--primary))]', className)} style={rows ? { height: rows * 56 - 8 } : undefined}
    >
      <Flower className="h-10 w-10" />
    </div>
  );
}

/** A whole page still loading. The flower keeps one place on the screen, whatever stands above it. */
export function PageLoading({ label }) {
  return (
    <div role="status" aria-busy="true" aria-label={label || tr('Loading…')} className="flex min-h-[80dvh] justify-center text-[rgb(var(--primary))] print:hidden">
      <Flower className="fixed top-[calc(50dvh-1.75rem)] h-14 w-14" />
    </div>
  );
}
