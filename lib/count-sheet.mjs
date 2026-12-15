// Count sheets: the rules, no database. Tested by lib/count-sheet.test.mjs;
// the database side is lib/count-sheet.js.
import { applyMove } from './location-stock.mjs';
import { countDifference, readCount, systemCount } from './stock-count.mjs';

/**
 * What a counter typed for one product → the full count, or null when nothing
 * was typed. On a blind sheet the counter never sees the app's figure, so once
 * anything is typed for a product its other boxes mean 0, not "as the app says".
 * Throws on a bad figure (readCount).
 */
export function sheetCount(item, typed) {
  const counted = readCount(item, typed);
  if (!counted) return null;
  return Object.fromEntries(Object.keys(systemCount(item)).map((field) => [field, counted[field] ?? 0]));
}

const at = (line) => new Date(line.counted_at).getTime() || 0;

/**
 * Would saving `counted` hide a count this person has not seen? `line`: what is
 * saved now; `seen`: the counted_at their screen had (null: not counted;
 * undefined: a screen from before this check). Typing the same figures is no clash.
 */
export function countClash(line, seen, counted) {
  if (!line || seen === undefined || (seen && new Date(seen).getTime() === at(line))) return false;
  const keys = new Set([...Object.keys(line.counted || {}), ...Object.keys(counted || {})]);
  return !counted || [...keys].some((key) => Number(line.counted?.[key] || 0) !== Number(counted[key] || 0));
}

/** One string for the state of a sheet's counts: it changes when any is saved, changed or cleared. */
export const sheetMark = (lines) => `${lines.length}:${Math.max(0, ...lines.map(at))}`;

/**
 * A submitted sheet → the stock count request's lines: only products whose
 * count differs from the app. items: stock rows as they stand at the godown
 * (asItem); lines: [{ item_id, counted, counted_by_name }].
 * → { lines: [{ itemId, sku, name, system, counted, difference, countedBy }], counted, matched }
 */
export function sheetDifferences(items, lines) {
  const byId = new Map(items.map((item) => [Number(item.id), item]));
  const out = [];
  let counted = 0;
  for (const line of lines) {
    const item = byId.get(Number(line.item_id));
    if (!item) continue;
    const count = sheetCount(item, line.counted);
    if (!count) continue;
    counted += 1;
    const difference = countDifference(item, count);
    if (!difference.main && !difference.broken) continue;
    out.push({ itemId: Number(item.id), sku: item.sku, name: item.name, system: systemCount(item), counted: count, difference, countedBy: line.counted_by_name || null });
  }
  return { lines: out.sort((a, b) => a.itemId - b.itemId), counted, matched: counted - out.length };
}

/**
 * One count line applied on top of a godown balance: whole stock moves in
 * pieces (or bags, sqft), broken in boxes, as countDifference gives them.
 * → { next, moves: [{ qty, broken }] }. Throws { have } when it would go below zero.
 */
export function countMove(item, balance, difference) {
  let next = balance;
  const moves = [];
  for (const [qty, broken] of [[Number(difference.main) || 0, false], [Number(difference.broken) || 0, true]]) {
    if (!qty) continue;
    next = applyMove(item, next, { qty, pieces: !broken, broken });
    moves.push({ qty, broken });
  }
  return { next, moves };
}
