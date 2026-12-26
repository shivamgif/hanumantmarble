import { NextResponse } from 'next/server';
import { getStockContext, hasAnyStockRole, normalizeStockRole } from '@/lib/stock-workflow';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import { ownershipFilter } from '@/lib/stock-analytics-sql.mjs';
import { sql } from '@/lib/db';
import { asInvoiceDocument, displayParty, einvoiceGap, ewbGap, seriesBranch, tidySalesman } from '@/lib/tally-display.mjs';
import { BILLED_SINCE_SQL, INVOICE_DAY_SQL, INVOICE_FROM, loadSalesInvoices, salesInvoiceWhere } from '@/lib/sales-invoices';
import { TALLY_INVOICE_ROLES } from '@/lib/tally-invoice-roles.mjs';
import { goodsSummary, serializeBusiness } from '@/lib/gst-invoice.mjs';

// Tally sales and credit notes, shown among the app's invoices. The branch and
// salesperson of a Tally invoice come from the links people confirmed
// (tally_links: series → branch, salesman tag → user).
// Never shows payment status: payments live only in Tally.
export { TALLY_INVOICE_ROLES };
const json = (body, status = 200) => NextResponse.json(body, { status });

/** { appUser, ownerUserId } — ownerUserId set for a salesperson, who sees only their own — or { error }. */
export async function tallyGuard(request) {
  const { appUser } = await getStockContext(request);
  if (!hasAnyStockRole(appUser, TALLY_INVOICE_ROLES)) return { error: json({ error: 'Forbidden' }, 403) };
  return { appUser, ownerUserId: normalizeStockRole(appUser.role) === 'salesperson' ? Number(appUser.id) : null };
}

/**
 * SQL: Tally voucher `v` is this salesperson's — its salesman tag is linked to
 * them, or one of its dispatches is theirs. `param` is the user id's placeholder.
 */
export async function tallyOwnerSql(param) {
  const caps = await getStockSchemaCapabilities();
  return `(EXISTS (SELECT 1 FROM tally_links k WHERE k.kind = 'salesman' AND k.tally_name = v.salesman_raw AND k.target_id = ${param})
    OR EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.tally_voucher_id = v.id AND ${ownershipFilter(caps, 'o', param)}))`;
}

export const voucherTypes = () => sql('SELECT name, COALESCE(kind, proposed_kind) AS kind, number_prefix FROM tally_voucher_types');

/**
 * The number a Tally invoice goes to: Tally's WhatsApp field, else the linked
 * dispatch's customer when they are Tally's party, else the first mobile in
 * the address. `row`: tally_whatsapp, link_phone, tally_phone.
 */
export const tallyPhone = (row, party) => row.tally_whatsapp || (party.customerId ? row.link_phone : null) || row.tally_phone || '';

