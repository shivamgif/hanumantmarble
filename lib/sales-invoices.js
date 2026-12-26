// Server-side reads shared by /api/stock/sales-invoices and the dispatch route
// that consumes a scanned invoice. Arithmetic lives in lib/gst-invoice.mjs.
import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import {
  canSell,
  findOrCreateCustomer,
  getStockContext,
  hasAnyStockRole,
  normalizeStockRole,
  normalizeText,
} from '@/lib/stock-workflow';
import { ownershipFilter, sellerFilter, shippedFilter } from '@/lib/stock-analytics-sql.mjs';
import { istToday } from '@/lib/attendance.mjs';
import { billingFields } from '@/lib/customer-fill.mjs';
import { belowMinimum } from '@/lib/price-list.mjs';
import { CARTAGE_SAC, computeInvoiceTotals, DEFAULT_GST_RATE, exclusiveRate, GST_STATES, ID_PROOF_ADVANCE, inclusiveRate, isValidGstin, maskAadhaar, normalizeIdProof, PURCHASE_GST_SQL, saleGstRate, serializeBusiness } from '@/lib/gst-invoice.mjs';

// Slabs GST has used for goods; anything else is a typo.
const GST_RATES = new Set([0, 0.25, 3, 5, 12, 18, 28, 40]);

const MAX_ITEMS = 200;
const MAX_TEXT = 1000;

// Addresses keep their line breaks; normalizeText would fold them into one line.
const multiline = (value) => String(value ?? '').trim().slice(0, MAX_TEXT) || null;

