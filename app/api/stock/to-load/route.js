import { NextResponse } from 'next/server';
import { ensureDatabaseAvailable, getRoleFlags, getStockContext, hasAnyStockRole, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { logAudit } from '@/lib/audit-logger';
import { istToday } from '@/lib/attendance.mjs';
import { tallyAdminGuard } from '@/lib/tally-sync';
import { loadSettings, syncTallyDraftsSince, tallyView, toLoadWithNumber } from '@/lib/tally-drafts';
import { shipmentLines } from '@/lib/delivery.mjs';

// Tally sales waiting to load (Phase 4A): the loaders' list, and the managers'
// switch-on and "changed in Tally after loading".

const OPEN = "o.approval_status = 'draft' AND o.status = 'draft'";
const LIVE = "o.approval_status NOT IN ('draft', 'rejected') AND o.status <> 'cancelled'";
// A sale that could load at a godown switched on in the app (the waiting and preview counts).
const LOADABLE = `v.kind = 'sale' AND v.state IN ('ok', 'accepted') AND NOT v.is_cancelled AND v.deleted_in_tally_at IS NULL
  AND v.lines_loaded AND v.voucher_date >= $1::date
  AND NOT EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.tally_voucher_id = v.id AND ${LIVE})`;
const AT_LOADING = `JOIN tally_voucher_lines l ON l.voucher_id = v.id
  JOIN tally_links g ON g.kind = 'godown' AND g.tally_name = l.godown AND g.meta->>'role' = 'stock'
  JOIN stock_locations s ON s.id = g.target_id AND s.loads_in_app AND s.is_active`;

async function list(appUser, { search }) {
  const values = [istToday()];
  const where = [OPEN];
  // A loader sees their own godown's, when it loads in the app; approvers see every godown's.
  if (!getRoleFlags(appUser?.role).canApprove && appUser?.default_location_id) {
    const [home] = await sql('SELECT id FROM stock_locations WHERE id = $1 AND loads_in_app', [appUser.default_location_id]);
    if (home) where.push(`o.source_location_id = $${values.push(Number(home.id))}`);
  }
  if (search) {
    const p = `$${values.push(`%${search}%`)}`;
    where.push(`(o.invoice_number ILIKE ${p} OR c.name ILIKE ${p} OR c.phone ILIKE ${p} OR v.party_ledger ILIKE ${p} OR v.data->'phones'->>'valid' ILIKE ${p})`);
  }
  const rows = await sql(
    `SELECT o.id, o.shipment_number, o.invoice_number, o.source_location_id, loc.name AS location_name, o.truck_license_plate_snapshot AS truck,
            v.id AS voucher_id, v.voucher_date::text AS date, ($1::date - v.voucher_date) AS age_days,
            COALESCE(c.name, v.party_name) AS customer_name, c.id AS customer_id, v.party_area AS area,
            COALESCE(c.phone, v.data->'phones'->'valid'->>0) AS phone, u.name AS salesperson_name,
            (SELECT r.approval_notes FROM stock_outbound_shipments r
              WHERE r.tally_voucher_id = o.tally_voucher_id AND r.source_location_id = o.source_location_id AND r.approval_status = 'rejected'
              ORDER BY r.reviewed_at DESC NULLS LAST LIMIT 1) AS rejected_note,
            q.lines, q.box, q.pcs, q.broken, q.bags, q.sqft
       FROM stock_outbound_shipments o
       JOIN tally_vouchers v ON v.id = o.tally_voucher_id
       LEFT JOIN stock_customers c ON c.id = o.customer_id
       LEFT JOIN stock_locations loc ON loc.id = o.source_location_id
       LEFT JOIN stock_app_users u ON u.id = o.salesperson_user_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS lines,
                SUM(CASE WHEN i.unit_of_measure NOT IN ('bag', 'sqft') AND soi.sell_unit <> 'piece' THEN soi.loaded_whole_qty ELSE 0 END)::int AS box,
                SUM(CASE WHEN i.unit_of_measure NOT IN ('bag', 'sqft') AND soi.sell_unit = 'piece' THEN soi.loaded_whole_qty ELSE 0 END)::int AS pcs,
                SUM(soi.loaded_broken_qty)::int AS broken,
                SUM(CASE WHEN i.unit_of_measure = 'bag' THEN soi.loaded_whole_qty ELSE 0 END)::int AS bags,
                SUM(CASE WHEN i.unit_of_measure = 'sqft' THEN soi.qty_sqft ELSE 0 END)::float AS sqft
           FROM stock_outbound_shipment_items soi JOIN stock_items i ON i.id = soi.item_id
          WHERE soi.outbound_shipment_id = o.id
       ) q ON TRUE
      WHERE ${where.join(' AND ')}
      ORDER BY v.voucher_date, o.id
      LIMIT 500`,
    values
  );
  const id = (v) => (v == null ? null : Number(v));
  return rows.map((r) => ({ ...r, id: id(r.id), voucher_id: id(r.voucher_id), customer_id: id(r.customer_id), source_location_id: id(r.source_location_id), age_days: Number(r.age_days) }));
}

/** Sales since the start day with a line at a loading godown whose Tally item has no app product. */
async function waitingCount(loadFrom) {
  const [row] = await sql(
    `SELECT COUNT(DISTINCT v.id)::int AS n FROM tally_vouchers v ${AT_LOADING}
       LEFT JOIN tally_links ik ON ik.kind = 'item' AND ik.tally_name = l.tally_item
       LEFT JOIN stock_items i ON i.id = ik.target_id AND i.is_active
      WHERE ${LOADABLE} AND i.id IS NULL`,
    [loadFrom]
  );
  return row.n;
}

const CHANGED = `o.tally_goods_hash IS NOT NULL AND ${LIVE}
  AND (o.tally_goods_hash <> v.goods_hash OR v.deleted_in_tally_at IS NOT NULL OR v.is_cancelled)`;

async function changed({ count = false } = {}) {
  if (count) {
    const [row] = await sql(`SELECT COUNT(*)::int AS n FROM stock_outbound_shipments o JOIN tally_vouchers v ON v.id = o.tally_voucher_id WHERE ${CHANGED}`);
    return row.n;
  }
  const rows = await sql(
    `SELECT o.*, COALESCE(c.name, v.party_name) AS customer_name, loc.name AS location_name
       FROM stock_outbound_shipments o JOIN tally_vouchers v ON v.id = o.tally_voucher_id
       LEFT JOIN stock_customers c ON c.id = o.customer_id
       LEFT JOIN stock_locations loc ON loc.id = o.source_location_id
      WHERE ${CHANGED} ORDER BY v.voucher_date DESC, o.id LIMIT 100`
  );
  const out = [];
  for (const o of rows) {
    const lines = await sql(
      `SELECT soi.*, i.unit_of_measure, i.name AS item_name FROM stock_outbound_shipment_items soi
         JOIN stock_items i ON i.id = soi.item_id WHERE soi.outbound_shipment_id = $1 ORDER BY soi.id`,
      [o.id]
    );
    const view = await tallyView(o, lines);
    // Tally now is what Tally leaves for this truck after the other live dispatches; loaded is this one.
    const names = new Map(lines.map((l) => [Number(l.item_id), l.item_name]));
    const missing = view.left.map((r) => Number(r.itemId)).filter((id) => !names.has(id));
    if (missing.length) for (const r of await sql('SELECT id, name FROM stock_items WHERE id = ANY($1::bigint[])', [missing])) names.set(Number(r.id), r.name);
    out.push({
      id: Number(o.id), shipment_number: o.shipment_number, invoice_number: o.invoice_number, voucher_id: Number(o.tally_voucher_id),
      approval_status: o.approval_status, customer_name: o.customer_name, location_name: o.location_name,
      deleted: view.deleted, tallyNow: view.left, loaded: shipmentLines(lines).map((l) => ({ ...l, itemId: Number(l.itemId) })), names: Object.fromEntries(names),
    });
  }
  return out;
}

export const GET = stockRoute(async function GET(request) {
  const { session, appUser } = await getStockContext(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await ensureDatabaseAvailable())) return NextResponse.json({ error: 'Database not configured yet.' }, { status: 503 });
  if (!hasAnyStockRole(appUser, ['admin', 'manager', 'stock_maintainer'])) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { searchParams } = new URL(request.url);
  const approver = getRoleFlags(appUser?.role).canApprove;

  // The new-dispatch form: is this Tally number already waiting at this godown?
  if (searchParams.has('number')) {
    const found = await toLoadWithNumber(searchParams.get('number'), Number(searchParams.get('locationId')) || null);
    return NextResponse.json({ item: found ? { id: Number(found.id), invoice_number: found.invoice_number } : null });
  }
  const view = searchParams.get('view');
  if (view === 'changed') {
    if (!approver) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return NextResponse.json({ rows: await changed() });
  }
  if (view === 'settings') {
    if (!approver) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const [[tenant], loading] = await Promise.all([
      sql("SELECT settings->'tally'->>'loadFrom' AS load_from FROM tenants WHERE id = app_tenant()"),
      sql("SELECT id, name FROM stock_locations WHERE loads_in_app AND is_active ORDER BY name"),
    ]);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get('from') || '') ? searchParams.get('from') : null;
    const [preview] = from && loading.length
      ? await sql(`SELECT COUNT(DISTINCT v.id)::int AS n FROM tally_vouchers v ${AT_LOADING} WHERE ${LOADABLE}`, [from])
      : [null];
    return NextResponse.json({ loadFrom: tenant?.load_from || null, loading, preview: preview?.n ?? null });
  }

  const settings = await loadSettings();
  const items = settings ? await list(appUser, { search: searchParams.get('search')?.trim() || '' }) : [];
  return NextResponse.json({
    on: Boolean(settings),
    items,
    waiting: approver && settings ? await waitingCount(settings.loadFrom) : 0,
    changed: approver ? await changed({ count: true }) : 0,
  });
});