/** List rows for these Tally vouchers, in the app invoice's field names where they mean the same. */
async function loadTallyRows(ids) {
  if (!ids.length) return [];
  const [rows, types] = await Promise.all([
    sql(
      `SELECT v.id, v.kind, v.voucher_type, v.voucher_number, v.voucher_date::text AS date, v.party_ledger, v.salesman_raw,
              v.taxable, v.grand_total, v.state, v.lines_loaded, v.deleted_in_tally_at IS NOT NULL AS deleted,
              NULLIF(v.data->>'whatsapp', '') AS tally_whatsapp, v.data->'phones'->'valid'->>0 AS tally_phone,
              bl.name AS branch, su.name AS seller, pc.id AS party_customer_id, pc.name AS party_customer, pc.phone AS party_phone, d.*, ln.lines, ln.loads_here, ln.godowns
         FROM tally_vouchers v
         LEFT JOIN tally_links pk ON pk.kind = 'party' AND pk.tally_name = v.party_ledger
         LEFT JOIN stock_customers pc ON pc.id = pk.target_id
         LEFT JOIN tally_links bk ON bk.kind = 'series' AND bk.tally_name = v.voucher_type
         LEFT JOIN stock_locations bl ON bl.id = bk.target_id
         LEFT JOIN tally_links sk ON sk.kind = 'salesman' AND sk.tally_name = v.salesman_raw
         LEFT JOIN stock_app_users su ON su.id = sk.target_id
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS dispatches,
                  (ARRAY_AGG(o.customer_id ORDER BY o.id))[1] AS link_customer_id,
                  (ARRAY_AGG(c.name ORDER BY o.id))[1] AS link_customer,
                  (ARRAY_AGG(c.phone ORDER BY o.id) FILTER (WHERE c.phone ~ '\\d'))[1] AS link_phone,
                  MAX(si.id) AS app_invoice_id, MAX(si.invoice_number) AS app_ref
             FROM stock_outbound_shipments o
             LEFT JOIN stock_customers c ON c.id = o.customer_id
             LEFT JOIN stock_sales_invoices si ON si.id = o.sales_invoice_id
            WHERE o.tally_voucher_id = v.id AND o.approval_status <> 'draft'
         ) d ON TRUE
         LEFT JOIN LATERAL (
           SELECT JSON_AGG(JSON_BUILD_OBJECT('item', l.tally_item, 'qty', l.qty, 'unit', l.unit)) AS lines,
                  -- Goods at a godown where trucks load in the app; NULL when none loads in the app yet.
                  CASE WHEN EXISTS (SELECT 1 FROM stock_locations WHERE loads_in_app) THEN COALESCE(BOOL_OR(gl.loads_in_app), FALSE) END AS loads_here,
                  ARRAY_AGG(DISTINCT gl.name) FILTER (WHERE gk.meta->>'role' = 'stock') AS godowns
             FROM tally_voucher_lines l
             LEFT JOIN tally_links gk ON gk.kind = 'godown' AND gk.tally_name = l.godown
             LEFT JOIN stock_locations gl ON gl.id = gk.target_id
            WHERE l.voucher_id = v.id
         ) ln ON TRUE
        WHERE v.id = ANY($1::bigint[])`,
      [ids]
    ),
    voucherTypes(),
  ]);
  return rows.map((r) => {
    const linked = r.party_customer_id ? { id: r.party_customer_id, name: r.party_customer } : null;
    const party = displayParty(r.party_ledger, r.link_customer, r.link_customer_id, linked);
    // Counted in Tally's own units, as the invoice page prints its lines (lib/tally-display.mjs).
    const goods = goodsSummary((r.lines || []).map((l) => ({ itemCategory: 'bag', itemLabel: l.item, qtyBags: Number(l.qty) || 0, unitLabel: l.unit || '' })));
    return {
      ...goods,
      phone: tallyPhone({ ...r, link_phone: Number(party.customerId) === Number(r.link_customer_id) ? r.link_phone : r.party_phone }, party),
      source: 'tally',
      id: Number(r.id),
      kind: r.kind,
      invoice_number: r.voucher_number,
      invoice_date_text: r.date,
      bill_to_name: party.name,
      locality: party.locality,
      customer_id: party.customerId,
      deliveredTo: party.differs ? r.link_customer : null,
      // Billed only at godowns that don't load in the app: no app dispatch is expected.
      otherGodowns: r.loads_here === false && r.godowns?.length ? r.godowns : null,
      location_name: r.branch || seriesBranch(r.voucher_type, types),
      salesperson_name: r.seller || tidySalesman(r.salesman_raw).name,
      taxable_total: r.taxable,
      grand_total: r.grand_total,
      dispatches: r.dispatches,
      app_invoice_id: r.app_invoice_id,
      app_ref: r.app_ref,
      held: r.state === 'held',
      lines_loaded: r.lines_loaded,
      deleted: r.deleted,
    };
  });
}

const escapeLike = (s) => s.replace(/[%_\\]/g, (c) => `\\${c}`);

