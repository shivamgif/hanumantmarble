// Stock at one godown: the arithmetic, no database. Tested by lib/location-stock.test.mjs.
// A balance is a stock_location_stock row: whole_qty + piece_remainder,
// broken_qty + broken_piece_remainder, sqft (stone).
import { toSqft } from './stock-sqft.js';

const int = (value) => Number(value) || 0;

/** Pieces in a box, or 1 when the item is not counted in pieces (bags, stone, single tiles). */
export const perBox = (item) => (item.unit_of_measure !== 'bag' && int(item.pieces_per_box) > 1 ? int(item.pieces_per_box) : 1);

const columns = (broken) => (broken ? ['broken_qty', 'broken_piece_remainder'] : ['whole_qty', 'piece_remainder']);

/** What a godown holds, in the unit a move counts in: pieces, boxes, bags or sqft. */
export function available(item, balance, { pieces = false, broken = false } = {}) {
  if (item.unit_of_measure === 'sqft') return toSqft(balance?.sqft);
  const [boxes, loose] = columns(broken);
  const size = perBox(item);
  return pieces && size > 1 ? int(balance?.[boxes]) * size + int(balance?.[loose]) : int(balance?.[boxes]);
}

/** The words for that unit, for messages. */
export function unitName(item, { pieces = false, broken = false } = {}) {
  if (item.unit_of_measure === 'sqft') return 'sqft';
  if (item.unit_of_measure === 'bag') return 'bags';
  return `${broken ? 'broken ' : ''}${pieces && perBox(item) > 1 ? 'pieces' : 'boxes'}`;
}

/** A quantity as people say it: "10 boxes 3 pcs", "12.5 sqft", "4 bags". */
export function describeQty(item, qty, { pieces = false, broken = false } = {}) {
  const size = perBox(item);
  if (!pieces || size === 1 || item.unit_of_measure === 'sqft') return `${qty} ${unitName(item, { pieces, broken })}`;
  const boxes = Math.floor(qty / size), rest = qty % size;
  if (!boxes && rest) return `${rest} ${broken ? 'broken ' : ''}pcs`;
  return `${boxes} ${broken ? 'broken ' : ''}boxes${rest ? ` ${rest} pcs` : ''}`;
}

/**
 * The balance after adding `qty` (negative takes away). `pieces`: qty is in
 * pieces and may open a box; otherwise boxes, bags or sqft (stone).
 * Throws { have, statusCode: 409 } when there is not enough.
 */
export function applyMove(item, balance, { qty, pieces = false, broken = false }) {
  const next = {
    whole_qty: int(balance?.whole_qty),
    piece_remainder: int(balance?.piece_remainder),
    broken_qty: int(balance?.broken_qty),
    broken_piece_remainder: int(balance?.broken_piece_remainder),
    sqft: toSqft(balance?.sqft),
  };
  const have = available(item, next, { pieces, broken });
  const total = item.unit_of_measure === 'sqft' ? toSqft(have + Number(qty)) : have + int(qty);
  if (total < 0) throw Object.assign(new Error('Not enough stock'), { have, statusCode: 409 });
  if (item.unit_of_measure === 'sqft') return { ...next, sqft: total };
  const [boxes, loose] = columns(broken);
  const size = perBox(item);
  return pieces && size > 1
    ? { ...next, [boxes]: Math.floor(total / size), [loose]: total % size }
    : { ...next, [boxes]: total };
}

/**
 * What saved dispatch lines ask for beyond what their godown has, as people say it.
 * lines: stock_outbound_shipment_items rows with item_id, name, unit_of_measure,
 * pieces_per_box and balance (the godown's row, or null). An item on two lines counts together.
 * → [{ name, have: '2 boxes', need: '12 boxes' }]
 */