export function badRequest(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

/** The seller the sale is credited to: a salesperson always credits themselves. */
async function resolveSeller(appUser, body) {
  const schemaCaps = await getStockSchemaCapabilities();
  const sellerId = normalizeStockRole(appUser.role) === 'salesperson'
    ? Number(appUser.id)
    : Number(body.salespersonUserId || (canSell(appUser) ? appUser.id : 0));
  if (!sellerId) throw badRequest('Select a salesperson from the list.');

  const rows = await sql(
    `SELECT u.id, u.name,
       ARRAY_AGG(ud.division_id) FILTER (WHERE ud.division_id IS NOT NULL) AS division_ids
     FROM stock_app_users u
     LEFT JOIN stock_user_divisions ud ON ud.user_id = u.id
     WHERE u.id = $1 AND ${sellerFilter(schemaCaps, 'u')} AND u.status = 'active'
     GROUP BY u.id`,
    [sellerId]
  );
  if (!rows[0]) throw badRequest('Selected salesperson is invalid or inactive.');
  return { id: Number(rows[0].id), name: rows[0].name, divisionIds: (rows[0].division_ids || []).map(Number) };
}

/**
 * Client rows → the stored item snapshot, in the dispatch form's row shape so
 * the QR prefill is a straight copy. Category, label and HSN default come from
 * the database, not the client.
 */
async function resolveItems(rawItems, seller) {
  const rows = (Array.isArray(rawItems) ? rawItems : []).filter((row) => Number(row?.itemId) > 0);
  if (rows.length === 0) throw badRequest('Add at least one item.');
  if (rows.length > MAX_ITEMS) throw badRequest(`An estimate can have at most ${MAX_ITEMS} items.`);

  const stockRows = await sql(
    `SELECT i.id, i.sku, i.name, i.unit_of_measure, i.division_id, i.pieces_per_box,
       t.unit_label, t.uqc,
       (SELECT isi.hsn_code FROM stock_inbound_shipment_items isi
          WHERE isi.item_id = i.id AND isi.hsn_code IS NOT NULL
          ORDER BY isi.id DESC LIMIT 1) AS hsn_code,
       ${PURCHASE_GST_SQL} AS purchase_gst
     FROM stock_items i
     LEFT JOIN stock_types t ON t.id = i.type_id
     WHERE i.id = ANY($1::bigint[])`,
    [rows.map((row) => Number(row.itemId))]
  );
  const byId = new Map(stockRows.map((row) => [Number(row.id), row]));

  return rows.map((row) => {
    const stock = byId.get(Number(row.itemId));
    if (!stock) throw badRequest(`Item ${row.itemId} not found.`);
    // Dispatch validates the same rule; failing here stops an invoice that could never ship.
    if (!seller.divisionIds.includes(Number(stock.division_id))) {
      throw badRequest(`${stock.sku} is not in a division assigned to ${seller.name}.`);
    }

    const itemCategory = stock.unit_of_measure === 'sqft' ? 'stone' : stock.unit_of_measure === 'bag' ? 'bag' : 'tile';
    const qty = Number(itemCategory === 'stone' ? row.qtySqft : itemCategory === 'bag' ? row.qtyBags : row.loadedWholeQty);
    if (!(qty > 0)) throw badRequest(`Enter a quantity for ${stock.sku}.`);
    if (itemCategory !== 'stone' && !Number.isInteger(qty)) throw badRequest(`Quantity for ${stock.sku} must be a whole number.`);

    // From the item's purchase bill, never the form: the shop doesn't pick GST.
    const gstRate = saleGstRate(stock.purchase_gst);

    // The form takes the rate as quoted, GST included; the line keeps it without.
    if (!(Number(row.ratePerUnit) > 0)) throw badRequest(`Enter a rate for ${stock.sku}.`);
    const ratePerUnit = exclusiveRate(row.ratePerUnit, gstRate);

    const hsnCode = normalizeText(row.hsnCode) || normalizeText(stock.hsn_code);
    // 6 digits minimum: required on every tax invoice once turnover exceeds ₹5 crore.
    if (!/^\d{6,8}$/.test(hsnCode || '')) throw badRequest(`Enter a 6–8 digit HSN code for ${stock.sku}.`);

    const sellUnit = itemCategory === 'bag' ? 'bag' : itemCategory === 'stone' ? 'sqft'
      : (row.sellUnit === 'piece' && Number(stock.pieces_per_box) > 1 ? 'piece' : 'box');

    return {
      itemId: String(stock.id),
      itemLabel: `${stock.sku} - ${stock.name}`,
      itemCategory,
      sellUnit,
      loadedWholeQty: itemCategory === 'tile' ? qty : 0,
      qtyBags: itemCategory === 'bag' ? qty : 0,
      qtySqft: itemCategory === 'stone' ? qty : 0,
      ratePerUnit,
      gstRate,
      hsnCode,
      divisionId: Number(stock.division_id),
      // Saved into the invoice snapshot, so a later change to the type never
      // rewrites an issued invoice. Absent = "bag" / BAG, as before.
      ...(itemCategory === 'bag' && stock.unit_label ? { unitLabel: stock.unit_label } : {}),
      ...(itemCategory === 'bag' && stock.uqc ? { uqc: stock.uqc } : {}),
    };
  });
}

const MAX_CHARGES = 10;

/**
 * Optional charges billed with the goods (cartage, loading) → charge lines
 * appended to the items, so every total, the books and the returns include
 * them. See isCharge in lib/gst-invoice.mjs.
 */
function resolveCharges(rawCharges) {
  const rows = (Array.isArray(rawCharges) ? rawCharges : [])
    .filter((row) => normalizeText(row?.label) || Number(row?.amount) > 0);
  if (rows.length > MAX_CHARGES) throw badRequest(`An estimate can have at most ${MAX_CHARGES} charges.`);
  return rows.map((row) => {
    const label = normalizeText(row.label).slice(0, 100);
    if (!label) throw badRequest('Name each charge, e.g. Cartage.');
    if (!(Number(row.amount) > 0)) throw badRequest(`Enter an amount for ${label}.`);
    const gstRate = row.gstRate === '' || row.gstRate == null ? DEFAULT_GST_RATE : Number(row.gstRate);
    if (!GST_RATES.has(gstRate)) throw badRequest(`GST rate for ${label} must be one of ${[...GST_RATES].join(', ')}%.`);
    // Typed with GST in, like item rates.
    const amount = exclusiveRate(row.amount, gstRate);
    const sac = normalizeText(row.sacCode) || CARTAGE_SAC;
    if (!/^99\d{4}$/.test(sac)) throw badRequest(`SAC for ${label} is 6 digits starting with 99, e.g. ${CARTAGE_SAC}.`);
    return { itemCategory: 'charge', itemId: '', itemLabel: label, hsnCode: sac, ratePerUnit: amount, gstRate };
  });
}

export const ADVANCE_MODES = ['cash', 'upi', 'bank', 'cheque'];

/** Advance paid against the estimate: one running amount, never above the bill. */
function readAdvance(body, grandTotal) {
  const amount = Math.round((Number(body.advanceAmount) || 0) * 100) / 100;
  if (amount < 0) throw badRequest('Advance cannot be negative.');
  if (!amount) return { advance_amount: 0, advance_date: null, advance_mode: null, advance_id_proof: null };
  if (amount > grandTotal) throw badRequest(`Advance (₹${amount}) is more than the bill (₹${grandTotal}).`);
  const mode = String(body.advanceMode || '');
  if (!ADVANCE_MODES.includes(mode)) throw badRequest('Say how the advance was paid: cash, UPI, bank or cheque.');
  const date = String(body.advanceDate || '') || istToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > istToday()) throw badRequest('Advance date must be today or earlier.');
  // Optional, and only asked for a large advance.
  const idProof = amount > ID_PROOF_ADVANCE ? String(body.advanceIdProof || '').trim() : '';
  const advance_id_proof = idProof ? normalizeIdProof(idProof) : null;
  if (idProof && !advance_id_proof) throw badRequest('PAN is 10 characters (ABCDE1234F); Aadhaar is 12 digits.');
  return { advance_amount: amount, advance_date: date, advance_mode: mode, advance_id_proof };
}