/**
 * The Invoices page's one list: the app's invoices and Tally's, newest first.
 * An app invoice whose dispatch is linked to a Tally invoice is that sale
 * already, so it shows once, as the Tally invoice (its App ref), except in the
 * app-only queues (Estimates, Needs IRN) where it is still work to do.
 * The salesperson and branch filters reach Tally rows through confirmed links:
 * a Tally invoice whose tag or series nobody has linked drops out while they are set.
 */
export async function listInvoices({ tab = 'all', reviewerId = null, unbilled = false, search = '', from = null, to = null, sellerId = null, locationId = null, customerId = null, ownerUserId = null, withTally = false, limit = 25, offset = 0 }) {
  const values = [];
  const p = (value) => { values.push(value); return `$${values.length}`; };
  const parts = [];
  const appStatus = { all: null, dispatched: 'dispatched', pending: 'pending', needs_irn: 'needs_irn' };
  if (tab in appStatus) {
    const filters = salesInvoiceWhere({ status: appStatus[tab], ownerUserId, search, from, to, sellerId, locationId, customerId }, values);
    // Match waitingWork before pagination so the badge and CSV cover the same records.
    if (reviewerId != null && tab === 'pending') {
      const reviewer = p(reviewerId);
      filters.push(`si.created_by_user_id IS DISTINCT FROM ${reviewer} AND si.salesperson_user_id IS DISTINCT FROM ${reviewer}`);
    }
    // Estimates whose customer has no Tally bill since: who to call.
    if (unbilled && tab === 'pending') filters.push(`NOT EXISTS (${BILLED_SINCE_SQL})`);
    if (withTally && ['all', 'dispatched'].includes(tab)) {
      filters.push(`NOT EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.sales_invoice_id = si.id
        AND o.tally_voucher_id IS NOT NULL AND o.approval_status <> 'rejected')`);
    }
    parts.push(`SELECT 'app' AS source, si.id, ${INVOICE_DAY_SQL} AS day, si.created_at AS at ${INVOICE_FROM}
      ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}`);
  }
  const kind = { all: 'sale', dispatched: 'sale', creditNotes: 'credit_note' }[tab];
  if (withTally && kind) {
    const filters = [`v.kind = ${p(kind)}`];
    if (ownerUserId) filters.push(await tallyOwnerSql(p(ownerUserId)));
    if (sellerId) filters.push(`EXISTS (SELECT 1 FROM tally_links k WHERE k.kind = 'salesman' AND k.tally_name = v.salesman_raw AND k.target_id = ${p(sellerId)})`);
    if (locationId) filters.push(`EXISTS (SELECT 1 FROM tally_links k WHERE k.kind = 'series' AND k.tally_name = v.voucher_type AND k.target_id = ${p(locationId)})`);
    if (tab === 'dispatched') filters.push("EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.tally_voucher_id = v.id AND o.approval_status <> 'draft')");
    if (search) {
      const like = p(`%${escapeLike(search)}%`);
      filters.push(`(v.voucher_number ILIKE ${like} OR regexp_replace(v.party_ledger, '\\s+', ' ', 'g') ILIKE ${like})`);
    }
    if (from) filters.push(`v.voucher_date >= ${p(from)}::date`);
    if (to) filters.push(`v.voucher_date <= ${p(to)}::date`);
    // A Tally sale is a customer's through the dispatch linked to it, or its party's confirmed link.
    if (customerId) {
      const c = p(customerId);
      filters.push(`(EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.tally_voucher_id = v.id AND o.customer_id = ${c} AND o.approval_status <> 'draft')
        OR EXISTS (SELECT 1 FROM tally_links pk WHERE pk.kind = 'party' AND pk.tally_name = v.party_ledger AND pk.target_id = ${c}))`);
    }
    parts.push(`SELECT 'tally' AS source, v.id, v.voucher_date AS day, v.received_at AS at FROM tally_vouchers v WHERE ${filters.join(' AND ')}`);
  }
  if (!parts.length) return { invoices: [], total: 0 };

  const keys = await sql(
    `SELECT source, id, COUNT(*) OVER () AS total FROM (${parts.join(' UNION ALL ')}) x
      ORDER BY day DESC NULLS LAST, at DESC, id DESC LIMIT ${p(limit)} OFFSET ${p(offset)}`,
    values
  );
  const idsOf = (source) => keys.filter((k) => k.source === source).map((k) => Number(k.id));
  const [app, tally] = await Promise.all([loadSalesInvoices(idsOf('app')), loadTallyRows(idsOf('tally'))]);
  const byKey = new Map([
    ...app.map((row) => [`app-${row.id}`, { source: 'app', ...row, ...goodsSummary(row.items), phone: row.bill_to_phone || '' }]),
    ...tally.map((row) => [`tally-${row.id}`, row]),
  ]);
  return {
    invoices: keys.map((k) => byKey.get(`${k.source}-${Number(k.id)}`)).filter(Boolean),
    total: Number(keys[0]?.total ?? 0),
  };
}

