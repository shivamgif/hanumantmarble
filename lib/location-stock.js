// Every stock change goes through moveStock: it changes one godown's balance
// (stock_location_stock), and a trigger keeps stock_items.current_* equal to the
// sum over godowns. A direct write to stock_items.current_* is refused by the
// database (db/migrations/0021_location_stock.sql).
//
// Lock order, to stay clear of deadlocks: the document row (dispatch,
// purchase, change request, note) → stock_items by ascending id (lockItems)
// → stock_location_stock rows (moveStock).
//
// Relative imports so scripts can load this under bare node.
import { sql } from './db.js';
import { applyMove, available, describeQty } from './location-stock.mjs';
import { showroomHint } from './stock-showroom.js';

const fail = (message, statusCode) => Object.assign(new Error(message), { statusCode });

/** Lock the items a document moves, lowest id first. */
export async function lockItems(itemIds) {
  const ids = [...new Set(itemIds.map(Number))].filter((id) => id > 0).sort((a, b) => a - b);
  if (ids.length) await sql('SELECT id FROM stock_items WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE', [ids]);
}

/** The company's default godown (is_stock_default: Adhar Khera for Hanumant Marble). */
export async function defaultGodown() {
  const [row] = await sql('SELECT id, name FROM stock_locations WHERE is_stock_default LIMIT 1');
  if (!row) throw fail('No default godown is set up. Add a warehouse in Admin → Branches.', 409);
  return row;
}

/** An active warehouse or yard by id, or nothing. */
async function godown(id) {
  if (!(Number(id) > 0)) return null;
  const [row] = await sql(
    `SELECT id, name FROM stock_locations WHERE id = $1 AND is_active AND location_type IN ('warehouse', 'yard')`,
    [Number(id)]
  );
  return row || null;
}

/**
 * The godown stock moves at: the one named (must be an active warehouse or
 * yard), else the person's own godown, else the company default.
 */
export async function stockLocation(locationId, appUser = null) {
  if (Number(locationId) > 0) {
    const row = await godown(locationId);
    if (!row) throw fail('Pick a godown (a warehouse or yard) for this stock.', 400);
    return row;
  }
  return (await godown(appUser?.default_location_id)) || defaultGodown();
}

/** The godown named if it is one, else the default: a purchase sent "to the showroom" lands at the default godown. */
export async function godownOrDefault(locationId) {
  return (await godown(locationId)) || defaultGodown();
}

/** One godown's balance, or zeros. `lock` holds the row until the request ends. */
export async function godownBalance(itemId, locationId, { lock = false } = {}) {
  const [row] = await sql(
    `SELECT * FROM stock_location_stock WHERE item_id = $1 AND location_id = $2${lock ? ' FOR UPDATE' : ''}`,
    [itemId, locationId]
  );
  return row || null;
}

/** " (40 boxes at Adhar Khera: ...)": where else the item is, for a shortfall at `location`. Empty when nowhere. */
export async function elsewhere(item, location, opts = {}) {
  const rows = await sql(
    `SELECT l.name, ls.* FROM stock_location_stock ls JOIN stock_locations l ON l.id = ls.location_id
      WHERE ls.item_id = $1 AND ls.location_id <> $2 ORDER BY l.name`,
    [item.id, location.id]
  );
  const found = rows.map((row) => [available(item, row, opts), row.name]).filter(([qty]) => qty > 0);
  return found.length ? ` (${found.map(([qty, name]) => `${describeQty(item, qty, opts)} at ${name}`).join(', ')}: move it to ${location.name} first, or load from there)` : '';
}

/**
 * Add `qty` of `item` at a godown (negative takes away) and log the movement.
 * item: { id, sku, unit_of_measure, pieces_per_box }. pieces / broken: see applyMove.
 * movement: { number, type, sourceType, sourceId, reference, notes, createdBy, unitCost, labourCost, transportCost }
 * or null to change the balance without a log row (a purchase reversal deletes its own rows).
 */
export async function moveStock({ item, location, qty, pieces = false, broken = false, movement = null }) {
  const amount = Number(qty);
  if (!amount) return;
  if (amount > 0) {
    await sql('INSERT INTO stock_location_stock (item_id, location_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [item.id, location.id]);
  }
  const balance = await godownBalance(item.id, location.id, { lock: true });
  let next;
  try {
    next = applyMove(item, balance, { qty: amount, pieces, broken });
  } catch (error) {
    if (error.have == null) throw error;
    const opts = { pieces, broken };
    throw fail(`Only ${describeQty(item, error.have, opts)} of ${item.sku} at ${location.name}, need ${describeQty(item, Math.abs(amount), opts)}${await elsewhere(item, location, { pieces, broken })}.`, 409);
  }
  await sql(
    `UPDATE stock_location_stock
        SET whole_qty = $3, piece_remainder = $4, broken_qty = $5, broken_piece_remainder = $6, sqft = $7, updated_at = NOW()
      WHERE item_id = $1 AND location_id = $2`,
    [item.id, location.id, next.whole_qty, next.piece_remainder, next.broken_qty, next.broken_piece_remainder, next.sqft]
  );
  if (!movement) return;
  const stone = item.unit_of_measure === 'sqft';
  await sql(
    `INSERT INTO stock_movements (movement_number, movement_type, direction, item_id, location_id, quantity, quantity_sqft,
       tile_condition, unit_cost, labour_cost, transport_cost, source_type, source_id, reference_number, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      movement.number, movement.type, amount > 0 ? 'in' : 'out', item.id, location.id,
      stone ? 0 : Math.abs(amount), stone ? Math.abs(amount) : 0, broken ? 'broken' : 'whole',
      movement.unitCost ?? null, movement.labourCost || 0, movement.transportCost || 0,
      movement.sourceType || null, movement.sourceId ?? null, movement.reference || null, movement.notes || null, movement.createdBy || null,
    ]
  );
}

/**
 * Refuse a dispatch line that asks for more than the godown has. Checked when
 * a dispatch is saved; approval checks again (moveStock) because stock moves
 * in between. item needs id, sku, unit_of_measure, pieces_per_box and the
 * showroom_* columns (for the "on display" hint).
 */
export async function checkDispatchLine(item, location, { sqft = 0, whole = 0, broken = 0, pieces = false }) {
  const balance = await godownBalance(item.id, location.id);
  for (const [need, opts] of [[sqft, {}], [whole, { pieces }], [broken, { pieces, broken: true }]]) {
    if (!(need > 0)) continue;
    const have = available(item, balance, opts);
    if (need > have) {
      const where = await elsewhere(item, location, opts);
      throw fail(`Only ${describeQty(item, have, opts)} of ${item.sku} at ${location.name}, need ${describeQty(item, need, opts)}${where}${showroomHint(item) || '.'}`, 400);
    }
  }
}
