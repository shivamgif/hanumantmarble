import { NextResponse } from 'next/server';
import { approverUserIds, generateReference, getStockContext, hasAnyStockRole, normalizeText, notifyUsers, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { countDifference, COUNT_REASONS, readCount, systemCount, tooManyLines } from '@/lib/stock-count.mjs';
import { asItem } from '@/lib/location-stock.mjs';
import { stockLocation } from '@/lib/location-stock.js';

/**
 * A physical count: { reason, notes, items: [{ itemId, counted: { whole, pieces, broken, sqft } }] }.
 * Only differences are kept, as a change request another approver confirms
 * (PATCH /api/stock/change-requests/[id]). Nothing moves until then.
 */
export const POST = stockRoute(async function POST(request) {
  const { session, appUser } = await getStockContext(request);
  if (!hasAnyStockRole(appUser, ['admin', 'manager', 'stock_maintainer'])) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await request.json().catch(() => ({}));
  const tooMany = tooManyLines('count', body.items);
  if (tooMany) return NextResponse.json({ error: tooMany }, { status: 400 });
  const typed = new Map((Array.isArray(body.items) ? body.items : []).map((row) => [Number(row.itemId) || 0, row.counted]));
  if (!COUNT_REASONS.includes(body.reason)) return NextResponse.json({ error: 'Pick why the stock differs.' }, { status: 400 });

  // One godown per count: the one picked, else the person's own, else the default godown.
  let location;
  try {
    location = await stockLocation(body.locationId, appUser);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode || 400 });
  }
  const rows = await sql(
    `SELECT i.id, i.sku, i.name, i.unit_of_measure, i.pieces_per_box,
            ls.whole_qty, ls.piece_remainder, ls.broken_qty, ls.broken_piece_remainder, ls.sqft
     FROM stock_items i LEFT JOIN stock_location_stock ls ON ls.item_id = i.id AND ls.location_id = $2
     WHERE i.id = ANY($1::bigint[])`,
    [[...typed.keys()], location.id]
  );
  const lines = [];
  try {
    for (const item of rows.map((row) => asItem(row, row))) {
      const counted = readCount(item, typed.get(Number(item.id)));
      if (!counted) continue;
      const difference = countDifference(item, counted);
      if (!difference.main && !difference.broken) continue;
      lines.push({ itemId: Number(item.id), sku: item.sku, name: item.name, system: systemCount(item), counted, difference });
    }
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (!lines.length) return NextResponse.json({ matched: true, message: 'Everything counted matches the app.' });

  const [row] = await sql(
    `INSERT INTO stock_change_requests (request_number, source_entity_type, source_entity_id, request_type, requested_changes, reason, requested_by_user_id, requested_by_name)
     VALUES ($1, 'stock_item', $2, 'adjust', $3, $4, $5, $6) RETURNING id, request_number`,
    [
      generateReference('CNT'), lines[0].itemId, JSON.stringify({ reason: body.reason, locationId: location.id, locationName: location.name, lines }),
      [body.reason, normalizeText(body.notes).slice(0, 500)].filter(Boolean).join(': '), appUser.id, appUser.name || session.user.email,
    ]
  );
  await notifyUsers({
    userIds: await approverUserIds(),
    actorId: appUser.id,
    messageText: `${appUser.name || 'Staff'} counted stock at ${location.name}: ${lines.length} item${lines.length === 1 ? '' : 's'} differ from the app. Review and approve.`,
    sourceTable: 'stock_change_requests',
    sourceId: row.id,
    createdBy: session.user.email,
  });
  return NextResponse.json({ request: row, lines: lines.length }, { status: 201 });
});
