// Tally sales as "To load" dispatches: the database side of lib/tally-drafts.mjs.
// Runs inside the request's transaction (withTenant). Lock order: the Tally
// voucher, then its dispatches (lib/location-stock.js names the rest).
import { sql } from './db.js';
import { normaliseBillNo } from './gst-returns.mjs';
import { shipmentLines } from './delivery.mjs';
import { generateReference } from './stock-workflow.js';
import { defaultGodown } from './location-stock.js';
import { draftPlan, fitsTally, tallyLeft, tallyLoadLines } from './tally-drafts.mjs';

const NO_TRUCK = /^(self|porter|by hand|-+)?$/i;

/** Who loads in the app and from which day; null when To load is off. */
export async function loadSettings() {
  const [[tenant], places] = await Promise.all([
    sql("SELECT settings->'tally'->>'loadFrom' AS load_from FROM tenants WHERE id = app_tenant()"),
    sql("SELECT id FROM stock_locations WHERE loads_in_app AND is_active AND location_type IN ('warehouse', 'yard')"),
  ]);
  if (!tenant?.load_from || !places.length) return null;
  return { loadFrom: tenant.load_from, loading: new Set(places.map((p) => Number(p.id))) };
}

/** The sale's goods lines with their app product and godown link. */
async function voucherLines(voucherId) {
  const rows = await sql(
    `SELECT l.tally_item, l.qty, l.unit, l.rate, gk.target_id AS location_id, gk.meta->>'role' AS role,
            i.id AS item_id, i.unit_of_measure
       FROM tally_voucher_lines l
       LEFT JOIN tally_links gk ON gk.kind = 'godown' AND gk.tally_name = l.godown
       LEFT JOIN tally_links ik ON ik.kind = 'item' AND ik.tally_name = l.tally_item
       LEFT JOIN stock_items i ON i.id = ik.target_id AND i.is_active
      WHERE l.voucher_id = $1 AND l.direction = ''
      ORDER BY l.line_no, l.batch_no`,
    [voucherId]
  );
  return rows.map((r) => ({
    tallyItem: r.tally_item, qty: Number(r.qty), unit: r.unit, rate: Number(r.rate),
    locationId: r.location_id == null ? null : Number(r.location_id), role: r.role,
    itemId: r.item_id == null ? null : Number(r.item_id), unitOfMeasure: r.unit_of_measure,
  }));
}

/** Every dispatch linked to the sale, with its lines, by godown (none = the default). */
export async function voucherDispatches(voucherId, { lock = true } = {}) {
  const home = (await defaultGodown()).id;
  if (lock) await sql('SELECT id FROM stock_outbound_shipments WHERE tally_voucher_id = $1 ORDER BY id FOR UPDATE', [voucherId]);
  const list = await sql(
    `SELECT o.id, COALESCE(o.source_location_id, $2) AS location_id, o.approval_status, o.status,
            COALESCE(json_agg(json_build_object('item_id', l.item_id, 'unit_of_measure', i.unit_of_measure, 'sell_unit', l.sell_unit,
              'loaded_whole_qty', l.loaded_whole_qty, 'loaded_broken_qty', l.loaded_broken_qty, 'qty_sqft', l.qty_sqft,
              'rate_per_unit', l.rate_per_unit)) FILTER (WHERE l.id IS NOT NULL), '[]') AS lines
       FROM stock_outbound_shipments o
       LEFT JOIN stock_outbound_shipment_items l ON l.outbound_shipment_id = o.id
       LEFT JOIN stock_items i ON i.id = l.item_id
      WHERE o.tally_voucher_id = $1
      GROUP BY o.id ORDER BY o.id`,
    [voucherId, home]
  );
  return list.map((d) => ({
    id: Number(d.id), locationId: Number(d.location_id), approvalStatus: d.approval_status, status: d.status,
    rows: shipmentLines(d.lines),
  }));
}

/** An unlinked live dispatch already carries this Tally number (typed by hand before To load). */
async function typedByHand(voucher) {
  const digits = String(voucher.voucher_number).replace(/\D/g, '');
  if (!digits) return false;
  const found = await sql(
    `SELECT invoice_number FROM stock_outbound_shipments
      WHERE tally_voucher_id IS NULL AND approval_status NOT IN ('draft', 'rejected') AND status <> 'cancelled'
        AND regexp_replace(COALESCE(invoice_number, ''), '\\D', '', 'g') ~ ('^0*' || $1 || '$')
        AND dispatch_date::date BETWEEN $2::date - 7 AND $2::date + 45`,
    [digits.replace(/^0+(?=\d)/, ''), voucher.voucher_date]
  );
  return found.some((d) => normaliseBillNo(d.invoice_number) === normaliseBillNo(voucher.voucher_number));
}

