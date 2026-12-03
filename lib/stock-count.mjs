// Correcting warehouse stock from a physical count. Pure; tested by
// lib/stock-count.test.mjs. A count is approved later than it was taken, so
// approval applies the DIFFERENCE found, not the counted number: goods that
// moved in between stay right.
import { toSqft } from './stock-sqft.js';

export const COUNT_REASONS = ['miscount', 'breakage', 'lost', 'sample'];

const int = (value) => Number(value) || 0;
const perBox = (item) => (item.unit_of_measure !== 'bag' && int(item.pieces_per_box) > 1 ? int(item.pieces_per_box) : 1);

/** What the app says is in the warehouse, in the shape people count it. */
export function systemCount(item) {
  if (item.unit_of_measure === 'sqft') return { sqft: toSqft(item.current_sqft) };
  return {
    whole: int(item.current_whole_qty),
    ...(perBox(item) > 1 ? { pieces: int(item.current_piece_remainder) } : {}),
    ...(item.unit_of_measure !== 'bag' ? { broken: int(item.current_broken_qty) } : {}),
  };
}

/** Typed boxes → numbers. Blank means "not counted". Null when nothing was typed; throws on a bad figure. */
export function readCount(item, typed = {}) {
  const counted = {};
  for (const field of Object.keys(systemCount(item))) {
    const text = String(typed[field] ?? '').trim();
    if (!text) continue;
    const n = Number(text);
    if (!(n >= 0) || (field !== 'sqft' && !Number.isInteger(n))) throw new Error(`Check the count for ${item.sku}.`);
    counted[field] = field === 'sqft' ? toSqft(n) : n;
  }
  return Object.keys(counted).length ? counted : null;
}

/** Whole stock in its smallest unit: pieces, bags or square feet. */
const total = (item, count) => (count.sqft != null ? count.sqft : int(count.whole) * perBox(item) + int(count.pieces));

/** { main, broken }: how far the count is from the app, in the smallest unit. */
export function countDifference(item, counted, system = systemCount(item)) {
  const full = { ...system, ...counted };
  return { main: toSqft(total(item, full) - total(item, system)), broken: int(full.broken) - int(system.broken) };
}

/** The item's new stock columns once a difference is applied to what is there now, and the units moved. */
export function applyDifference(item, { main, broken }) {
  const now = systemCount(item);
  const next = toSqft(total(item, now) + main);
  const nextBroken = int(now.broken) + broken;
  if (next < 0 || nextBroken < 0) throw new Error(`${item.sku} has moved since the count and would go below zero. Count it again.`);
  const size = perBox(item);
  return {
    columns: item.unit_of_measure === 'sqft'
      ? { current_sqft: next }
      : {
        current_whole_qty: Math.floor(next / size),
        ...(size > 1 ? { current_piece_remainder: next % size } : {}),
        ...(item.unit_of_measure !== 'bag' ? { current_broken_qty: nextBroken } : {}),
      },
    // In the stock unit (boxes, bags, sqft), as the valuation counts it.
    units: main / size,
  };
}
