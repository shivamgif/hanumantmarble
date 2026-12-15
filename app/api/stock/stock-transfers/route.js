import { NextResponse } from 'next/server';
import { approverUserIds, generateReference, getStockContext, hasAnyStockRole, normalizeText, notifyUsers, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { readCount, tooManyLines, typedAmount } from '@/lib/stock-count.mjs';
import { available, describeQty } from '@/lib/location-stock.mjs';
import { stockLocation } from '@/lib/location-stock.js';

/**
 * Move stock between godowns: { fromLocationId, toLocationId, notes, items: [{ itemId, moved: { whole, pieces, broken, sqft } }] }.
 * Kept as a change request another approver confirms (PATCH /api/stock/change-requests/[id]); nothing moves until then.
 */
export const POST = stockRoute(async function POST(request) {
  const { session, appUser } = await getStockContext(request);
  if (!hasAnyStockRole(appUser, ['admin', 'manager', 'stock_maintainer'])) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await request.json().catch(() => ({}));
  const tooMany = tooManyLines('move', body.items);
  if (tooMany) return NextResponse.json({ error: tooMany }, { status: 400 });
  const typed = new Map((Array.isArray(body.items) ? body.items : []).map((row) => [Number(row.itemId) || 0, row.moved]));
  if (!(Number(body.fromLocationId) > 0) || !(Number(body.toLocationId) > 0)) return NextResponse.json({ error: 'Pick the godown it leaves and the one it goes to.' }, { status: 400 });
  let from;
  let to;
  try {
    [from, to] = [await stockLocation(body.fromLocationId), await stockLocation(body.toLocationId)];
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode || 400 });
  }
  if (from.id === to.id) return NextResponse.json({ error: 'Pick two different godowns.' }, { status: 400 });

  const rows = await sql(
    `SELECT i.id, i.sku, i.name, i.unit_of_measure, i.pieces_per_box, ls.whole_qty, ls.piece_remainder, ls.broken_qty, ls.broken_piece_remainder, ls.sqft
     FROM stock_items i LEFT JOIN stock_location_stock ls ON ls.item_id = i.id AND ls.location_id = $2
     WHERE i.id = ANY($1::bigint[]) ORDER BY i.id`,
    [[...typed.keys()], from.id]
  );
  const lines = [];
  try {
    for (const item of rows) {
      const amount = typedAmount(item, typed.get(Number(item.id)));
      if (!amount || (!amount.main && !amount.broken)) continue;
      // Checked now so a mistake shows while typing; approval checks again, as stock moves in between.
      for (const [need, opts] of [[amount.main, { pieces: true }], [amount.broken, { broken: true }]]) {
        const have = available(item, item, opts);
        if (need > have) throw new Error(`Only ${describeQty(item, have, opts)} of ${item.sku} at ${from.name}, cannot move ${describeQty(item, need, opts)}.`);
      }
      lines.push({ itemId: Number(item.id), sku: item.sku, name: item.name, moved: readCount(item, typed.get(Number(item.id))), ...amount });
    }
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (!lines.length) return NextResponse.json({ error: 'Type how much of each item to move.' }, { status: 400 });

  const [row] = await sql(
    `INSERT INTO stock_change_requests (request_number, source_entity_type, source_entity_id, request_type, requested_changes, reason, requested_by_user_id, requested_by_name)
     VALUES ($1, 'stock_item', $2, 'transfer', $3, $4, $5, $6) RETURNING id, request_number`,
    [
      generateReference('TRF'), lines[0].itemId,
      JSON.stringify({ fromLocationId: from.id, fromName: from.name, toLocationId: to.id, toName: to.name, lines }),
      normalizeText(body.notes).slice(0, 500) || `Move from ${from.name} to ${to.name}`, appUser.id, appUser.name || session.user.email,
    ]
  );
  await notifyUsers({
    userIds: await approverUserIds(),
    actorId: appUser.id,
    messageText: `${appUser.name || 'Staff'} wants to move ${lines.length} item${lines.length === 1 ? '' : 's'} from ${from.name} to ${to.name}. Review and approve.`,
    sourceTable: 'stock_change_requests',
    sourceId: row.id,
    createdBy: session.user.email,
  });
  return NextResponse.json({ request: row, lines: lines.length }, { status: 201 });
});
