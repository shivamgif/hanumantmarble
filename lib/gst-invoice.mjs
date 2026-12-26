// GST invoice arithmetic and numbering. Pure — no db/session imports — so the
// invoice form, the API and lib/gst-invoice.test.mjs all compute the same totals.
//
// Rates are EXCLUSIVE of GST, the same as stock_outbound_shipment_items.rate_per_unit,
// so an invoice's taxable total equals the dispatch's total_selling_price_excl.
import { istToday } from './attendance.mjs';

export const DEFAULT_GST_RATE = 18;

/**
 * Whether estimates are approved into the app's own tax invoices. Off while
 * billing is done in Tally (user, 2026-12-26): sellers save and share an
 * estimate, and the list shows which customers Tally has billed since. True
 * brings back approving, its queue, badge and notifications, everywhere.
 */
export const ESTIMATE_APPROVAL = false;

/** True for an action the server refuses while approving is off. */
export const isApprovalOff = (action) => !ESTIMATE_APPROVAL && ['approve', 'reject'].includes(action);

// The seeded business's GSTIN (scripts/migrate-sales-invoices.mjs). Approval
// refuses to number an invoice under it — a real GSTIN must be entered first.
export const PLACEHOLDER_GSTIN = '08AAAAA0000A1Z5';

export const GST_STATES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka',
  '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
  '97': 'Other Territory',
};

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Format check plus: the first two digits are the registration state. */
export function isValidGstin(gstin, stateCode) {
  const value = String(gstin || '').trim().toUpperCase();
  if (!GSTIN_PATTERN.test(value)) return false;
  return stateCode == null || value.slice(0, 2) === String(stateCode);
}

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The 15th character of a GSTIN is a checksum of the first 14 (GSTN's mod-36 rule). */
export function gstinChecksumOk(gstin) {
  const value = String(gstin || '').trim().toUpperCase();
  if (!GSTIN_PATTERN.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const product = GSTIN_CHARS.indexOf(value[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === value[14];
}

/** An advance above this may carry the customer's PAN or Aadhaar. */
export const ID_PROOF_ADVANCE = 50000;

/**
 * The PAN or Aadhaar to store, or null if it is neither. PAN as typed;
 * Aadhaar cut to XXXXXXXX + its last four (UIDAI: never kept in full),
 * so a stored, already-masked value reads back unchanged.
 */
export function normalizeIdProof(value) {
  const v = String(value || '').replace(/[\s-]/g, '').toUpperCase();
  if (/^[A-Z]{5}\d{4}[A-Z]$/.test(v)) return v;
  if (/^(\d{8}|X{8})\d{4}$/.test(v)) return `XXXXXXXX${v.slice(-4)}`;
  return null;
}

/** As printed: "PAN ABCDE1234F" / "Aadhaar XXXX XXXX 1234". */
export const printIdProof = (stored) => (!stored ? ''
  : stored.startsWith('X') ? `Aadhaar XXXX XXXX ${stored.slice(-4)}` : `PAN ${stored}`);

/**
 * An address with any Aadhaar number in it cut to its last four: "Aadhar No-
 * 234567890123" → "Aadhar No- XXXX XXXX 0123". Offices type it into the address,
 * spelt many ways, so any 12-digit number counts, except a mobile with its 91.
 * Addresses only: an e-way bill number in the notes is 12 digits too.
 */
export const maskAadhaar = (address) => address && String(address).replace(
  /(?<![\d+])\d{4}[ -]?\d{4}[ -]?(\d{4})(?!\d)/g,
  (number, last4, at, whole) => (/^91[6-9]\d{9}$/.test(number) && !/a+dh?a+r\D*$/i.test(whole.slice(0, at)) ? number : `XXXX XXXX ${last4}`)
);

/**
 * A charge billed with the goods (cartage, loading): a service line with a SAC
 * code and an amount. It is taxed and booked like a goods line, but is never
 * stock: dispatch, the e-way bill's goods list and stock reports skip it.
 * Stored as { itemCategory: 'charge', itemLabel, hsnCode: SAC, ratePerUnit: amount, gstRate }.
 */
export const isCharge = (row) => row?.itemCategory === 'charge';

/** Road transport of goods: the SAC a cartage line defaults to. */
export const CARTAGE_SAC = '996511';

/**
 * Billable quantity on one invoice line, in the same unit the rate is quoted in.
 * Mirrors netUnitsExpr (lib/stock-analytics-sql.mjs): stone bills square feet,
 * bags bill bags, tile bills whole boxes/pieces, a charge is one amount.
 */
export function lineQty(row) {
  if (row.itemCategory === 'charge') return 1;
  if (row.itemCategory === 'stone') return Number(row.qtySqft) || 0;
  if (row.itemCategory === 'bag') return Number(row.qtyBags) || 0;
  return Number(row.loadedWholeQty) || 0;
}

export function lineUnit(row) {
  if (row.itemCategory === 'charge') return '';
  if (row.itemCategory === 'stone') return 'sqft';
  // Counted goods print their type's own unit (roll, drum, pcs) when it has one.
  if (row.itemCategory === 'bag') return row.unitLabel || 'bag';
  return row.sellUnit || 'box';
}

// App lines are stored as "CODE-WITH-DASHES - Name" (the dispatch form's label).
// In a list the name says it: the code is dropped. A code has a dash inside, so
// a name such as "K - 12356" stays whole.
const listName = (label) => String(label || '').replace(/\s+/g, ' ').trim().replace(/^[A-Z0-9]+(?:-[A-Z0-9]+)+ - (?=\S)/, '');

/**
 * An invoice's goods in one line, for a list row: the product names, and the
 * quantity per unit (boxes, sqft and bags don't add up). Charges are left out;
 * a credit note's negative quantities count the right way up.
 */
export function goodsSummary(items = []) {
  const goods = (items || []).filter((row) => !isCharge(row));
  const byUnit = new Map();
  for (const row of goods) {
    const unit = lineUnit(row).toLowerCase();
    byUnit.set(unit, (byUnit.get(unit) || 0) + Math.abs(lineQty(row)));
  }
  return {
    products: [...new Set(goods.map((row) => listName(row.itemLabel)).filter(Boolean))].join(', '),
    quantities: [...byUnit].filter(([, qty]) => qty).map(([unit, qty]) => ({ unit, qty: Math.round(qty * 1000) / 1000 })),
  };
}

/**
 * GST Unit Quantity Codes (the list the e-invoice and e-way bill portals take),
 * for setting a counted-goods type's unit. Quantities stay whole numbers.
 */
export const GST_UQC_CODES = {
  BAG: 'Bags', BAL: 'Bale', BDL: 'Bundles', BKL: 'Buckles', BOU: 'Billion units', BOX: 'Box',
  BTL: 'Bottles', BUN: 'Bunches', CAN: 'Cans', CBM: 'Cubic metres', CCM: 'Cubic centimetres',
  CMS: 'Centimetres', CTN: 'Cartons', DOZ: 'Dozens', DRM: 'Drums', GGK: 'Great gross', GMS: 'Grammes',
  GRS: 'Gross', GYD: 'Gross yards', KGS: 'Kilograms', KLR: 'Kilolitre', KME: 'Kilometre', LTR: 'Litres',
  MLT: 'Millilitre', MTR: 'Metres', MTS: 'Metric ton', NOS: 'Numbers', OTH: 'Others', PAC: 'Packs',
  PCS: 'Pieces', PRS: 'Pairs', QTL: 'Quintal', ROL: 'Rolls', SET: 'Sets', SQF: 'Square feet',
  SQM: 'Square metres', SQY: 'Square yards', TBS: 'Tablets', TGM: 'Ten gross', THD: 'Thousands',
  TON: 'Tonnes', TUB: 'Tubes', UGS: 'US gallons', UNT: 'Units', YDS: 'Yards',
};

/**
 * Per-line and invoice totals. Same state → CGST + SGST at half the rate each;
 * different states → IGST at the full rate. Tax is rounded per line, so the
 * printed lines always add up to the printed totals.
 */
export function computeInvoiceTotals(items, sellerStateCode, buyerStateCode) {
  const interState = String(sellerStateCode) !== String(buyerStateCode);
  const lines = (items || []).map((row) => {
    const qty = lineQty(row);
    const rate = Number(row.ratePerUnit) || 0;
    const gstRate = Number(row.gstRate ?? DEFAULT_GST_RATE) || 0;
    const taxable = round2(qty * rate);
    const igst = interState ? round2((taxable * gstRate) / 100) : 0;
    const cgst = interState ? 0 : round2((taxable * gstRate) / 200);
    return { qty, unit: lineUnit(row), rate, gstRate, taxable, cgst, sgst: cgst, igst, total: round2(taxable + igst + 2 * cgst) };
  });
  const sum = (key) => round2(lines.reduce((acc, line) => acc + line[key], 0));
  // The bill is to the whole rupee, as Tally prints it; the paise go to Round
  // Off (the ledger posts it there, the e-invoice sends it as RndOffAmt).
  const exact = sum('total');
  const grandTotal = Math.round(exact);
  return {
    interState,
    lines,
    taxableTotal: sum('taxable'),
    cgst: sum('cgst'),
    sgst: sum('sgst'),
    igst: sum('igst'),
    roundOff: round2(grandTotal - exact),
    grandTotal,
  };
}

/**
 * Shop rates are quoted with GST in; invoices store them without. 4 decimals,
 * not 2: ₹60 incl. @18% is 50.8475, and 50.85 × 1000 sqft would bill ₹3 over.
 * ponytail: 4 decimals leaves paise of drift, which the whole-rupee round-off absorbs.
 */
export function exclusiveRate(inclusive, gstRate = DEFAULT_GST_RATE) {
  const rate = (Number(inclusive) * 100) / (100 + (Number(gstRate) || 0));
  return Math.round((rate + Number.EPSILON) * 1e4) / 1e4;
}

/** The stored (excl. GST) rate as the customer was quoted it. */
export const inclusiveRate = (exclusive, gstRate = DEFAULT_GST_RATE) =>
  round2(Number(exclusive) * (1 + (Number(gstRate) || 0) / 100));

/** Slabs GST has used for goods; anything else is a typo. */
export const GST_SLABS = [0.25, 3, 5, 12, 18, 28, 40];

/**
 * An item's GST rate on a sale: the GST % of the latest purchase bill it came
 * in on (stock_inbound_shipments.gst_percent), like its HSN. A purchase at 0%
 * or an odd figure means no proper GST bill, not exempt goods, so it falls
 * back to 18%.
 * ponytail: GST is set per purchase bill, not per line; a bill mixing slabs
 * gives every item on it the bill's rate. Add a per-line rate if that happens.
 */
export const saleGstRate = (purchaseGst) =>
  (GST_SLABS.includes(Number(purchaseGst)) ? Number(purchaseGst) : DEFAULT_GST_RATE);

/** SQL: the latest purchase bill's GST % for item alias `i`. */
export const PURCHASE_GST_SQL = `(SELECT s.gst_percent FROM stock_inbound_shipment_items isi
    JOIN stock_inbound_shipments s ON s.id = isi.inbound_shipment_id
    WHERE isi.item_id = i.id AND s.gst_percent > 0
    ORDER BY isi.id DESC LIMIT 1)`;

/** Indian financial year of an IST date, e.g. 2026-04-01 → '26-27', 2026-03-31 → '25-26'. */
export function fiscalYearOf(isoDate = istToday()) {
  const [year, month] = String(isoDate).split('-').map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

/** 'HM', '26-27', 7 → 'HM/26-27/0007'. GST caps invoice numbers at 16 characters. */
export function formatInvoiceNumber(prefix, fiscalYear, seq) {
  return `${prefix}/${fiscalYear}/${String(seq).padStart(4, '0')}`;
}

export const INVOICE_PREFIX_PATTERN = /^[A-Z0-9]{1,4}$/;

/** A proforma's offer holds this many days unless the approver picks another date. */
export const PROFORMA_VALIDITY_DAYS = 15;

/** Proformas run in their own series beside the tax invoices: 'HM' → 'HMPI/26-27/0003'. */
export function formatProformaNumber(prefix, fiscalYear, seq) {
  return formatInvoiceNumber(`${prefix}PI`, fiscalYear, seq);
}

// [column, label] an approver may correct on a pending estimate.
const ESTIMATE_FIELDS = [
  ['location_name', 'Branch'], ['bill_to_name', 'Customer'], ['bill_to_phone', 'Phone'],
  ['bill_to_address', 'Address'], ['bill_to_gstin', 'GSTIN'], ['bill_to_state_code', 'State'],
  ['bill_to_city', 'City'], ['bill_to_pincode', 'PIN'], ['ship_to_address', 'Delivery address'],
  ['ship_to_pincode', 'Delivery PIN'], ['salesperson_name', 'Salesperson'],
  ['referred_by_name', 'Referred by'], ['referred_by_phone', 'Referrer phone'], ['notes', 'Notes'],
  ['advance_amount', 'Advance'], ['advance_date_text', 'Advance date'], ['advance_mode', 'Advance mode'],
  ['advance_id_proof', 'PAN / Aadhaar'],
];

/**
 * What an edit changed, one short line each, for the estimate's timeline:
 * "City: Kanpur → Lucknow", "GRAVIA AZUL: 4 box @ 495.2, GST 18%, HSN 69072200 → 4 box @ 480, …".
 * Both sides are stock_sales_invoices-shaped rows (snake_case, items as an array).
 */
export function estimateChanges(before, after) {
  const show = (value) => (value == null || value === '' ? '—' : String(value));
  const money = (value) => Number(Number(value || 0).toFixed(2));
  // The database hands numerics back as text ('0.00'); no advance reads as '—'.
  const field = (row, key) => (key === 'advance_amount' ? money(row[key]) || null : row[key]);
  const changes = ESTIMATE_FIELDS
    .filter(([key]) => show(field(before, key)) !== show(field(after, key)))
    .map(([key, label]) => `${label}: ${show(field(before, key))} → ${show(field(after, key))}`);
  const tax = (row) => `GST ${Number(row.gstRate ?? DEFAULT_GST_RATE)}%, ${isCharge(row) ? 'SAC' : 'HSN'} ${row.hsnCode || '—'}`;
  const describe = (row) => (isCharge(row)
    ? `₹${money(row.ratePerUnit)}, ${tax(row)}`
    : `${lineQty(row)} ${lineUnit(row)} @ ${money(row.ratePerUnit)}, ${tax(row)}`);
  // ponytail: lines keyed by item + unit (charges by name); the same item twice in one unit diffs as one line.
  const byKey = (items) => new Map((items || []).map((row) => [isCharge(row) ? `charge|${row.itemLabel}` : `${row.itemId}|${row.sellUnit}`, row]));
  const was = byKey(before.items);
  const now = byKey(after.items);
  for (const [key, row] of now) {
    const old = was.get(key);
    if (!old) changes.push(`Added ${row.itemLabel}: ${describe(row)}`);
    else if (describe(old) !== describe(row)) changes.push(`${row.itemLabel}: ${describe(old)} → ${describe(row)}`);
  }
  for (const [key, row] of was) if (!now.has(key)) changes.push(`Removed ${row.itemLabel}`);
  return changes;
}

/** stock_businesses row → the camelCase shape the UI and invoice print use. */
export function serializeBusiness(row) {
  return {
    id: Number(row.id),
    legalName: row.legal_name,
    tradeName: row.trade_name ?? null,
    gstin: row.gstin,
    stateCode: row.state_code,
    stateName: GST_STATES[row.state_code] || null,
    address: row.address ?? null,
    phone: row.phone ?? null,
    email: row.email ?? null,
    bankName: row.bank_name ?? null,
    bankAccount: row.bank_account ?? null,
    bankIfsc: row.bank_ifsc ?? null,
    invoicePrefix: row.invoice_prefix,
    isActive: row.is_active !== false,
    city: row.city ?? null,
    pincode: row.pincode ?? null,
    upiId: row.upi_id ?? null,
    einvoiceEnabled: row.einvoice_enabled !== false,
    ewbThreshold: row.ewb_threshold == null ? 50000 : Number(row.ewb_threshold),
  };
}

// One line as "item|unit|qty|rate", so a dispatch can be compared to the invoice
// it was scanned from regardless of row order.

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven',
  'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n) {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}

function belowThousand(n) {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${ONES[hundreds]} Hundred` : '', rest ? belowHundred(rest) : ''].filter(Boolean).join(' ');
}

/** 3933.29 → 'Rupees Three Thousand Nine Hundred Thirty Three and Twenty Nine Paise Only' (Indian lakh/crore grouping). */
export function amountInWords(amount) {
  const paiseTotal = Math.round(Math.abs(Number(amount) || 0) * 100);
  let rupees = Math.floor(paiseTotal / 100);
  const paise = paiseTotal % 100;
  const parts = [];
  for (const [size, name] of [[1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand']]) {
    // Above 99 crore the crore count itself is spelled with this same grouping.
    const count = Math.floor(rupees / size);
    if (count) parts.push(`${size === 1e7 && count > 999 ? amountInWords(count).replace(/^Rupees | Only$/g, '') : belowThousand(count)} ${name}`);
    rupees %= size;
  }
  if (rupees) parts.push(belowThousand(rupees));
  const words = parts.join(' ') || 'Zero';
  return `Rupees ${words}${paise ? ` and ${belowHundred(paise)} Paise` : ''} Only`;
}
