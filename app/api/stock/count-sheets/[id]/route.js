import { NextResponse } from 'next/server';
import { approverUserIds, generateReference, getStockContext, hasAnyStockRole, normalizeText, notifyUsers, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { COUNT_REASONS } from '@/lib/stock-count.mjs';
import { asItem } from '@/lib/location-stock.mjs';
import { countClash, sheetCount, sheetDifferences, sheetMark } from '@/lib/count-sheet.mjs';
import { readSheet } from '@/lib/count-sheet.js';

const COUNTERS = ['admin', 'manager', 'stock_maintainer'];
const json = (body, status = 200) => NextResponse.json(body, { status });

/** The sheet, its products and what has been counted, never the app's figures. */
export const GET = stockRoute(async function GET(request, context) {
  const { appUser } = await getStockContext(request);
  if (!hasAnyStockRole(appUser, COUNTERS)) return json({ error: 'Forbidden' }, 403);
  const found = await readSheet(Number((await context.params).id) || 0);
  if (!found) return json({ error: 'Count sheet not found.' }, 404);
  return json(found);
});

/**
 * { action: 'count', itemId, counted: { whole, pieces, broken, sqft }, seen } saves one product (all blank clears it);
 *   409 with the saved line when someone counted it since `seen` (its counted_at on this screen);
 * { action: 'submit', reason, notes, mark } sends the differences for approval; 409 when the counts changed since `mark`;
 * { action: 'cancel' } (approvers) closes an open sheet without changing stock.
 */
export const PATCH = stockRoute(async function PATCH(request, context) {
  const { session, appUser } = await getStockContext(request);
  if (!hasAnyStockRole(appUser, COUNTERS)) return json({ error: 'Forbidden' }, 403);
  const id = Number((await context.params).id) || 0;
  const body = await request.json().catch(() => ({}));
  const [sheet] = await sql(
    `SELECT s.*, l.name AS location_name FROM stock_count_sheets s JOIN stock_locations l ON l.id = s.location_id WHERE s.id = $1 FOR UPDATE OF s`,
    [id]
  );
  if (!sheet) return json({ error: 'Count sheet not found.' }, 404);
  if (sheet.status !== 'open') return json({ error: `${sheet.sheet_number} is ${sheet.status}: nothing more can be counted on it.` }, 409);

  if (body.action === 'count') {
    const [item] = await sql('SELECT id, sku, name, unit_of_measure, pieces_per_box FROM stock_items WHERE id = $1 AND is_active', [Number(body.itemId) || 0]);
    if (!item) return json({ error: 'That product is not active.' }, 400);
    let counted;
    try {
      counted = sheetCount(item, body.counted || {});
    } catch (error) {
      return json({ error: error.message }, 400);
    }
    const [saved] = await sql('SELECT item_id, counted, counted_by_name, counted_at FROM stock_count_sheet_lines WHERE sheet_id = $1 AND item_id = $2', [id, item.id]);
    if (countClash(saved, body.seen, counted)) return json({ error: `${saved.counted_by_name} counted ${item.name} too.`, clash: saved }, 409);
    if (!counted) {
      await sql('DELETE FROM stock_count_sheet_lines WHERE sheet_id = $1 AND item_id = $2', [id, item.id]);
      return json({ itemId: Number(item.id), counted: null });
    }
    const [line] = await sql(
      `INSERT INTO stock_count_sheet_lines (sheet_id, item_id, counted, counted_by_user_id, counted_by_name)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (sheet_id, item_id) DO UPDATE
         SET counted = EXCLUDED.counted, counted_by_user_id = EXCLUDED.counted_by_user_id, counted_by_name = EXCLUDED.counted_by_name, counted_at = NOW()
       RETURNING item_id, counted, counted_by_name, counted_at`,
      [id, item.id, JSON.stringify(counted), appUser.id, appUser.name || session.user.email]
    );
    // A product found on the shelf but not listed joins the sheet.
    await sql('UPDATE stock_count_sheets SET item_ids = array_append(item_ids, $2::bigint), updated_at = NOW() WHERE id = $1 AND NOT ($2::bigint = ANY(item_ids))', [id, item.id]);
    return json({ line });
  }

  if (body.action === 'cancel') {
    if (!hasAnyStockRole(appUser, ['admin', 'manager'])) return json({ error: 'Only an admin or manager can cancel a sheet.' }, 403);
    await sql(`UPDATE stock_count_sheets SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [id]);
    return json({ cancelled: true });
  }

  if (body.action !== 'submit') return json({ error: 'Unknown action' }, 400);
  const reason = COUNT_REASONS.includes(body.reason) ? body.reason : null;
  if (!reason) return json({ error: 'Pick why the stock differs.' }, 400);
  const lines = await sql('SELECT item_id, counted, counted_by_name, counted_at FROM stock_count_sheet_lines WHERE sheet_id = $1', [id]);
  if (!lines.length) return json({ error: 'Nothing has been counted on this sheet yet.' }, 400);
  if (body.mark !== undefined && body.mark !== sheetMark(lines)) return json({ error: 'Someone counted on this sheet just now. Check the new total, then send it again.', changed: true }, 409);
  const rows = await sql(
    `SELECT i.id, i.sku, i.name, i.unit_of_measure, i.pieces_per_box,
            ls.whole_qty, ls.piece_remainder, ls.broken_qty, ls.broken_piece_remainder, ls.sqft
       FROM stock_items i LEFT JOIN stock_location_stock ls ON ls.item_id = i.id AND ls.location_id = $2
      WHERE i.id = ANY($1::bigint[]) AND i.is_active`, // made inactive (merged) since it was counted: skipped
    [lines.map((line) => line.item_id), sheet.location_id]
  );
  let found;
  try {
    found = sheetDifferences(rows.map((row) => asItem(row, row)), lines);
  } catch (error) {
    return json({ error: error.message }, 400);
  }
  const listed = new Set([...sheet.item_ids.map(Number), ...lines.map((line) => Number(line.item_id))]).size;
  const summary = { sheetId: id, sheetNumber: sheet.sheet_number, counted: found.counted, matched: found.matched, uncounted: listed - found.counted };

  if (!found.lines.length) {
    await sql(`UPDATE stock_count_sheets SET status = 'approved', submitted_by_user_id = $2, submitted_at = NOW(), updated_at = NOW() WHERE id = $1`, [id, appUser.id]);
    return json({ matched: true, ...summary, message: `All ${found.counted} counted match the app: nothing to approve.` });
  }
  const [row] = await sql(
    `INSERT INTO stock_change_requests (request_number, source_entity_type, source_entity_id, request_type, requested_changes, reason, requested_by_user_id, requested_by_name)
     VALUES ($1, 'stock_item', $2, 'adjust', $3, $4, $5, $6) RETURNING id, request_number`,
    [
      generateReference('CNT'), found.lines[0].itemId,
      JSON.stringify({ reason, locationId: Number(sheet.location_id), locationName: sheet.location_name, lines: found.lines, ...summary }),
      [reason, `count sheet ${sheet.sheet_number}`, normalizeText(body.notes).slice(0, 500)].filter(Boolean).join(': '),
      appUser.id, appUser.name || session.user.email,
    ]
  );
  await sql(
    `UPDATE stock_count_sheets SET status = 'submitted', change_request_id = $2, submitted_by_user_id = $3, submitted_at = NOW(), updated_at = NOW() WHERE id = $1`,
    [id, row.id, appUser.id]
  );
  await notifyUsers({
    userIds: await approverUserIds(),
    actorId: appUser.id,
    messageText: `${appUser.name || 'Staff'} sent count sheet ${sheet.sheet_number} (${sheet.location_name}): ${found.lines.length} of ${found.counted} counted differ from the app. Review and approve.`,
    sourceTable: 'stock_change_requests',
    sourceId: row.id,
    createdBy: session.user.email,
  });
  return json({ request: row, lines: found.lines.length, ...summary }, 201);
});