/**
 * The estimate form's body → validated stock_sales_invoices columns, totals
 * included. Raising an estimate and an approver's correction of one both come
 * through here, so they can never disagree on what is valid.
 * `names` carries the branch and salesperson names for the edit's change log.
 */
export async function readEstimate(body, appUser) {
  const locationRows = await sql(
    `SELECT l.id, l.name, l.business_id, b.state_code, b.is_active AS business_active
     FROM stock_locations l
     LEFT JOIN stock_businesses b ON b.id = l.business_id
     WHERE l.id = $1 AND l.is_active`,
    [Number(body.locationId) || 0]
  );
  const location = locationRows[0];
  if (!location) throw badRequest('Select the branch this sale is made from.');
  if (!location.business_id || !location.business_active) {
    throw badRequest('That branch has no active business (GSTIN). Assign one in Branches.');
  }

  const billToName = normalizeText(body.customerName).slice(0, 200);
  if (!billToName) throw badRequest('Customer name is required.');
  const billToStateCode = normalizeText(body.billToStateCode);
  if (!GST_STATES[billToStateCode]) throw badRequest('Select the customer’s state (place of supply).');
  const billToGstin = normalizeText(body.billToGstin)?.toUpperCase() || null;
  if (billToGstin && !isValidGstin(billToGstin, billToStateCode)) {
    throw badRequest('Customer GSTIN must be 15 characters and start with their state code.');
  }

  // City and PIN go on every invoice: the e-invoice and e-way bill portals
  // reject an address without them, and an issued invoice cannot be edited.
  const billToCity = normalizeText(body.billToCity).slice(0, 50);
  if (billToCity.length < 3) throw badRequest('Enter the customer’s city.');
  const billToPincode = normalizeText(body.billToPincode);
  if (!/^[1-9]\d{5}$/.test(billToPincode)) throw badRequest('Enter the customer’s 6-digit PIN code.');
  const shipToPincode = normalizeText(body.shipToPincode) || null;
  if (shipToPincode && !/^[1-9]\d{5}$/.test(shipToPincode)) throw badRequest('Delivery PIN code must be 6 digits.');

  const seller = await resolveSeller(appUser, body);
  const items = [...await resolveItems(body.items, seller), ...resolveCharges(body.charges)];
  const totals = computeInvoiceTotals(items, location.state_code, billToStateCode);
  const advance = readAdvance(body, totals.grandTotal);
  const customer = await findOrCreateCustomer(billToName, body.customerPhoneNumber, { id: body.customerId });

  return {
    seller,
    totals,
    names: { location_name: location.name, salesperson_name: seller.name, advance_date_text: advance.advance_date },
    row: {
      location_id: location.id,
      business_id: location.business_id,
      customer_id: customer?.customer_id || null,
      bill_to_name: billToName,
      bill_to_phone: normalizeText(body.customerPhoneNumber) || null,
      bill_to_address: maskAadhaar(multiline(body.billToAddress)),
      bill_to_gstin: billToGstin,
      bill_to_state_code: billToStateCode,
      ship_to_address: maskAadhaar(multiline(body.shipToAddress)),
      salesperson_user_id: seller.id,
      items,
      taxable_total: totals.taxableTotal,
      cgst: totals.cgst,
      sgst: totals.sgst,
      igst: totals.igst,
      grand_total: totals.grandTotal,
      notes: multiline(body.notes),
      bill_to_city: billToCity,
      bill_to_pincode: billToPincode,
      ship_to_pincode: shipToPincode,
      // Internal: who sent the customer. Never printed on the customer's copy.
      referred_by_name: normalizeText(body.referredByName).slice(0, 100) || null,
      referred_by_phone: normalizeText(body.referredByPhone).slice(0, 20) || null,
      ...advance,
    },
  };
}