async function insertLines(shipmentId, rows) {
  if (!rows.length) return;
  const cols = 8;
  await sql(
    `INSERT INTO stock_outbound_shipment_items (outbound_shipment_id, item_id, loaded_whole_qty, loaded_broken_qty, sell_unit, rate_per_unit, qty_sqft, notes)
     VALUES ${rows.map((_, i) => `(${Array.from({ length: cols }, (__, j) => `$${i * cols + j + 1}`).join(',')})`).join(',')}`,
    rows.flatMap((r) => [
      shipmentId, r.itemId,
      r.itemCategory === 'bag' ? r.qtyBags : r.itemCategory === 'stone' ? 0 : r.loadedWholeQty,
      r.itemCategory === 'tile' ? r.loadedBrokenQty : 0,
      r.sellUnit, r.ratePerUnit, r.itemCategory === 'stone' ? r.qtySqft : 0, null,
    ])
  );
}

/**
 * Bring one Tally sale's To load items in line with Tally and its dispatches
 * (draftPlan). Call it after the sale or its dispatches change. Returns the plan.
 */
export async function syncTallyDraft(voucherId, settings) {
  const ctx = settings === undefined ? await loadSettings() : settings;
  const [voucher] = await sql(
    `SELECT v.id, v.kind, v.state, v.is_cancelled, v.deleted_in_tally_at, v.lines_loaded, v.voucher_number,
            v.voucher_date::text AS voucher_date, v.vehicle, v.data->>'driverName' AS driver_name,
            pk.target_id AS customer_id, sk.target_id AS salesperson_user_id
       FROM tally_vouchers v
       LEFT JOIN tally_links pk ON pk.kind = 'party' AND pk.tally_name = v.party_ledger
       LEFT JOIN tally_links sk ON sk.kind = 'salesman' AND sk.tally_name = v.salesman_raw
      WHERE v.id = $1 FOR UPDATE OF v`,
    [voucherId]
  );
  if (!voucher || voucher.kind !== 'sale') return [];
  const dispatches = await voucherDispatches(voucher.id);
  const eligible = Boolean(ctx) && ['ok', 'accepted'].includes(voucher.state) && !voucher.is_cancelled
    && !voucher.deleted_in_tally_at && voucher.lines_loaded && voucher.voucher_date >= ctx.loadFrom;
  const byLocation = eligible ? tallyLoadLines(await voucherLines(voucher.id), ctx.loading) : new Map();
  const handTyped = byLocation.size > 0 && !dispatches.length && await typedByHand(voucher);
  const plan = draftPlan({ eligible, byLocation, dispatches, typedByHand: handTyped });

  for (const step of plan) {
    if (step.action === 'remove') {
      await sql("DELETE FROM stock_outbound_shipments WHERE id = $1 AND approval_status = 'draft' AND status = 'draft'", [step.draftId]);
    } else if (step.action === 'rebuild') {
      await sql('DELETE FROM stock_outbound_shipment_items WHERE outbound_shipment_id = $1', [step.draftId]);
      await insertLines(step.draftId, step.rows);
      await sql('UPDATE stock_outbound_shipments SET updated_at = NOW() WHERE id = $1', [step.draftId]);
    } else {
      const truck = NO_TRUCK.test(String(voucher.vehicle || '').trim()) ? null : voucher.vehicle.trim().toUpperCase();
      const [draft] = await sql(
        `INSERT INTO stock_outbound_shipments (shipment_number, customer_id, salesperson_user_id, truck_license_plate_snapshot,
           truck_number_snapshot, driver_name_snapshot, invoice_number, approval_status, status, dispatch_date, created_by,
           source_location_id, tally_voucher_id)
         VALUES ($1, $2, $3, $4, $4, $5, $6, 'draft', 'draft', $7::date, 'tally-sync', $8, $9)
         ON CONFLICT (tenant_id, tally_voucher_id, source_location_id) WHERE approval_status = 'draft' AND status = 'draft' DO NOTHING
         RETURNING id`,
        [generateReference('DSP'), voucher.customer_id, voucher.salesperson_user_id, truck, voucher.driver_name || null,
          voucher.voucher_number, voucher.voucher_date, step.locationId, voucher.id]
      );
      if (draft) await insertLines(draft.id, step.rows);
    }
  }
  return plan;
}

const isLive = (d) => !['draft', 'rejected'].includes(d.approvalStatus) && d.status !== 'cancelled';

