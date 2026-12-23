'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { moveById } from '@/lib/layout-prefs.mjs';

const EDGE = 60; // px from the viewport edge where a drag starts scrolling
const SCROLL_STEP = 16;

/**
 * Drag-to-reorder from a grip, with pointer events so mouse and touch both
 * work. The item lifts off the page and stays under the pointer (DRAG_LIFT); the
 * list reorders live while it moves (the others slide out of the way) and is
 * committed once, on release, when the item settles into its place. Esc or a
 * cancelled pointer puts it back.
 *
 * Each sortable element carries data-sort-scope={scope} data-sort-id={id};
 * the grip gets {...gripProps(id, label)}. Arrow keys on a focused grip move
 * one place and commit, which is the keyboard way to do the same thing.
 *
 * items: the full list (hidden ones too, so they keep their place).
 * isVisible: which items are on screen, for keyboard steps.
 * pinned: ids that neither move nor take a drop.
 * axis: 'y' for a single column, so the item only travels up and down.
 */
export function usePointerSort(items, onCommit, { scope, getId = (item) => item.id, isVisible = () => true, pinned, axis } = {}) {
  const [drag, setDragState] = useState(null); // { id, list, x, y, dx, dy }: dx, dy from the item's centre to where it was taken
  // Written on every update, not on render: two pointer moves can land before
  // React re-renders, and the second must build on the first.
  const dragRef = useRef(null);
  const setDrag = useCallback((next) => {
    dragRef.current = next;
    setDragState(next);
  }, []);
  const start = useRef(null);
  // The item last swapped with. Cards differ in size, so after a swap the
  // pointer can still sit on that card; swapping straight back would flicker.
  // It can take the drag again once the pointer has been somewhere else.
  const lastSwap = useRef(null);

  // Keep the lifted item under the pointer, wherever the live order has put its
  // place. `translate` is its own property, so the lift's tilt and scale (which
  // leave the centre alone) and the neighbours' slide never touch it.
  const lifted = useRef(null);
  useLayoutEffect(() => {
    if (!drag) {
      lifted.current?.style.removeProperty('translate'); // eases home: DRAG_EASE
      lifted.current = null;
      return;
    }
    const el = document.querySelector(`[data-sort-scope="${scope}"][data-sort-id="${CSS.escape(drag.id)}"]`);
    if (!el) return;
    lifted.current = el;
    el.style.translate = 'none';
    const box = el.getBoundingClientRect();
    const x = axis === 'y' ? 0 : drag.x - drag.dx - (box.left + box.width / 2);
    el.style.translate = `${x}px ${drag.y - drag.dy - (box.top + box.height / 2)}px`;
  }, [drag, scope, axis]);

  const finish = useCallback((commit) => {
    const current = dragRef.current;
    setDrag(null);
    if (!current || !commit) return;
    const before = start.current.map(getId).join('|');
    if (current.list.map(getId).join('|') !== before) onCommit(current.list);
  }, [getId, onCommit, setDrag]);

  // Esc anywhere while dragging cancels it, and only that: caught on the way
  // down, so it doesn't also close the popover or leave the page.
  useEffect(() => {
    if (!drag) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      finish(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [drag, finish]);

  const gripProps = (id, label) => ({
    type: 'button',
    'aria-label': label,
    title: label,
    style: { touchAction: 'none' },
    onPointerDown: (event) => {
      if (pinned?.has(id) || (event.pointerType === 'mouse' && event.button !== 0)) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = items;
      lastSwap.current = null;
      const { clientX: x, clientY: y } = event;
      const box = event.currentTarget.closest('[data-sort-id]').getBoundingClientRect();
      setDrag({ id, list: items, x, y, dx: x - (box.left + box.width / 2), dy: y - (box.top + box.height / 2) });
    },
    onPointerMove: (event) => {
      const current = dragRef.current;
      if (!current || current.id !== id) return;
      const { clientX: x, clientY: y } = event;
      if (y < EDGE) window.scrollBy(0, -SCROLL_STEP);
      else if (window.innerHeight - y < EDGE) window.scrollBy(0, SCROLL_STEP);
      // What lies under the lifted item itself.
      const targetId = document.elementsFromPoint(x, y)
        .map((el) => el.closest(`[data-sort-scope="${scope}"][data-sort-id]`)?.getAttribute('data-sort-id'))
        .find((under) => under && under !== id);
      let { list } = current;
      if (targetId !== lastSwap.current) lastSwap.current = null;
      if (targetId && !pinned?.has(targetId) && lastSwap.current !== targetId) {
        list = moveById(list, id, targetId, getId);
        lastSwap.current = targetId;
      }
      setDrag({ ...current, list, x, y });
    },
    onPointerUp: () => finish(true),
    onPointerCancel: () => finish(false),
    onKeyDown: (event) => {
      const dir = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
      if (!dir || pinned?.has(id)) return;
      event.preventDefault();
      const shown = items.filter(isVisible);
      const neighbour = shown[shown.findIndex((item) => getId(item) === id) + dir];
      if (neighbour && !pinned?.has(getId(neighbour))) onCommit(moveById(items, id, getId(neighbour), getId));
    },
  });

  return { list: drag?.list ?? items, dragId: drag?.id ?? null, gripProps };
}

/** The item in the hand: raised, a little bigger and tilted. LARGE for a wide card, which needs less of each to look the same. */
const LIFT = 'relative z-30 bg-card transition-[scale,rotate,box-shadow] duration-150 shadow-[0_22px_34px_-8px_rgb(15_23_42/0.4)] motion-reduce:[rotate:none] motion-reduce:[scale:none]';
export const DRAG_LIFT = `${LIFT} [rotate:-1.5deg] [scale:1.06]`;
export const DRAG_LIFT_LARGE = `${LIFT} [rotate:-0.5deg] [scale:1.02]`;
/** On every sortable item at rest, so a dropped one settles into place rather than snaps. */
export const DRAG_EASE = 'transition-[translate,scale,rotate,box-shadow] duration-200 ease-out motion-reduce:transition-none';
