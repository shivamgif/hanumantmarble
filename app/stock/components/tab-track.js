'use client';

import { Children, cloneElement, isValidElement, useEffect, useLayoutEffect, useRef } from 'react';
import { GlassLens } from '@/components/liquid-glass';
import { useLanguage } from '@/contexts/LanguageContext';

const ACTIVE_TAB = '[data-glass-highlight]';
const STATES = ['aria-selected', 'aria-checked', 'aria-pressed', 'aria-current'];

// Marks which ends have tabs scrolled past them; globals.css fades those edges
// (.tab-scroll[data-more]) so the labels visibly run on instead of stopping.
// Measured on the row, not scrollWidth: the lens draws a little past the row.
function markOverflow(el) {
  const start = el.scrollLeft > 1;
  const end = el.scrollLeft + el.clientWidth < el.firstElementChild.offsetWidth - 1;
  el.dataset.more = start && end ? 'both' : start ? 'start' : end ? 'end' : '';
}

// ← → (and ↑ ↓) move along the options, as tabs and radio buttons do.
function onArrow(event) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!step || event.metaKey || event.ctrlKey || event.altKey) return;
  const options = [...event.currentTarget.children].filter((el) => el.matches('button:enabled'));
  const next = options[(options.indexOf(event.target) + step + options.length) % options.length];
  if (!next || !options.includes(event.target)) return;
  event.preventDefault();
  next.focus();
  next.click();
}

/**
 * The row of options and the glass lens that slides between them. Children are
 * plain buttons that say which one is on with any of STATES; this gives them
 * the role the lens looks for and puts the resting chip inside the chosen one.
 */
function Options({ children, option, className = '', ...props }) {
  let value = null;
  const options = Children.map(children, (child, index) => {
    if (!isValidElement(child)) return child;
    const on = STATES.some((name) => child.props[name] === true || child.props[name] === 'true');
    if (on) value = index;
    return cloneElement(
      child,
      { role: option, 'aria-current': undefined, 'aria-pressed': undefined, [option === 'tab' ? 'aria-selected' : 'aria-checked']: on },
      child.props.children,
      on ? <span data-glass-highlight="" aria-hidden="true" className="glass-chip" /> : null,
    );
  });
  return (
    <div data-glass-host="" className={`relative isolate flex items-center ${className}`} onKeyDown={onArrow} {...props}>
      <GlassLens value={value} orientation="horizontal" />
      {options}
    </div>
  );
}

/** A small either/or choice inside a form or card, in the look of the page tabs. */
export function Segments({ children, className = '', ...props }) {
  return (
    <div className={`stock-segments stock-switch max-w-full ${className}`}>
      <Options option="radio" role="radiogroup" {...props}>{children}</Options>
    </div>
  );
}

/**
 * The page tab strip: one row at every width. On a phone the tabs share the
 * width and the row scrolls sideways when they don't fit. The grey track sits
 * outside the scroller so only the labels fade, not the track itself.
 */
export function TabTrack({ children, ...props }) {
  const { language } = useLanguage();
  const ref = useRef(null);
  const shownActive = useRef(null);

  useEffect(() => {
    const el = ref.current;
    const update = () => markOverflow(el);
    el.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    observer.observe(el.firstElementChild);
    return () => {
      el.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, []);

  // Every render: tabs and labels can change (language, badges). When the
  // selected tab changes and is out of view, centre it; a page opened on a
  // later tab otherwise shows the highlight off-screen.
  useLayoutEffect(() => {
    const el = ref.current;
    const active = el.querySelector(ACTIVE_TAB)?.parentElement;
    if (active && active !== shownActive.current) {
      shownActive.current = active;
      const left = active.offsetLeft;
      const right = left + active.offsetWidth;
      if (left < el.scrollLeft || right > el.scrollLeft + el.clientWidth) {
        el.scrollLeft = left - (el.clientWidth - active.offsetWidth) / 2;
      }
    }
    markOverflow(el);
    // 1-9 switch tabs (hooks/useStockShortcuts.js), except in a dialog: say so on
    // hover and to assistive tech. Set here, not by each page, so every strip gets it.
    if (el.closest('[role="dialog"]')) return;
    [...el.querySelectorAll('[role="tab"]')].slice(0, 9).forEach((tab, index) => {
      const key = String(index + 1);
      tab.setAttribute('aria-keyshortcuts', key);
      tab.title = language === 'hi' ? `शॉर्टकट: ${key}` : `Shortcut: ${key}`;
    });
  });

  return (
    <div className="stock-segments flow-root w-full min-w-0 rounded-full bg-muted sm:w-fit sm:max-w-full">
      <div ref={ref} className="tab-scroll scrollbar-none">
        <Options option="tab" className="w-max min-w-full gap-1 p-1" {...props} role="tablist">{children}</Options>
      </div>
    </div>
  );
}
