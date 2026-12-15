// Correcting warehouse stock from a physical count. Pure; tested by
// lib/stock-count.test.mjs. A count is approved later than it was taken, so
// approval applies the DIFFERENCE found, not the counted number: goods that
// moved in between stay right (moveStock, lib/location-stock.js).
import { toSqft } from './stock-sqft.js';
import { perBox } from './location-stock.mjs';

export const COUNT_REASONS = ['miscount', 'breakage', 'lost', 'sample', 'opening'];

/**
 * The most products one request takes. A longer list is refused whole, never
 * cut: the screen clears what was typed once a request succeeds. A count is
 * applied in bulk, as a count sheet's 3000 are; a move goes product by product.
 */
export const MAX_LINES = { count: 3000, move: 500 };
export function tooManyLines(kind, items) {
  const n = Array.isArray(items) ? items.length : 0;
  const max = MAX_LINES[kind];
  return n > max ? `That is ${n} products and one ${kind} takes ${max}. Nothing was sent. Clear ${n - max} or more and send those after.` : null;
}

const int = (value) => Number(value) || 0;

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
    if (!(n >= 0) || (field !== 'sqft' && !Number.isInteger(n))) throw new Error(`Check the figures typed for ${item.sku}.`);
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

/** Typed boxes → { main, broken } to move: main in pieces (or bags, sqft), broken in boxes, like a count difference. Null when nothing was typed. */
export function typedAmount(item, typed) {
  const counted = readCount(item, typed);
  return counted && { main: toSqft(total(item, counted)), broken: int(counted.broken) };
}
