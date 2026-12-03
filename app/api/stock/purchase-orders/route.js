import { NextResponse } from 'next/server';
import { getRoleFlags, getStockContext, hasAnyStockRole, normalizeText, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { itemKind, orderState } from '@/lib/purchase-orders.mjs';

/** Newest 100 orders, each with what its purchases have brought so far. */
export const GET = stockRoute(async function GET(request) {
  const { appUser } = await getStockContext(request);
  if (!hasAnyStockRole(appUser, ['admin', 'manager', 'stock_maintainer', 'read_only_admin'])) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const rows = await sql(
    `SELECT po.id, po.po_number, po.order_date::text AS order_date, po.status, po.items, po.notes, s.name AS supplier_name, s.phone AS supplier_phone,
       (SELECT JSON_AGG(r) FROM (
          SELECT isi.item_id AS "itemId", SUM(CASE WHEN isi.received_qty_sqft > 0 THEN isi.received_qty_sqft ELSE isi.received_whole_qty + isi.received_broken_qty END) AS qty
          FROM stock_inbound_shipments p JOIN stock_inbound_shipment_items isi ON isi.inbound_shipment_id = p.id
          WHERE p.purchase_order_id = po.id AND p.approval_status <> 'rejected' GROUP BY isi.item_id) r) AS received
     FROM stock_purchase_orders po LEFT JOIN stock_suppliers s ON s.id = po.supplier_id
     WHERE JSONB_ARRAY_LENGTH(po.items) > 0
     ORDER BY po.id DESC LIMIT 100`
  );
  return NextResponse.json({ orders: rows.map((row) => ({ ...row, state: orderState(row) })) });
});

/** { supplierName, notes, items: [{ itemId, qty }] }. One kind of goods per order, as purchases are recorded. */
export const POST = stockRoute(async function POST(request) {
  const { session, appUser } = await getStockContext(request);
  if (!getRoleFlags(appUser.role).canApprove) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await request.json().catch(() => ({}));
  const name = normalizeText(body.supplierName).slice(0, 200);
  if (!name) return NextResponse.json({ error: 'Who is the order for? Enter the supplier.' }, { status: 400 });
  const wanted = new Map((Array.isArray(body.items) ? body.items : []).slice(0, 200).map((row) => [Number(row.itemId) || 0, Number(row.qty)]));
  wanted.delete(0);
  const stock = await sql('SELECT id, sku, name, unit_of_measure FROM stock_items WHERE id = ANY($1::bigint[])', [[...wanted.keys()]]);
  if (!stock.length) return NextResponse.json({ error: 'Add at least one item.' }, { status: 400 });
  const items = stock.map((item) => ({ itemId: Number(item.id), sku: item.sku, name: item.name, kind: itemKind(item), qty: wanted.get(Number(item.id)) }));
  const bad = items.find((item) => !(item.qty > 0) || (item.kind !== 'stone' && !Number.isInteger(item.qty)));
  if (bad) return NextResponse.json({ error: `Enter a quantity for ${bad.sku}.` }, { status: 400 });
  if (new Set(items.map((item) => item.kind)).size > 1) {
    return NextResponse.json({ error: 'Order tiles, bags and stone separately: each is received on its own form.' }, { status: 400 });
  }

  const [supplier] = await sql(
    `INSERT INTO stock_suppliers (name) VALUES ($1) ON CONFLICT (tenant_id, name) DO UPDATE SET updated_at = NOW() RETURNING id`,
    [name]
  );
  const [order] = await sql(
    `INSERT INTO stock_purchase_orders (id, po_number, supplier_id, status, items, notes, created_by)
     SELECT n, 'PO-' || n, $1, 'ordered', $2, $3, $4 FROM (SELECT nextval('stock_purchase_orders_id_seq') AS n) seq
     RETURNING id, po_number`,
    [supplier.id, JSON.stringify(items), normalizeText(body.notes).slice(0, 500) || null, session.user.email]
  );
  return NextResponse.json({ order }, { status: 201 });
});

/** { id, action: 'cancel' | 'close' }. Cancel before anything came; close when the rest is not coming. */
export const PATCH = stockRoute(async function PATCH(request) {
  const { appUser } = await getStockContext(request);
  if (!getRoleFlags(appUser.role).canApprove) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { id, action } = await request.json().catch(() => ({}));
  if (!['cancel', 'close'].includes(action)) return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  const [order] = await sql(
    `UPDATE stock_purchase_orders po SET status = $2, updated_at = NOW()
     WHERE id = $1 AND status = 'ordered'
       AND ($2 <> 'cancelled' OR NOT EXISTS (SELECT 1 FROM stock_inbound_shipments p WHERE p.purchase_order_id = po.id AND p.approval_status <> 'rejected'))
     RETURNING id`,
    [Number(id) || 0, action === 'cancel' ? 'cancelled' : 'received']
  );
  if (!order) return NextResponse.json({ error: 'Goods have already come against this order. Close it instead.' }, { status: 409 });
  return NextResponse.json({ order });
});
