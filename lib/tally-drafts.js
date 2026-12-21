// Tally sales as "To load" dispatches: the database side of lib/tally-drafts.mjs.
// Runs inside the request's transaction (withTenant). Lock order: the Tally
// voucher, then its dispatches (lib/location-stock.js names the rest).
import { sql } from './db.js';
import { normaliseBillNo } from './gst-returns.mjs';
import { shipmentLines } from './delivery.mjs';
import { generateReference } from './stock-workflow.js';
import { defaultGodown } from './location-stock.js';
import { draftPlan, fitsTally, followsBill, issuePlan, tallyLeft, tallyLoadLines } from './tally-drafts.mjs';
import { FOLLOWS_BILL, followingGodowns, issuePart, receivePart } from './tally-issue.js';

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
    `SELECT o.id, COALESCE(o.source_location_id, $2) AS location_id, o.approval_status, o.status, o.created_by,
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
    id: Number(d.id), locationId: Number(d.location_id), approvalStatus: d.approval_status, status: d.status, createdBy: d.created_by,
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

export async function insertLines(shipmentId, rows) {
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
 * What one Tally sale means for the app now: its To load items at godowns that
 * load in the app (draftPlan) and its issue at godowns that follow Tally
 * (issuePlan). Breakage goes with the first of either on the invoice.
 */
/** A purchase's arrivals entered from Tally, in issuePlan's shape (it only checks they exist). */
async function voucherArrivals(voucherId) {
  return (await sql(
    `SELECT id, destination_location_id, status FROM stock_inbound_shipments WHERE tally_voucher_id = $1 AND created_by = 'tally-issue' ORDER BY id FOR UPDATE`,
    [voucherId]
  )).map((a) => ({ id: Number(a.id), locationId: Number(a.destination_location_id), status: a.status, createdBy: 'tally-issue', rows: [] }));
}

async function planSale(voucherId, settings) {
  const [ctx, following] = await Promise.all([settings === undefined ? loadSettings() : settings, followingGodowns()]);
  const [voucher] = await sql(
    `SELECT v.id, v.kind, v.state, v.is_cancelled, v.deleted_in_tally_at, v.lines_loaded, v.voucher_number, v.goods_hash,
            v.voucher_date::text AS voucher_date, v.received_at, v.vehicle, v.data->>'driverName' AS driver_name,
            v.party_ledger, pk.target_id AS customer_id, sk.target_id AS salesperson_user_id, uk.target_id AS supplier_id
       FROM tally_vouchers v
       LEFT JOIN tally_links pk ON pk.kind = 'party' AND pk.tally_name = v.party_ledger
       LEFT JOIN tally_links sk ON sk.kind = 'salesman' AND sk.tally_name = v.salesman_raw
       LEFT JOIN tally_links uk ON uk.kind = 'supplier' AND uk.tally_name = v.party_ledger
      WHERE v.id = $1 FOR UPDATE OF v`,
    [voucherId]
  );
  if (!voucher || !['sale', 'purchase'].includes(voucher.kind)) return null;
  // A purchase only enters godowns that follow Tally; where trucks load in the app, the app's arrival is the record.
  const buying = voucher.kind === 'purchase';
  const dispatches = buying ? await voucherArrivals(voucher.id) : await voucherDispatches(voucher.id);
  const counts = ['ok', 'accepted'].includes(voucher.state) && !voucher.is_cancelled && !voucher.deleted_in_tally_at && voucher.lines_loaded;
  // ponytail: bills the 12-09 header import stored as 'history' also load once their lines are in;
  // they skipped Tally's checks, but the loader enters what went on the truck and a second person approves.
  const live = !voucher.is_cancelled && !voucher.deleted_in_tally_at && voucher.lines_loaded;
  const loads = !buying && Boolean(ctx) && (counts || (voucher.state === 'history' && live)) && voucher.voucher_date >= ctx.loadFrom;
  const follows = new Set([...following].filter(([, g]) => followsBill(g, { voucherDate: voucher.voucher_date, receivedAt: voucher.received_at })).map(([id]) => id));
  const handled = new Set([...(loads ? ctx.loading : []), ...(counts ? follows : [])]);
  const all = handled.size ? tallyLoadLines(await voucherLines(voucher.id), handled) : new Map();
  const byLocation = new Map([...all].filter(([loc]) => loads && ctx.loading.has(loc)));
  const handTyped = byLocation.size > 0 && !dispatches.some((d) => d.createdBy !== 'tally-issue') && await typedByHand(voucher);
  return {
    voucher,
    plan: buying ? [] : draftPlan({ eligible: loads, byLocation, dispatches, typedByHand: handTyped }),
    issues: issuePlan({ eligible: counts, byLocation: all, following: follows, dispatches }),
  };
}

/**
 * Bring one Tally sale's To load items in line with Tally and its dispatches,
 * and issue it at godowns that follow Tally. Call it after the sale or its
 * dispatches change. Returns the To load plan, with .issued (per godown).
 */
export async function syncTallyDraft(voucherId, settings) {
  const planned = await planSale(voucherId, settings);
  if (!planned) return [];
  const { voucher, plan, issues } = planned;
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
  plan.issued = [];
  for (const step of issues) {
    if (step.action !== 'issue') continue;
    const result = voucher.kind === 'purchase' ? await receivePart(voucher, step) : await issuePart(voucher, step, insertLines);
    plan.issued.push({ locationId: step.locationId, result });
  }
  return plan;
}

/**
 * Sales (and purchases) waiting at godowns that follow Tally: not issued yet,
 * so short of app stock (nothing moved) or with a line that has no app product
 * (the only wait a purchase has). One read, for
 * the screen and the retries: what Tally billed at that godown and what the
 * app holds there. Try again plans each one exactly (syncTallyDraft).
 * ponytail: a sale whose part a truck elsewhere already carried stays listed; rare (1 in 713 on 12-11).
 */
export async function heldSales({ limit = 100 } = {}) {
  const rows = await sql(
    `WITH held AS (
       SELECT DISTINCT v.id, v.kind, v.voucher_number, v.voucher_date, loc.id AS location_id, loc.name AS location
         FROM tally_vouchers v
         JOIN tally_voucher_lines l ON l.voucher_id = v.id AND l.direction = ''
         JOIN tally_links gk ON gk.kind = 'godown' AND gk.tally_name = l.godown AND gk.meta->>'role' = 'stock'
         JOIN stock_locations loc ON loc.id = gk.target_id AND loc.tally_start_date IS NOT NULL AND ${FOLLOWS_BILL} AND NOT loc.loads_in_app AND loc.is_active
        WHERE v.state IN ('ok', 'accepted') AND NOT v.is_cancelled AND v.deleted_in_tally_at IS NULL AND v.lines_loaded
          AND ((v.kind = 'sale' AND NOT EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.tally_voucher_id = v.id AND o.source_location_id = loc.id
                            AND o.status <> 'cancelled' AND o.approval_status NOT IN ('draft', 'rejected')))
            OR (v.kind = 'purchase' AND NOT EXISTS (SELECT 1 FROM stock_inbound_shipments a WHERE a.tally_voucher_id = v.id
                            AND a.destination_location_id = loc.id AND a.created_by = 'tally-issue' AND a.status <> 'cancelled')))
        ORDER BY v.voucher_date, v.id LIMIT $1)
     SELECT h.*, l.tally_item, l.qty::float AS qty, l.unit, i.id AS item_id, i.name AS item_name, i.unit_of_measure, i.pieces_per_box,
            s.whole_qty, s.piece_remainder, s.sqft::float AS sqft
       FROM held h
       JOIN tally_voucher_lines l ON l.voucher_id = h.id AND l.direction = ''
       JOIN tally_links gk ON gk.kind = 'godown' AND gk.tally_name = l.godown AND gk.target_id = h.location_id
       LEFT JOIN tally_links ik ON ik.kind = 'item' AND ik.tally_name = l.tally_item
       LEFT JOIN stock_items i ON i.id = ik.target_id AND i.is_active
       LEFT JOIN stock_location_stock s ON s.item_id = i.id AND s.location_id = h.location_id
      ORDER BY h.voucher_date, h.id, l.line_no`,
    [limit]
  );
  const out = new Map();
  for (const r of rows) {
    const key = `${r.id}-${r.location_id}`;
    if (!out.has(key)) out.set(key, { voucherId: Number(r.id), kind: r.kind, number: r.voucher_number, date: r.voucher_date, locationId: Number(r.location_id), location: r.location, waiting: [], lines: [] });
    const sale = out.get(key);
    if (!r.item_id) { sale.waiting.push(r.tally_item); continue; }
    sale.lines.push({ itemId: Number(r.item_id), name: r.item_name, qty: r.qty, unit: r.unit, item: r, have: r });
  }
  // A linked purchase never runs short: it is only waiting for the next try ('enter').
  return [...out.values()].map((sale) => ({ ...sale, action: sale.waiting.length ? 'wait' : sale.kind === 'purchase' ? 'enter' : 'issue' }));
}

/** Try the held sales again (after a push: stock may have come in since). → how many issued. */
export async function retryHeld(limit = 20) {
  const ids = [...new Set((await heldSales({ limit })).filter((h) => h.action !== 'wait').map((h) => h.voucherId))];
  let issued = 0;
  for (const id of ids) issued += ((await syncTallyDraft(id)).issued ?? []).filter((i) => i.result === 'issued').length;
  return issued;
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

/** What a Tally purchase brings to a godown now (Breakage as broken there); [] once deleted or cancelled in Tally. */
export async function purchaseAt(voucherId, locationId) {
  const [v] = await sql('SELECT deleted_in_tally_at, is_cancelled FROM tally_vouchers WHERE id = $1', [voucherId]);
  if (!v || v.deleted_in_tally_at || v.is_cancelled) return { rows: [], waiting: [], deleted: true };
  const loc = Number(locationId);
  return { ...(tallyLoadLines(await voucherLines(voucherId), new Set([loc])).get(loc) ?? { rows: [], waiting: [] }), deleted: false };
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
            v.goods_hash, v.deleted_in_tally_at, v.is_cancelled, c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone
       FROM tally_vouchers v LEFT JOIN tally_links pk ON pk.kind = 'party' AND pk.tally_name = v.party_ledger
       LEFT JOIN stock_customers c ON c.id = pk.target_id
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
    customer: v.customer_id == null ? null : { id: v.customer_id, name: v.customer_name, phone: v.customer_phone },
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
