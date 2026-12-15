// Stock counts, database side: applying an approved count in one go (a count
// sheet can hold a thousand products, too many to move one query at a time
// inside a function's time limit), and reading a count sheet.
//
// Same rules as moveStock (lib/location-stock.js): the count's DIFFERENCE is
// added to what the godown holds now, each change is logged as a movement, and
// the database trigger keeps stock_items' totals equal to the godowns' sum.
// Lock order: the change request row (locked by the caller) → stock_items by
// ascending id → stock_location_stock rows.
//
// Relative imports so scripts can load this under bare node.
import { sql } from './db.js';
import { perBox } from './location-stock.mjs';
import { godownOrDefault, lockItems } from './location-stock.js';
import { countMove } from './count-sheet.mjs';

const fail = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode });

/** Apply an approved stock count (a change request row): every difference, logged. → the changes to store. */
export async function applyCount(row, email) {
  const changes = row.requested_changes;
  // Counts saved before godowns were tracked were of the default godown.
  const location = await godownOrDefault(changes.locationId);
  const ids = changes.lines.map((line) => Number(line.itemId));
  await lockItems(ids);
  const items = new Map((await sql('SELECT id, sku, unit_of_measure, pieces_per_box FROM stock_items WHERE id = ANY($1::bigint[])', [ids]))
    .map((item) => [Number(item.id), item]));
  const balances = new Map((await sql(
    'SELECT * FROM stock_location_stock WHERE location_id = $1 AND item_id = ANY($2::bigint[]) ORDER BY item_id FOR UPDATE',
    [location.id, ids]
  )).map((balance) => [Number(balance.item_id), balance]));

  const rows = [];
  const moves = [];
  const lines = [];
  for (const line of [...changes.lines].sort((a, b) => a.itemId - b.itemId)) {
    const item = items.get(Number(line.itemId));
    if (!item) throw fail(`${line.sku} no longer exists.`);
    let result;
    try {
      result = countMove(item, balances.get(Number(item.id)), line.difference);
    } catch (error) {
      if (error.have == null) throw error;
      throw fail(`${item.sku} has moved since the count and would go below zero at ${location.name}. Count it again.`);
    }
    if (result.moves.length) rows.push({ id: item.id, ...result.next });
    for (const move of result.moves) moves.push({ item, ...move });
    // In the stock unit (boxes, bags, sqft), as the valuation counts it.
    lines.push({ ...line, units: line.difference.main / perBox(item) });
  }

  if (rows.length) {
    await sql(
      `INSERT INTO stock_location_stock (item_id, location_id, whole_qty, piece_remainder, broken_qty, broken_piece_remainder, sqft, updated_at)
       SELECT u.item_id, $1, u.w, u.p, u.b, u.bp, u.s, NOW()
         FROM unnest($2::bigint[], $3::int[], $4::int[], $5::int[], $6::int[], $7::numeric[]) AS u(item_id, w, p, b, bp, s)
       ON CONFLICT (item_id, location_id) DO UPDATE
         SET whole_qty = EXCLUDED.whole_qty, piece_remainder = EXCLUDED.piece_remainder, broken_qty = EXCLUDED.broken_qty,
             broken_piece_remainder = EXCLUDED.broken_piece_remainder, sqft = EXCLUDED.sqft, updated_at = NOW()`,
      [location.id, ...['id', 'whole_qty', 'piece_remainder', 'broken_qty', 'broken_piece_remainder', 'sqft'].map((field) => rows.map((r) => r[field]))]
    );
    const stone = (item) => item.unit_of_measure === 'sqft';
    await sql(
      `INSERT INTO stock_movements (movement_number, movement_type, direction, item_id, location_id, quantity, quantity_sqft,
         tile_condition, source_type, source_id, reference_number, notes, created_by)
       SELECT u.n, u.t, u.d, u.i, $1, u.q, u.qs, u.c, 'stock_count', $2, $3, $4, $5
         FROM unnest($6::text[], $7::text[], $8::text[], $9::bigint[], $10::int[], $11::numeric[], $12::text[]) AS u(n, t, d, i, q, qs, c)`,
      [
        location.id, row.id, row.request_number, row.reason, email,
        moves.map((m) => `MOV-${row.request_number}-${m.item.id}-${m.broken ? 'B' : 'W'}`),
        moves.map((m) => (m.qty > 0 ? 'adjustment_plus' : 'adjustment_minus')),
        moves.map((m) => (m.qty > 0 ? 'in' : 'out')),
        moves.map((m) => m.item.id),
        moves.map((m) => (stone(m.item) ? 0 : Math.abs(m.qty))),
        moves.map((m) => (stone(m.item) ? Math.abs(m.qty) : 0)),
        moves.map((m) => (m.broken ? 'broken' : 'whole')),
      ]
    );
  }
  return { ...changes, locationId: location.id, locationName: location.name, lines };
}

/** A count sheet with its products and what has been counted, never the app's figures (the sheet is blind). */
export async function readSheet(id) {
  const [sheet] = await sql(
    `SELECT s.*, l.name AS location_name, b.name AS brand_name, t.name AS type_name, r.request_number
       FROM stock_count_sheets s
       JOIN stock_locations l ON l.id = s.location_id
       LEFT JOIN stock_brands b ON b.id = s.brand_id
       LEFT JOIN stock_types t ON t.id = s.type_id
       LEFT JOIN stock_change_requests r ON r.id = s.change_request_id
      WHERE s.id = $1`,
    [id]
  );
  if (!sheet) return null;
  const lines = await sql(
    'SELECT item_id, counted, counted_by_name, counted_at FROM stock_count_sheet_lines WHERE sheet_id = $1',
    [id]
  );
  const ids = [...new Set([...sheet.item_ids.map(Number), ...lines.map((line) => Number(line.item_id))])];
  const items = await sql(
    `SELECT i.id, i.sku, i.name, i.unit_of_measure, i.pieces_per_box, sz.label AS size_label, ty.unit_label
       FROM stock_items i LEFT JOIN stock_sizes sz ON sz.id = i.size_id LEFT JOIN stock_types ty ON ty.id = i.type_id
      WHERE i.id = ANY($1::bigint[]) ORDER BY i.name, i.id`,
    [ids]
  );
  return { sheet, items, lines };
}