/**
 * One Tally invoice or credit note as the app prints invoices (InvoiceDocument),
 * with the app dispatches linked to it and the app invoice it was raised as, if
 * any; null when missing or, for `ownerUserId` (a salesperson), not theirs.
 */
export async function loadTallyInvoice(id, ownerUserId = null) {
  // The branch and salesperson people linked to its series and salesman tag.
  const [voucher] = await sql(
    `SELECT v.id, v.kind, v.voucher_type, v.voucher_number, v.voucher_date::text AS date, v.party_ledger, v.party_gstin,
            v.place_of_supply, v.vehicle, v.salesman_raw, v.reference, v.grand_total, v.state, v.lines_loaded,
            v.deleted_in_tally_at, v.data, s.business_id,
            bl.name AS branch_name, bl.address AS branch_address, bl.location_type AS branch_type, su.name AS seller_name, su.phone AS seller_phone,
            pc.id AS party_customer_id, pc.name AS party_customer, pc.phone AS party_phone
       FROM tally_vouchers v
       LEFT JOIN tally_links pk ON pk.kind = 'party' AND pk.tally_name = v.party_ledger
       LEFT JOIN stock_customers pc ON pc.id = pk.target_id
       JOIN tally_companies c ON c.id = v.company_id
       JOIN tally_sync_sources s ON s.id = c.source_id
       LEFT JOIN tally_links bk ON bk.kind = 'series' AND bk.tally_name = v.voucher_type
       LEFT JOIN stock_locations bl ON bl.id = bk.target_id
       LEFT JOIN tally_links sk ON sk.kind = 'salesman' AND sk.tally_name = v.salesman_raw
       LEFT JOIN stock_app_users su ON su.id = sk.target_id
      WHERE v.id = $1 AND v.kind IN ('sale', 'credit_note')
        ${ownerUserId ? `AND ${await tallyOwnerSql('$2')}` : ''}`,
    ownerUserId ? [id, ownerUserId] : [id]
  );
  if (!voucher) return null;

  const [lines, dispatches, [business]] = await Promise.all([
    sql(
      // A linked godown prints as the app names it.
      `SELECT l.line_no, l.batch_no, l.tally_item, l.qty, l.unit, l.rate, l.amount, l.hsn, l.gst_rate, l.godown,
              CASE gk.meta->>'role' WHEN 'broken' THEN 'Breakage' WHEN 'display' THEN gl.name || ' display' ELSE gl.name END AS godown_name
         FROM tally_voucher_lines l
         LEFT JOIN tally_links gk ON gk.kind = 'godown' AND gk.tally_name = l.godown
         LEFT JOIN stock_locations gl ON gl.id = gk.target_id
        WHERE l.voucher_id = $1 ORDER BY l.line_no, l.batch_no`,
      [id]
    ),
    sql(
      `SELECT o.id, o.shipment_number, o.dispatch_date::date::text AS date, o.status, o.approval_status,
              o.customer_id, c.name AS customer, c.phone AS customer_phone, si.id AS app_invoice_id, si.invoice_number AS app_ref
         FROM stock_outbound_shipments o
         LEFT JOIN stock_customers c ON c.id = o.customer_id
         LEFT JOIN stock_sales_invoices si ON si.id = o.sales_invoice_id
        WHERE o.tally_voucher_id = $1 AND o.approval_status <> 'draft' ORDER BY o.dispatch_date, o.id`,
      [id]
    ),
    sql('SELECT * FROM stock_businesses WHERE id = $1', [voucher.business_id]),
  ]);

  const seller = {
    business: business ? serializeBusiness(business) : null,
    location: voucher.branch_name ? { name: voucher.branch_name, address: voucher.branch_address } : {},
  };
  const first = dispatches[0];
  const app = dispatches.find((d) => d.app_invoice_id);
  const invoice = asInvoiceDocument({
    voucher,
    lines,
    dispatches,
    customer: first?.customer,
    customerId: first?.customer_id,
    linked: voucher.party_customer_id ? { id: voucher.party_customer_id, name: voucher.party_customer } : null,
    homeState: seller.business?.stateCode || '',
  });
  if (voucher.seller_name) Object.assign(invoice, { salesperson_name: voucher.seller_name, salesperson_phone: voucher.seller_phone || invoice.salesperson_phone });
  if (voucher.branch_type) invoice.location_type = voucher.branch_type;
  invoice.bill_to_phone = tallyPhone({
    tally_whatsapp: voucher.data?.whatsapp,
    link_phone: voucher.party_customer_id && Number(invoice.customer_id) === Number(voucher.party_customer_id)
      ? voucher.party_phone
      : dispatches.find((d) => /\d/.test(d.customer_phone || ''))?.customer_phone,
    tally_phone: voucher.data?.phones?.valid?.[0],
  }, { customerId: invoice.customer_id });
  return {
    invoice,
    seller,
    linesLoaded: voucher.lines_loaded,
    held: voucher.state === 'held',
    einvoiceGap: einvoiceGap(voucher, seller.business?.einvoiceEnabled),
    ewbGap: ewbGap(voucher, seller.business?.ewbThreshold ?? 50000),
    kind: voucher.kind,
    appInvoice: app ? { id: Number(app.app_invoice_id), number: app.app_ref } : null,
    dispatches: dispatches.map((d) => ({
      id: d.id, shipment_number: d.shipment_number, date: d.date, status: d.status, approval_status: d.approval_status,
      customer: d.customer,
    })),
  };
}

/** Why a customer may not see this Tally invoice at all (a new send or an older link); null when they may. */
export function tallySendProblem(loaded) {
  if (loaded.kind !== 'sale') return 'Only a sale can be sent, not a credit note.';
  if (loaded.invoice.status === 'cancelled') return 'This invoice was deleted in Tally.';
  if (loaded.held) return 'This invoice is held for a decision (see the Tally page) and cannot be sent yet.';
  if (!loaded.linesLoaded) return 'Its items have not come from Tally yet. Try again after the next sync.';
  return null;
}

const EINVOICE_GAPS = {
  missing: 'This GST customer\'s invoice has no IRN in Tally yet. Generate the e-invoice in Tally; it can be sent here after the next sync.',
  unread: 'This GST customer\'s invoice is from before the app kept e-invoice details (IRN). Send it from Tally.',
};

/** Why it cannot be sent now; null when it can. An older link already out is not cut off for want of an IRN. */
export const tallyShareProblem = (loaded) => tallySendProblem(loaded) || EINVOICE_GAPS[loaded.einvoiceGap] || null;
