import { NextResponse } from 'next/server';
import { approverUserIds, generateReference, getRoleFlags, getStockContext, normalizeText, notifyUsers, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { mergeProblem, mergeSummary } from '@/lib/product-merge.js';
import { productTwins } from '@/lib/product-twins.js';

// ponytail: pairs a request. Approving one runs ~30 queries a pair plus the To load rebuild in one server call (10 s limit); est. ~5 s at 8.
const TWIN_BATCH = 8;

const ids = (value) => String(value || '').split(',').map(Number).filter((id) => id > 0).slice(0, 2);

async function approver(request) {
  const { session, appUser } = await getStockContext(request);
  return getRoleFlags(appUser?.role).canApprove ? { session, appUser } : null;
}

/** ?ids=a,b → what each product holds and has been used for, and why they cannot be merged now (or null). */
export const GET = stockRoute(async function GET(request) {
  if (!(await approver(request))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const params = new URL(request.url).searchParams;
  if (params.get('view') === 'twins') return NextResponse.json({ twins: await productTwins(), batch: TWIN_BATCH });
  const [a, b] = ids(params.get('ids'));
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

/**
 * { pairs: [{ keepId, dropId }] } (at most TWIN_BATCH): twins from Settings → Tally → Products
 * as one merge request another approver confirms. Pairs that can't be merged now are refused,
 * all or nothing, so the person sees which and why.
 */
export const PATCH = stockRoute(async function PATCH(request) {
  const who = await approver(request);
  if (!who) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { session, appUser } = who;
  const body = await request.json().catch(() => ({}));
  const pairs = (Array.isArray(body.pairs) ? body.pairs : []).map((p) => ({ keepId: Number(p.keepId) || 0, dropId: Number(p.dropId) || 0 }));
  if (!pairs.length || pairs.length > TWIN_BATCH) return NextResponse.json({ error: `Send 1 to ${TWIN_BATCH} pairs at a time.` }, { status: 400 });
  const all = pairs.flatMap((p) => [p.keepId, p.dropId]);
  if (new Set(pairs.map((p) => p.dropId)).size < pairs.length || pairs.some((p) => pairs.some((q) => q.keepId === p.dropId))) {
    return NextResponse.json({ error: 'A product can be merged away only once, and not into one being merged away.' }, { status: 400 });
  }
  const products = await mergeSummary([...new Set(all)]);
  const name = (id) => products.find((p) => p.id === id)?.name || `#${id}`;
  for (const p of pairs) {
    const problem = await mergeProblem(p.keepId, p.dropId);
    if (problem) return NextResponse.json({ error: `${name(p.dropId)} → ${name(p.keepId)}: ${problem}` }, { status: 409 });
  }
  const merges = pairs.map((p) => ({ ...p, keepName: name(p.keepId), dropName: name(p.dropId) }));
  const [row] = await sql(
    `INSERT INTO stock_change_requests (request_number, source_entity_type, source_entity_id, request_type, requested_changes, reason, requested_by_user_id, requested_by_name)
     VALUES ($1, 'stock_item', $2, 'update', $3, $4, $5, $6) RETURNING id, request_number`,
    [
      generateReference('MRG'), pairs[0].dropId,
      JSON.stringify({ merge: true, merges, products }),
      normalizeText(body.reason).slice(0, 500) || 'Twins: the same tile, made again from Tally', appUser.id, appUser.name || session.user.email,
    ]
  );
  await notifyUsers({
    userIds: await approverUserIds(),
    actorId: appUser.id,
    messageText: `${appUser.name || 'Staff'} wants to merge ${merges.length} twin product${merges.length === 1 ? '' : 's'} (${merges.slice(0, 3).map((m) => m.dropName).join(', ')}${merges.length > 3 ? '…' : ''}). Review and approve.`,
    sourceTable: 'stock_change_requests',
    sourceId: row.id,
    createdBy: session.user.email,
  });
  return NextResponse.json({ request: row }, { status: 201 });
});
