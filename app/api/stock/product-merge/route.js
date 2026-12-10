import { NextResponse } from 'next/server';
import { approverUserIds, generateReference, getRoleFlags, getStockContext, normalizeText, notifyUsers, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { mergeProblem, mergeSummary } from '@/lib/product-merge.js';

const ids = (value) => String(value || '').split(',').map(Number).filter((id) => id > 0).slice(0, 2);

async function approver(request) {
  const { session, appUser } = await getStockContext(request);
  return getRoleFlags(appUser?.role).canApprove ? { session, appUser } : null;
}

/** ?ids=a,b → what each product holds and has been used for, and why they cannot be merged now (or null). */
export const GET = stockRoute(async function GET(request) {
  if (!(await approver(request))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const [a, b] = ids(new URL(request.url).searchParams.get('ids'));
  if (!a || !b) return NextResponse.json({ error: 'Pick two products.' }, { status: 400 });
  return NextResponse.json({ products: await mergeSummary([a, b]), problem: await mergeProblem(a, b) });
});

/**
 * { keepId, dropId, reason } → a merge request another approver confirms
 * (PATCH /api/stock/change-requests/[id]); nothing changes until then.
 */
export const POST = stockRoute(async function POST(request) {
  const who = await approver(request);
  if (!who) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { session, appUser } = who;
  const body = await request.json().catch(() => ({}));
  const keepId = Number(body.keepId) || 0;
  const dropId = Number(body.dropId) || 0;
  const problem = await mergeProblem(keepId, dropId);
  if (problem) return NextResponse.json({ error: problem }, { status: 409 });

  const products = await mergeSummary([keepId, dropId]);
  const [keep, drop] = [keepId, dropId].map((id) => products.find((p) => p.id === id));
  const [row] = await sql(
    `INSERT INTO stock_change_requests (request_number, source_entity_type, source_entity_id, request_type, requested_changes, reason, requested_by_user_id, requested_by_name)
     VALUES ($1, 'stock_item', $2, 'update', $3, $4, $5, $6) RETURNING id, request_number`,
    [
      generateReference('MRG'), dropId,
      JSON.stringify({ merge: true, keepId, keepName: keep.name, dropId, dropName: drop.name, products }),
      normalizeText(body.reason).slice(0, 500) || `Duplicate of ${keep.name}`, appUser.id, appUser.name || session.user.email,
    ]
  );
  await notifyUsers({
    userIds: await approverUserIds(),
    actorId: appUser.id,
    messageText: `${appUser.name || 'Staff'} wants to merge ${drop.name} (#${dropId}) into ${keep.name} (#${keepId}). Review and approve.`,
    sourceTable: 'stock_change_requests',
    sourceId: row.id,
    createdBy: session.user.email,
  });
  return NextResponse.json({ request: row }, { status: 201 });
});