export function shortLines(lines) {
  const asked = new Map();
  for (const line of lines) {
    const pieces = line.sell_unit === 'piece';
    const parts = line.unit_of_measure === 'sqft' ? [[line.qty_sqft, false]] : [[line.loaded_whole_qty, false], [line.loaded_broken_qty, true]];
    for (const [qty, broken] of parts) {
      if (!(Number(qty) > 0)) continue;
      const key = `${line.item_id}|${pieces}|${broken}`;
      asked.set(key, { line, opts: { pieces, broken }, need: (asked.get(key)?.need ?? 0) + Number(qty) });
    }
  }
  return [...asked.values()].flatMap(({ line, opts, need }) => {
    const total = line.unit_of_measure === 'sqft' ? toSqft(need) : need;
    const have = available(line, line.balance, opts);
    return total > have ? [{ name: line.name, have: describeQty(line, have, opts), need: describeQty(line, total, opts) }] : [];
  });
}

/** A godown balance in stock_items' column names, so systemCount, isOverStock and friends work per godown unchanged. */
export function asItem(item, balance) {
  return {
    ...item,
    current_whole_qty: int(balance?.whole_qty),
    current_piece_remainder: int(balance?.piece_remainder),
    current_broken_qty: int(balance?.broken_qty),
    current_broken_piece_remainder: int(balance?.broken_piece_remainder),
    current_sqft: toSqft(balance?.sqft),
  };
}

/** An item from the stock list as it stands at one godown (by_location from /api/stock/dashboard). No godown: the item as is. */
export function atGodown(item, locationId) {
  if (!item || !locationId) return item;
  const [whole_qty, piece_remainder, broken_qty, broken_piece_remainder, sqft] = item.by_location?.[locationId] || [];
  return asItem(item, { whole_qty, piece_remainder, broken_qty, broken_piece_remainder, sqft });
}

// Editors supply their own godown. A hidden browse filter would exclude items
// that need counting, including products with a recorded balance of zero.
export function inventoryAt(items, location, mode) {
  if (mode || !location) return items;
  return items
    .filter((item) => item.by_location?.[location]?.some((n) => Number(n) > 0))
    .map((item) => atGodown(item, location));
}

const onHand = (item, locationId) => (item?.by_location?.[locationId] || []).reduce((sum, n) => sum + (Number(n) || 0), 0);

/**
 * The godown a form starts on: `preferred` (the person's own, else the default,
 * Adhar Khera) unless one of the items has nothing there; then the godown
 * holding the most of them (a tie keeps `preferred`).
 * items: [{ by_location: { [locationId]: [whole, pieces, broken, brokenPieces, sqft] } }]
 */
export function pickGodown(preferred, godownIds, items) {
  const holding = (id) => items.filter((item) => onHand(item, id) > 0).length;
  if (holding(preferred) === items.length) return preferred;
  return godownIds.reduce((best, id) => (holding(id) > holding(best) ? id : best), preferred);
}

/**
 * The opening split: how much of each item to move out of the default godown
 * so the other godowns hold what was counted there. Never creates stock: a
 * godown gets at most what is still left at the default, the rest stays and is
 * reported. Targets at the default godown itself are ignored.
 * items: Map id → { item, balance at the default }; targets: [{ itemId, locationId, main, broken }]
 * (main in pieces / bags / sqft, broken in boxes, as typedAmount gives them).
 */
export function splitPlan(items, targets, defaultLocationId) {
  const left = new Map();
  const moves = [];
  const short = [];
  for (const target of targets) {
    const entry = items.get(Number(target.itemId));
    if (!entry || Number(target.locationId) === Number(defaultLocationId)) continue;
    if (!left.has(entry.item.id)) {
      left.set(entry.item.id, { main: available(entry.item, entry.balance, { pieces: true }), broken: available(entry.item, entry.balance, { broken: true }) });
    }
    const pool = left.get(entry.item.id);
    const take = {
      main: entry.item.unit_of_measure === 'sqft' ? toSqft(Math.min(target.main, pool.main)) : Math.min(target.main, pool.main),
      broken: Math.min(target.broken, pool.broken),
    };
    pool.main = entry.item.unit_of_measure === 'sqft' ? toSqft(pool.main - take.main) : pool.main - take.main;
    pool.broken -= take.broken;
    if (take.main || take.broken) moves.push({ itemId: entry.item.id, locationId: Number(target.locationId), ...take });
    if (take.main < target.main || take.broken < target.broken) {
      short.push({ itemId: entry.item.id, locationId: Number(target.locationId), wanted: { main: target.main, broken: target.broken }, got: take });
    }
  }
  return { moves, short };
}
