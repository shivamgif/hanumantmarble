import { NextResponse } from 'next/server';
import { generateReference, getRoleFlags, getStockContext, notifyUsers, recordTimelineEvent, resolveSourceNotifications, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { applyDifference } from '@/lib/stock-count.mjs';

/** Apply an approved stock count: each difference on top of what is there now, with a movement for the record. */
async function applyCount(row, email) {
  const lines = [];
  // Item order, so two counts approved together cannot deadlock.
  for (const line of [...row.requested_changes.lines].sort((a, b) => a.itemId - b.itemId)) {
    const [item] = await sql(
      `SELECT id, sku, unit_of_measure, pieces_per_box, current_whole_qty, current_piece_remainder, current_broken_qty, current_sqft
       FROM stock_items WHERE id = $1 FOR UPDATE`,
      [line.itemId]
    );
    if (!item) throw new Error(`${line.sku} no longer exists.`);
    const { columns, units } = applyDifference(item, line.difference);
    const keys = Object.keys(columns);
    await sql(
      `UPDATE stock_items SET ${keys.map((key, i) => `${key} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`,
      [line.itemId, ...Object.values(columns)]
    );
    const stone = item.unit_of_measure === 'sqft';
    for (const [amount, condition] of [[line.difference.main, 'whole'], [line.difference.broken, 'broken']]) {
      if (!amount) continue;
      await sql(
        `INSERT INTO stock_movements (movement_number, movement_type, direction, item_id, quantity, quantity_sqft, tile_condition,
           source_type, source_id, reference_number, notes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'stock_count', $8, $9, $10, $11)`,
        [
          generateReference('CNT'), amount > 0 ? 'adjustment_plus' : 'adjustment_minus', amount > 0 ? 'in' : 'out', line.itemId,
          stone ? 0 : Math.abs(amount), stone ? Math.abs(amount) : 0, condition, row.id, row.request_number, row.reason, email,
        ]
      );
    }
    lines.push({ ...line, units });
  }
  return { ...row.requested_changes, lines };
}

/** { action: 'approve' | 'reject', notes }. Approving a stock count moves the stock. */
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
  // A correction moves no stock, so whoever asked for it may close it.
  if (row.request_type !== 'correct' && Number(row.requested_by_user_id) === Number(appUser.id)) {
    return NextResponse.json({ error: 'Another approver must review what you counted.' }, { status: 403 });
  }
  let changes = row.requested_changes;
  if (action === 'approve' && isCount) {
    try {
      changes = await applyCount(row, session.user.email);
    } catch (error) {
      return NextResponse.json({ error: error.message }, { status: 409 }); // rolls back every line
    }
  }
  const status = action === 'reject' ? 'rejected' : isCount ? 'implemented' : 'approved';
  const [saved] = await sql(
    `UPDATE stock_change_requests
        SET status = $1, requested_changes = $2, reviewed_by_user_id = $3, reviewed_at = NOW(), reviewed_notes = $4,
            approved_by_user_id = CASE WHEN $1 <> 'rejected' THEN $3::bigint END, approved_at = CASE WHEN $1 <> 'rejected' THEN NOW() END,
            implemented_by_user_id = CASE WHEN $1 = 'implemented' THEN $3::bigint END, implemented_at = CASE WHEN $1 = 'implemented' THEN NOW() END,
            updated_at = NOW()
      WHERE id = $5 RETURNING *`,
    [status, JSON.stringify(changes), appUser.id, String(notes || '').trim().slice(0, 500) || null, id]
  );
  const summary = `${isCount ? 'Stock count' : 'Change request'} ${row.request_number} ${action === 'reject' ? 'rejected' : 'approved'}`;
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