export const PATCH = stockRoute(async function PATCH(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const user = gate.appUser;
  const body = await request.json().catch(() => ({}));

  if (body.action === 'fine_as_loaded') {
    const note = String(body.note || '').trim();
    if (note.length < 3) return NextResponse.json({ error: 'Say why the dispatch is right as loaded.' }, { status: 400 });
    const [row] = await sql(
      `UPDATE stock_outbound_shipments o SET tally_goods_hash = v.goods_hash, updated_at = NOW()
         FROM tally_vouchers v WHERE o.id = $1 AND v.id = o.tally_voucher_id AND ${CHANGED} RETURNING o.id, o.shipment_number`,
      [Number(body.id)]
    );
    if (!row) return NextResponse.json({ error: 'This dispatch is no longer listed as changed.' }, { status: 409 });
    await logAudit({ action: 'tally_fine_as_loaded', entityType: 'stock_outbound_shipments', entityId: row.id, userId: user.id, userEmail: user.email, details: { note }, request });
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'set_load_from') {
    const from = body.from == null || body.from === '' ? null : String(body.from);
    if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) return NextResponse.json({ error: 'Pick a date.' }, { status: 400 });
    if (from && from > istToday()) return NextResponse.json({ error: 'Pick today or an earlier day.' }, { status: 400 });
    await sql(
      `UPDATE tenants SET settings = jsonb_set(COALESCE(settings, '{}'), '{tally}',
         CASE WHEN $1::text IS NULL THEN COALESCE(settings->'tally', '{}') - 'loadFrom'
              ELSE COALESCE(settings->'tally', '{}') || jsonb_build_object('loadFrom', $1::text) END)
        WHERE id = app_tenant()`,
      [from]
    );
    // Off: the open items go (nothing was loaded from them). On: every sale since the day becomes one.
    const result = from
      ? await syncTallyDraftsSince(from)
      : { removed: (await sql("DELETE FROM stock_outbound_shipments WHERE approval_status = 'draft' AND status = 'draft' RETURNING id")).length };
    await logAudit({ action: 'tally_load_from', entityType: 'tenants', entityId: null, userId: user.id, userEmail: user.email, details: { from, ...result }, request });
    return NextResponse.json({ loadFrom: from, ...result });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
});
