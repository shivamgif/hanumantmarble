import { NextResponse } from 'next/server';
import { getRoleFlags, getStockContext, notifyUsers, recordTimelineEvent, resolveSourceNotifications, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { perBox } from '@/lib/location-stock.mjs';
import { godownOrDefault, lockItems, moveStock, stockLocation } from '@/lib/location-stock.js';
import { applyMerge } from '@/lib/product-merge.js';
import { logAudit } from '@/lib/audit-logger';

/** Apply an approved stock count: each difference on top of what is there now, with a movement for the record. */
async function applyCount(row, email) {
  const changes = row.requested_changes;
  // Counts saved before godowns were tracked were of the default godown.
  const location = await godownOrDefault(changes.locationId);
  await lockItems(changes.lines.map((line) => line.itemId));
  const lines = [];
  for (const line of [...changes.lines].sort((a, b) => a.itemId - b.itemId)) {
    const [item] = await sql('SELECT id, sku, unit_of_measure, pieces_per_box FROM stock_items WHERE id = $1', [line.itemId]);
    if (!item) throw new Error(`${line.sku} no longer exists.`);
    // main is in pieces (or bags, sqft), broken in boxes: see countDifference.
    for (const [qty, broken] of [[line.difference.main, false], [line.difference.broken, true]]) {
      try {
        await moveStock({
          item, location, qty, pieces: !broken, broken,
          movement: {
            number: `MOV-${row.request_number}-${item.id}-${broken ? 'B' : 'W'}`, type: qty > 0 ? 'adjustment_plus' : 'adjustment_minus',
            sourceType: 'stock_count', sourceId: row.id, reference: row.request_number, notes: row.reason, createdBy: email,
          },
        });
      } catch (error) {
        if (!error.statusCode) throw error;
        throw new Error(`${item.sku} has moved since the count and would go below zero at ${location.name}. Count it again.`);
      }
    }
    // In the stock unit (boxes, bags, sqft), as the valuation counts it.
    lines.push({ ...line, units: line.difference.main / perBox(item) });
  }
  return { ...changes, locationId: location.id, locationName: location.name, lines };
}

/** Apply an approved move between godowns: out of one, into the other, both logged. */
async function applyTransfer(row, email) {
  const changes = row.requested_changes;
  // Godowns that were closed since the request refuse here, rather than taking stock somewhere else.
  const [from, to] = [await stockLocation(changes.fromLocationId), await stockLocation(changes.toLocationId)];
  await lockItems(changes.lines.map((line) => line.itemId));
  for (const line of [...changes.lines].sort((a, b) => a.itemId - b.itemId)) {
    const [item] = await sql('SELECT id, sku, unit_of_measure, pieces_per_box FROM stock_items WHERE id = $1', [line.itemId]);
    if (!item) throw new Error(`${line.sku} no longer exists.`);
    for (const [qty, broken] of [[line.main, false], [line.broken, true]]) {
      for (const [location, sign, type] of [[from, -1, 'transfer_out'], [to, 1, 'transfer_in']]) {
        await moveStock({
          item, location, qty: sign * qty, pieces: !broken, broken,
          movement: {
            number: `MOV-${row.request_number}-${item.id}-${broken ? 'B' : 'W'}-${sign < 0 ? 'OUT' : 'IN'}`, type, sourceType: 'stock_transfer', sourceId: row.id, reference: row.request_number,
            notes: `${from.name} → ${to.name}${row.reason ? `: ${row.reason}` : ''}`, createdBy: email,
          },
        });
      }
    }
  }
  return changes;
}

/** { action: 'approve' | 'reject', notes }. Approving a stock count or a move between godowns moves the stock. */
export const PATCH = stockRoute(async function PATCH(request, context) {
  const { session, appUser } = await getStockContext(request);
  if (!getRoleFlags(appUser.role).canApprove) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const id = Number((await context.params).id) || 0;
  const { action, notes } = await request.json().catch(() => ({}));
  if (!['approve', 'reject'].includes(action)) return NextResponse.json({ error: 'Unknown action' }, { status: 400 });

  const [row] = await sql('SELECT * FROM stock_change_requests WHERE id = $1 FOR UPDATE', [id]);
  if (!row) return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  if (!['pending', 'reviewed'].includes(row.status)) return NextResponse.json({ error: `Already ${row.status}.` }, { status: 409 });

  const isCount = row.request_type === 'adjust' && row.source_entity_type === 'stock_item' && row.requested_changes?.lines;
  const isTransfer = row.request_type === 'transfer';
  const isMerge = row.request_type === 'update' && row.source_entity_type === 'stock_item' && row.requested_changes?.merge === true;
  const movesStock = isCount || isTransfer || isMerge;
  // A correction moves no stock, so whoever asked for it may close it.
  if (row.request_type !== 'correct' && Number(row.requested_by_user_id) === Number(appUser.id)) {
    return NextResponse.json({ error: `Another approver must review what you ${isMerge ? 'asked to merge' : isTransfer ? 'moved' : 'counted'}.` }, { status: 403 });
  }
  let changes = row.requested_changes;
  if (action === 'approve' && movesStock) {
    try {
      changes = await (isMerge ? applyMerge : isTransfer ? applyTransfer : applyCount)(row, session.user.email);
    } catch (error) {
      return NextResponse.json({ error: error.message }, { status: 409 }); // rolls back every line
    }
  }
  const status = action === 'reject' ? 'rejected' : movesStock ? 'implemented' : 'approved';
  const [saved] = await sql(
    `UPDATE stock_change_requests
        SET status = $1, requested_changes = $2, reviewed_by_user_id = $3, reviewed_at = NOW(), reviewed_notes = $4,
            approved_by_user_id = CASE WHEN $1 <> 'rejected' THEN $3::bigint END, approved_at = CASE WHEN $1 <> 'rejected' THEN NOW() END,
            implemented_by_user_id = CASE WHEN $1 = 'implemented' THEN $3::bigint END, implemented_at = CASE WHEN $1 = 'implemented' THEN NOW() END,
            updated_at = NOW()
      WHERE id = $5 RETURNING *`,
    [status, JSON.stringify(changes), appUser.id, String(notes || '').trim().slice(0, 500) || null, id]
  );
  if (isMerge && action === 'approve') {
    await logAudit({
      action: 'merge_items', entityType: 'stock_items', entityId: changes.dropId, userId: appUser.id, userEmail: session.user.email,
      details: `${changes.dropName} (#${changes.dropId}) merged into ${changes.keepName} (#${changes.keepId}) by ${row.request_number}`,
      changes: { keepId: changes.keepId, dropId: changes.dropId, requestedBy: row.requested_by_user_id, isActive: false }, request,
    });
  }
  const summary = `${isMerge ? 'Product merge' : isCount ? 'Stock count' : isTransfer ? 'Stock move' : 'Change request'} ${row.request_number} ${action === 'reject' ? 'rejected' : 'approved'}`;
  await recordTimelineEvent({
    eventType: action === 'reject' ? 'change_rejected' : 'change_approved',
    entityType: 'change_request', entityId: id, summary, userId: appUser.id,
  });
  await resolveSourceNotifications('stock_change_requests', id);
  await notifyUsers({
    userIds: [row.requested_by_user_id], actorId: appUser.id, messageText: `${summary}${notes ? `: ${String(notes).slice(0, 200)}` : ''}`,
    sourceTable: 'stock_change_requests', sourceId: id, createdBy: session.user.email,
  });
  return NextResponse.json({ request: saved });
});