/** What Tally billed at a godown, and what is left once the other live dispatches are counted. */
async function billedAt(voucherId, locationId, exceptId, { lock = true } = {}) {
  const loc = Number(locationId);
  const ctx = await loadSettings();
  // A godown that doesn't load in the app still has its own lines (dispatches typed there by hand).
  const group = tallyLoadLines(await voucherLines(voucherId), new Set([...(ctx?.loading ?? []), loc])).get(loc) ?? { rows: [], waiting: [] };
  const others = (await voucherDispatches(voucherId, { lock })).filter((d) => d.id !== Number(exceptId) && d.locationId === loc && isLive(d));
  return { ...group, left: tallyLeft(group.rows, others.flatMap((d) => d.rows)) };
}

/** What is left to load of a sale at a godown, not counting one dispatch (the one being sent). */
export async function tallyLeftAt(voucherId, locationId, exceptId = null) {
  return (await billedAt(voucherId, locationId, exceptId)).left;
}

/**
 * A dispatch's Tally invoice, for the Load sheet, the preview and approvals:
 * what it billed here, what is left besides this dispatch, and whether the
 * dispatch fits it. null for a dispatch with no Tally invoice.
 */
export async function tallyView(shipment, lines) {
  if (!shipment?.tally_voucher_id) return null;
  const [v] = await sql(
    `SELECT v.voucher_number, v.voucher_date::text AS date, v.party_name, v.party_area, v.data->'phones'->'valid'->>0 AS phone,
            v.goods_hash, v.deleted_in_tally_at, v.is_cancelled, pk.target_id AS customer_id
       FROM tally_vouchers v LEFT JOIN tally_links pk ON pk.kind = 'party' AND pk.tally_name = v.party_ledger
      WHERE v.id = $1`,
    [shipment.tally_voucher_id]
  );
  if (!v) return null;
  const location = shipment.source_location_id || (await defaultGodown()).id;
  const [{ rows, waiting, left }, elsewhere] = await Promise.all([
    billedAt(shipment.tally_voucher_id, location, shipment.id, { lock: false }),
    // The same invoice's goods at other godowns: they leave those godowns through Tally, never this truck.
    sql(`SELECT l.tally_item AS item, SUM(l.qty)::float AS qty, l.unit, gl.name AS godown
           FROM tally_voucher_lines l
           JOIN tally_links gk ON gk.kind = 'godown' AND gk.tally_name = l.godown AND gk.meta->>'role' = 'stock'
           JOIN stock_locations gl ON gl.id = gk.target_id
          WHERE l.voucher_id = $1 AND l.direction = '' AND gk.target_id <> $2
          GROUP BY 1, 3, 4 ORDER BY 4, 1`, [shipment.tally_voucher_id, location]),
  ]);
  const mine = shipmentLines(lines);
  return {
    voucherId: Number(shipment.tally_voucher_id),
    number: v.voucher_number, date: v.date, partyName: v.party_name, partyArea: v.party_area, phone: v.phone,
    customerLinked: v.customer_id != null,
    billed: rows, waiting, left, elsewhere,
    fits: fitsTally(left, mine),
    // What stays behind after this truck: left less this dispatch.
    after: tallyLeft(left, mine),
    changed: Boolean(shipment.tally_goods_hash && shipment.tally_goods_hash !== v.goods_hash),
    deleted: Boolean(v.deleted_in_tally_at || v.is_cancelled),
  };
}

/** Every sale dated from `from` that could load: made into To load items now (switch-on, product links). */
export async function syncTallyDraftsSince(from, { items = null } = {}) {
  const ctx = await loadSettings();
  if (!ctx) return { synced: 0 };
  const ids = await sql(
    `SELECT v.id FROM tally_vouchers v
      WHERE v.kind = 'sale' AND v.voucher_date >= GREATEST($1::date, $2::date) AND v.lines_loaded
        ${items ? 'AND EXISTS (SELECT 1 FROM tally_voucher_lines l WHERE l.voucher_id = v.id AND l.tally_item = ANY($3::text[]))' : ''}
      ORDER BY v.voucher_date, v.id`,
    items ? [from, ctx.loadFrom, items] : [from, ctx.loadFrom]
  );
  let made = 0;
  for (const { id } of ids) made += (await syncTallyDraft(id, ctx)).filter((s) => s.action === 'create').length;
  return { synced: ids.length, made };
}

/** The open To load item at a godown carrying this Tally number, if any (a dispatch typed by hand for it). */
export async function toLoadWithNumber(number, locationId) {
  const digits = String(number || '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (!digits) return null;
  const rows = await sql(
    `SELECT id, invoice_number FROM stock_outbound_shipments
      WHERE approval_status = 'draft' AND status = 'draft' AND source_location_id = $2
        AND regexp_replace(COALESCE(invoice_number, ''), '\\D', '', 'g') ~ ('^0*' || $1 || '$')`,
    [digits, locationId]
  );
  return rows.find((r) => normaliseBillNo(r.invoice_number) === normaliseBillNo(number)) || null;
}
