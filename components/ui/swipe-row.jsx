'use client';

import { useEffect, useRef } from 'react';
import { reducedMotion } from '@/components/ui/motion';

// Phones: swipe a list row left for its actions. The row is a small sideways
// scroller that snaps open or shut (.swipe-row in globals.css), so the finger,
// the momentum and catching it halfway are the browser's own. From md up the
// row is plain and its actions are the buttons the wide list already shows.
// The actions stay real buttons: a keyboard or screen reader reaches them too.

const HINT_KEY = 'swipe-hint'; // how often the hint has played; 'done' once someone has swiped
let openRow = null;
let hintPlayed = false;

const close = (row) => row?.scrollTo({ left: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });

function onScroll({ currentTarget: row }) {
  if (row.scrollLeft < 8) {
    if (openRow === row) openRow = null;
  } else if (openRow !== row) {
    close(openRow); // one open row at a time
    openRow = row;
    try { localStorage.setItem(HINT_KEY, 'done'); } catch { /* private mode: the hint just plays again */ }
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (event) => {
    if (openRow && !openRow.contains(event.target)) close(openRow);
  }, true);
}

/** The hint: the first row on screen slides far enough to show its first action, then settles back.
    Once a visit, five visits at most, and never again after someone has swiped. */
function playHint(row) {
  if (hintPlayed || !row?.offsetWidth || getComputedStyle(row).overflowX !== 'auto' || reducedMotion()) return;
  let seen = 0;
  try { seen = localStorage.getItem(HINT_KEY); } catch { return; }
  if (seen === 'done' || Number(seen) >= 5) return;
  const box = row.getBoundingClientRect();
  if (box.top < 0 || box.bottom > window.innerHeight - 80) return;
  hintPlayed = true;
  localStorage.setItem(HINT_KEY, String(Number(seen) + 1));
  for (const part of row.children) {
    part.animate(
      [
        { transform: 'none', easing: 'cubic-bezier(0.32, 0.72, 0, 1)' },
        { transform: 'translateX(-68px)', offset: 0.42 },
        { transform: 'translateX(-68px)', offset: 0.6, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' },
        { transform: 'none' },
      ],
      { duration: 1200 },
    );
  }
}

/** `actions`: SwipeAction elements, or null when this row has none (it is then a plain row). */
export function SwipeRow({ as: Tag = 'li', actions, className = '', children, ...props }) {
  const ref = useRef(null);
  const has = Boolean(actions);
  useEffect(() => {
    if (!has) return undefined;
    const timer = setTimeout(() => playHint(ref.current), 900);
    return () => clearTimeout(timer);
  }, [has]);

  if (!has) return <Tag className={className} {...props}>{children}</Tag>;
  return (
    <Tag ref={ref} className={`swipe-row ${className}`} onScroll={onScroll} {...props}>
      <div
        className="swipe-content"
        // A tap on an open row closes it; it doesn't open the record.
        onClickCapture={(event) => {
          if (ref.current.scrollLeft < 8) return;
          event.preventDefault();
          event.stopPropagation();
          close(ref.current);
        }}
      >
        {children}
      </div>
      <div className="swipe-actions" onClick={(event) => { event.stopPropagation(); close(ref.current); }}>{actions}</div>
    </Tag>
  );
}

const TONES = {
  plain: 'bg-foreground/70 text-background',
  primary: 'bg-primary text-primary-foreground',
  good: 'bg-emerald-700 text-white',
  whatsapp: 'bg-[#25D366] text-slate-900',
  danger: 'bg-rose-700 text-white',
};

/** One action behind a row: a round icon over its name. A link with `href`, else a button. */
export function SwipeAction({ icon: Icon, label, name, tone = 'plain', as: Tag, ...props }) {
  const Element = Tag || (props.href ? 'a' : 'button');
  return (
    <Element {...(Element === 'button' ? { type: 'button' } : {})} aria-label={name ? `${label}: ${name}` : label} className="swipe-action focus-ring" {...props}>
      <span className={`flex h-10 w-10 items-center justify-center rounded-full ${TONES[tone]}`}><Icon className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" /></span>
      <span className="max-w-full truncate">{label}</span>
    </Element>
  );
}