/** A row's column names and values for INSERT / UPDATE; items go in as JSON. */
export function estimateSql(row) {
  const keys = Object.keys(row);
  return { keys, values: keys.map((key) => (key === 'items' ? JSON.stringify(row[key]) : row[key])) };
}

/** Migration run, and a stock role. Returns { session, appUser } or { error }. */
export async function salesInvoiceGuard(request) {
  const { session, appUser } = await getStockContext(request);
  if (!(await getStockSchemaCapabilities()).hasSalesInvoices) {
    return { error: NextResponse.json({ error: 'Invoicing is not set up yet. Run the sales invoices migration.' }, { status: 503 }) };
  }
  if (!hasAnyStockRole(appUser, ['admin', 'manager', 'stock_maintainer', 'salesperson', 'read_only_admin'])) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  return { session, appUser };
}

/** Credit / debit notes are accounting: the invoice guard, minus salespeople. */
export async function notesGuard(request) {
  const gate = await salesInvoiceGuard(request);
  if (!gate.error && normalizeStockRole(gate.appUser.role) === 'salesperson') {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  return gate;
}

// Goods billed on invoice `si` and goods on its live dispatches, per item.
// Boxes and pieces of one tile are kept apart: they are billed apart.
const BILLED_SQL = `SELECT (x->>'itemId')::bigint AS item_id, COALESCE(x->>'sellUnit' = 'piece', FALSE) AS piece,
    SUM(CASE x->>'itemCategory' WHEN 'stone' THEN (x->>'qtySqft')::numeric WHEN 'bag' THEN (x->>'qtyBags')::numeric ELSE (x->>'loadedWholeQty')::numeric END) AS qty
  FROM jsonb_array_elements(si.items) x WHERE x->>'itemCategory' <> 'charge' GROUP BY 1, 2`;
const sentSql = (invoiceId, except = '0') => `SELECT soi.item_id, soi.sell_unit = 'piece' AS piece,
    SUM(CASE WHEN soi.qty_sqft > 0 THEN soi.qty_sqft ELSE soi.loaded_whole_qty END) AS qty
  FROM stock_outbound_shipments o JOIN stock_outbound_shipment_items soi ON soi.outbound_shipment_id = o.id
  WHERE o.sales_invoice_id = ${invoiceId} AND o.approval_status <> 'rejected' AND o.id <> ${except} GROUP BY 1, 2`;

/** Locks the invoice and returns what its other live dispatches carry (lib/delivery.mjs `sent`). */
export async function lockSent(query, invoiceId, exceptShipmentId = 0) {
  await query('SELECT id FROM stock_sales_invoices WHERE id = $1 FOR UPDATE', [invoiceId]);
  const rows = await query(sentSql('$1', '$2'), [invoiceId, exceptShipmentId]);
  return rows.map((row) => ({ itemId: Number(row.item_id), piece: row.piece, qty: Number(row.qty) }));
}

/**
 * Sold but still here, per item in its stock unit: approved invoices not yet
 * loaded, plus dispatches waiting for approval (stock leaves on approval).
 */
export async function promisedStock() {
  const rows = await sql(
    `SELECT p.item_id, SUM(p.qty / CASE WHEN p.piece AND i.pieces_per_box > 1 THEN i.pieces_per_box ELSE 1 END)::float AS qty
     FROM (
       SELECT billed.item_id, billed.piece, billed.qty - COALESCE(sent.qty, 0) AS qty
         FROM stock_sales_invoices si
         CROSS JOIN LATERAL (${BILLED_SQL}) billed
         LEFT JOIN LATERAL (${sentSql('si.id')}) sent ON sent.item_id = billed.item_id AND sent.piece = billed.piece
        WHERE si.status = 'approved' AND si.delivery_closed_at IS NULL
       UNION ALL
       SELECT soi.item_id, soi.sell_unit = 'piece', CASE WHEN soi.qty_sqft > 0 THEN soi.qty_sqft ELSE soi.loaded_whole_qty END
         FROM stock_outbound_shipments o JOIN stock_outbound_shipment_items soi ON soi.outbound_shipment_id = o.id
        WHERE o.approval_status NOT IN ('approved', 'rejected') AND o.status NOT IN ('draft', 'cancelled')
     ) p
     JOIN stock_items i ON i.id = p.item_id
     WHERE p.qty > 0
     GROUP BY p.item_id`
  );
  return new Map(rows.map((row) => [Number(row.item_id), Math.round(row.qty * 100) / 100]));
}

// "Dispatched" is derived, never stored: what live (non-rejected) dispatches
// carry against what was billed. Rejecting one frees its goods again.
const INVOICE_FROM = `
  FROM stock_sales_invoices si
  JOIN stock_locations l ON l.id = si.location_id
  LEFT JOIN stock_app_users sp ON sp.id = si.salesperson_user_id
  LEFT JOIN stock_app_users cb ON cb.id = si.created_by_user_id
  LEFT JOIN stock_app_users ab ON ab.id = si.approved_by_user_id
  LEFT JOIN LATERAL (
    SELECT MAX(sos.id) AS dispatch_id, COUNT(*)::int AS dispatch_count,
           STRING_AGG(sos.shipment_number, ', ' ORDER BY sos.id) AS dispatch_number,
           (ARRAY_AGG(sos.invoice_number ORDER BY sos.id DESC))[1] AS dispatch_invoice_number,
           (ARRAY_AGG(sos.approval_status ORDER BY sos.id DESC))[1] AS dispatch_approval_status,
           STRING_AGG(DISTINCT COALESCE(sos.truck_license_plate_snapshot, sos.truck_number_snapshot), ', ') AS dispatch_vehicle_number
    FROM stock_outbound_shipments sos
    WHERE sos.sales_invoice_id = si.id AND sos.approval_status <> 'rejected'
  ) d ON TRUE
  LEFT JOIN LATERAL (
    SELECT si.delivery_closed_at IS NOT NULL OR BOOL_AND(COALESCE(sent.qty, 0) >= billed.qty) AS fully_sent,
           JSON_AGG(JSON_BUILD_OBJECT('itemId', billed.item_id, 'piece', billed.piece, 'qty', COALESCE(sent.qty, 0))) AS sent
    FROM (${BILLED_SQL}) billed
    LEFT JOIN (${sentSql('si.id')}) sent ON sent.item_id = billed.item_id AND sent.piece = billed.piece
  ) f ON TRUE`;

/** The day an invoice is listed under: its own date once issued; before that, the day it was raised (IST). */
export const INVOICE_DAY_SQL = "COALESCE(si.invoice_date, (si.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date)";

/**
 * SQL: the first Tally sale to estimate `si`'s customer since the day it was
 * raised, whatever was bought (user, 2026-12-26). Theirs by the party's
 * confirmed link, a linked dispatch, or the phone. Number and date only: a
 * seller sees it even when a colleague billed it, so never the amount.
 * ponytail: reads every sale since each open estimate (~7 ms each on two months of bills); keep the phones in an indexed column if hundreds stay open.
 */
export const BILLED_SINCE_SQL = `
  SELECT v.voucher_number AS number, v.voucher_date::text AS date
    FROM tally_vouchers v
   WHERE v.kind = 'sale' AND NOT v.is_cancelled AND v.deleted_in_tally_at IS NULL AND v.voucher_date >= ${INVOICE_DAY_SQL}
     AND (EXISTS (SELECT 1 FROM tally_links pk WHERE pk.kind = 'party' AND pk.tally_name = v.party_ledger AND pk.target_id = si.customer_id)
       OR EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.tally_voucher_id = v.id AND o.customer_id = si.customer_id AND o.approval_status NOT IN ('draft', 'rejected'))
       OR v.data->'phones'->'valid' ? NULLIF(RIGHT(REGEXP_REPLACE(si.bill_to_phone, '\\D', '', 'g'), 10), '') OR v.data->>'whatsapp' = NULLIF(RIGHT(REGEXP_REPLACE(si.bill_to_phone, '\\D', '', 'g'), 10), ''))
   ORDER BY v.voucher_date, v.id LIMIT 1`;

// billed: what became of an estimate, null while its customer has no bill since.
// invoice_date_text: a DATE comes back as a JS Date at server midnight, which
// prints as the previous day in some zones. The text form is the IST date as stored.
// salesperson_phone: users.phone is NOT NULL, so some rows hold 'Not provided'.
const INVOICE_SELECT = `si.*, si.invoice_date::text AS invoice_date_text, ${INVOICE_DAY_SQL}::text AS day_text,
  CASE WHEN si.status = 'pending' THEN (SELECT ROW_TO_JSON(b) FROM (${BILLED_SINCE_SQL}) b) END AS billed,
  si.proforma_date::text AS proforma_date_text, si.advance_date::text AS advance_date_text, si.proforma_valid_until::text AS proforma_valid_until_text,
  l.name AS location_name, l.address AS location_address, l.location_type,
  sp.name AS salesperson_name, CASE WHEN sp.phone ~ '\\d' THEN sp.phone END AS salesperson_phone, cb.name AS created_by_name, ab.name AS approved_by_name,
  f.fully_sent, f.sent, d.dispatch_count, d.dispatch_id, d.dispatch_number, d.dispatch_invoice_number, d.dispatch_approval_status, d.dispatch_vehicle_number`;

/** WHERE conditions for the invoice list; pushes their values onto `values`. Used with INVOICE_FROM. */
export function salesInvoiceWhere({ status = null, ownerUserId = null, search = '', from = null, to = null, sellerId = null, locationId = null, customerId = null } = {}, values) {
  const p = (value) => { values.push(value); return `$${values.length}`; };
  const filters = [];
  if (status === 'dispatched') {
    filters.push("si.status = 'approved' AND f.fully_sent");
  } else if (status === 'to_dispatch') {
    filters.push("si.status = 'approved' AND NOT f.fully_sent");
  } else if (status === 'needs_irn') {
    filters.push("si.status = 'approved' AND si.einvoice_status = 'pending'");
  } else if (status) {
    filters.push(`si.status = ${p(status)}`);
  }
  if (ownerUserId) {
    const owner = p(ownerUserId);
    filters.push(`(si.salesperson_user_id = ${owner} OR si.created_by_user_id = ${owner})`);
  }
  for (const [value, condition] of [
    [from, `${INVOICE_DAY_SQL} >= ?::date`], [to, `${INVOICE_DAY_SQL} <= ?::date`],
    [sellerId, 'si.salesperson_user_id = ?'], [locationId, 'si.location_id = ?'], [customerId, 'si.customer_id = ?'],
  ]) {
    if (value) filters.push(condition.replace('?', p(value)));
  }
  if (search) {
    const like = p(`%${search}%`);
    filters.push(`(si.invoice_number ILIKE ${like} OR si.bill_to_name ILIKE ${like}
      OR d.dispatch_invoice_number ILIKE ${like}
      OR si.proforma_number ILIKE ${like} OR si.referred_by_name ILIKE ${like} OR si.id::text = ${p(search)})`);
  }
  return filters;
}

/** Newest first, one page. Each row carries total_count: the matches across all pages. */
export async function listSalesInvoices({ limit = 100, offset = 0, ...options } = {}) {
  const values = [];
  const filters = salesInvoiceWhere(options, values);
  values.push(limit, offset);
  return sql(
    `SELECT ${INVOICE_SELECT}, COUNT(*) OVER () AS total_count ${INVOICE_FROM}
     ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
     ORDER BY si.created_at DESC, si.id DESC
     LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values
  );
}

// Invoices saved before addresses were masked on the way in.
const maskAddresses = (row) => ({ ...row, bill_to_address: maskAadhaar(row.bill_to_address), ship_to_address: maskAadhaar(row.ship_to_address) });

/** Whole invoice rows for these ids (any order). */
export const loadSalesInvoices = async (ids) => (ids.length
  ? (await sql(`SELECT ${INVOICE_SELECT} ${INVOICE_FROM} WHERE si.id = ANY($1::bigint[])`, [ids])).map(maskAddresses) : []);

export { INVOICE_FROM };

/** What a customer's last estimate or invoice was billed with, for the next one; null when they have none. */
export async function lastBilling(customerId) {
  const [row] = await sql(
    `SELECT bill_to_address, bill_to_gstin, bill_to_state_code, bill_to_city, bill_to_pincode, ship_to_address, ship_to_pincode
     FROM stock_sales_invoices
     WHERE customer_id = $1 AND status IN ('pending', 'approved')
     ORDER BY id DESC LIMIT 1`,
    [customerId]
  );
  return row ? billingFields(maskAddresses(row)) : null;
}

/**
 * Every item a customer has bought, newest rate first: as they paid it, GST
 * included. `ownerUserId`: only that seller's sales.
 */
export async function customerItems(customerId, ownerUserId = null) {
  const caps = await getStockSchemaCapabilities();
  const rows = await sql(
    `SELECT * FROM (
       SELECT DISTINCT ON (soi.item_id) soi.item_id, i.sku, i.name, soi.sell_unit, soi.rate_per_unit,
              o.dispatch_date::date::text AS sold_on, ${PURCHASE_GST_SQL} AS purchase_gst
       FROM stock_outbound_shipments o
       JOIN stock_outbound_shipment_items soi ON soi.outbound_shipment_id = o.id
       JOIN stock_items i ON i.id = soi.item_id
       WHERE o.customer_id = $1 AND ${shippedFilter('o')} AND soi.rate_per_unit > 0
         ${ownerUserId ? `AND ${ownershipFilter(caps, 'o', '$2')}` : ''}
       ORDER BY soi.item_id, o.id DESC
     ) latest ORDER BY sold_on DESC, name`,
    ownerUserId ? [customerId, ownerUserId] : [customerId]
  );
  return rows.map((row) => ({
    itemId: Number(row.item_id), sku: row.sku, name: row.name, unit: row.sell_unit, soldOn: row.sold_on,
    rate: inclusiveRate(row.rate_per_unit, saleGstRate(row.purchase_gst)),
  }));
}

/** The lines priced under the price list's minimum, in words; '' when none. For approvers only: a seller is never shown the minimum. */
export async function lowRates(items, query = sql) {
  const low = belowMinimum(items, await query(
    'SELECT id, min_rate, pieces_per_box FROM stock_items WHERE id = ANY($1::bigint[]) AND min_rate > 0',
    [items.map((item) => Number(item.itemId)).filter(Boolean)]
  ));
  return low.map((row) => `${row.label} at ₹${row.rate} (minimum ₹${row.min})`).join('; ');
}

export const lowRateMessage = (id, customer, seller, low) => `Estimate #${id} for ${customer}, by ${seller}, is under the minimum rate: ${low}.`;

export async function loadSalesInvoice(id, query = sql) {
  const rows = await query(`SELECT ${INVOICE_SELECT} ${INVOICE_FROM} WHERE si.id = $1`, [id]);
  return rows[0] ? maskAddresses(rows[0]) : null;
}

/**
 * Salespeople see the invoices they raised or are credited with. Stock
 * maintainers see issued invoices only: the one whose QR they scan to dispatch,
 * or one they shipped. Everyone else sees all.
 */
export function canViewInvoice(appUser, invoice) {
  const role = normalizeStockRole(appUser?.role);
  if (role === 'stock_maintainer') return invoice.status === 'approved';
  if (role !== 'salesperson') return true;
  const me = Number(appUser.id);
  return Number(invoice.salesperson_user_id) === me || Number(invoice.created_by_user_id) === me;
}

/** Who the invoice is from: frozen at approval, the live business before it. */
export async function sellerFor(invoice) {
  if (invoice.seller_snapshot) return invoice.seller_snapshot;
  const rows = await sql('SELECT * FROM stock_businesses WHERE id = $1', [invoice.business_id]);
  return {
    business: rows[0] ? serializeBusiness(rows[0]) : null,
    location: { name: invoice.location_name, address: invoice.location_address },
  };
}
