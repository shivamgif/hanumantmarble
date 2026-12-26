// How Tally's own text reads in the app: the invoice list and the invoice page.
// Display only: links and matching always use Tally's exact strings, and
// spelling fixes come with Phase 2's word list.

import { GST_STATES, maskAadhaar } from './gst-invoice.mjs';
import { parseSalesman, splitPartyName } from './tally-names.mjs';
import { namesAgree } from './tally-match.mjs';

// Short words that read as words, not codes, though they have no vowel.
const TITLE_WORDS = new Set(['MR', 'MRS', 'MS', 'DR', 'SMT', 'PVT', 'LTD', 'ST']);

/**
 * "P.Q.RASTOGI   SEC-4,GOMTI NAGAR" → "P. Q. Rastogi Sec-4, Gomti Nagar".
 * Spaces collapsed, words in Title Case; single letters and short vowel-less
 * codes (GVT, DLF, M/S, K-4103) stay upper case.
 */
export function tidyName(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([.,])(?=[A-Za-z])/g, '$1 ')
    .replace(/[A-Za-z]+/g, (word) => {
      const upper = word.toUpperCase();
      if (TITLE_WORDS.has(upper)) return upper[0] + upper.slice(1).toLowerCase();
      if (word.length === 1 || (word.length <= 4 && !/[AEIOUY]/.test(upper))) return upper;
      return upper[0] + upper.slice(1).toLowerCase();
    });
}

/** "MEERA JOSHI        GREEN PARK" → { name: 'Meera Joshi', locality: 'Green Park' }. */
export function tidyParty(ledger) {
  const { name, locality } = splitPartyName(ledger || '');
  return { name: tidyName(name), locality: tidyName(locality) };
}

/**
 * The name a Tally invoice shows: the app customer of its linked dispatch when
 * that customer agrees with Tally's party (or is the customer the party is
 * linked to), else the linked customer (`linked` = { id, name }), else Tally's party tidied.
 */
export function displayParty(partyLedger, customer = null, customerId = null, linked = null) {
  const { name, locality } = tidyParty(partyLedger);
  const linkedId = linked ? Number(linked.id) : null;
  if (customer && (namesAgree(customer, partyLedger) || (linkedId && linkedId === Number(customerId)))) return { name: customer, locality, customerId, differs: false };
  if (linkedId) return { name: linked.name, locality, customerId: linkedId, differs: Boolean(customer) };
  return { name, locality, customerId: null, differs: Boolean(customer) };
}

/**
 * The branch a Tally series stands for: "GST SALE BRINDAVAN" → "Brindavan".
 * A credit-note series ("BHM CREDIT NOTE") takes the name of the sale series
 * with the same number prefix. The plain series names no branch.
 */
export function seriesBranch(voucherType, types = []) {
  const type = types.find((t) => t.name === voucherType);
  const sale = type?.number_prefix && types.find((t) => t.kind === 'sale' && t.number_prefix === type.number_prefix);
  return tidyName(String(sale?.name || voucherType || '').replace(/\b(GST|SALES?|CREDIT|NOTE)\b/gi, ''));
}

/** "VIKAS RANA (9811122233 )" → { name: 'Vikas Rana', phone: '9811122233' }. */
export function tidySalesman(raw) {
  const { name, phone } = parseSalesman(raw || '');
  return { name: tidyName(name), phone };
}

const TAX_LEDGER = /^\s*(C|S|I|UT)GST\b/i;
// A linked godown prints as the app names it (godown_name), else Tally's tidied.
const godownOf = (l) => l.godown_name || (l.godown ? tidyName(l.godown) : '');
const ROUND_LEDGER = /ROUND/i;

/** A state name as Tally writes it → its GST code ("Uttar Pradesh" → "09"). */
export function stateCode(name) {
  const key = String(name || '').trim().toLowerCase();
  return Object.entries(GST_STATES).find(([, state]) => state.toLowerCase() === key)?.[0] || '';
}

/**
 * Why a Tally sale lacks its e-invoice: 'unread' (stored before the app kept
 * IRNs; only an edit in Tally brings it), 'missing' (Tally has none yet), or null
 * when it has one or needs none (buyer without GSTIN, or e-invoicing is off in
 * Settings → Branches). Without it, it is not a valid tax invoice for the buyer.
 */
export function einvoiceGap(voucher, einvoiceEnabled) {
  if (voucher.kind !== 'sale' || !voucher.party_gstin || !einvoiceEnabled || voucher.data?.irn || voucher.deleted_in_tally_at) return null;
  return voucher.data?.irn === '' ? 'missing' : 'unread';
}

/**
 * Why a Tally sale over the e-way bill limit prints without one: 'unread' (stored
 * before the app kept them), 'missing' (Tally has none yet), or null.
 */
export function ewbGap(voucher, limit) {
  if (voucher.kind !== 'sale' || !(Number(voucher.grand_total) > limit) || voucher.data?.ewb || voucher.deleted_in_tally_at) return null;
  return voucher.data?.ewb === null ? 'missing' : 'unread';
}

/**
 * A stored Tally voucher as the invoice the app prints (InvoiceDocument).
 * Lines are merged back from their godown allocations; taxes and round-off are
 * worked out by the document from the rates, so only the other ledgers
 * (cartage, cash discount) come across, as charges.
 */
export function asInvoiceDocument({ voucher, lines = [], dispatches = [], customer = null, customerId = null, linked = null, homeState = '' }) {
  const data = voucher.data || {};
  const byLine = new Map();
  for (const l of lines) {
    if (!byLine.has(l.line_no)) byLine.set(l.line_no, { ...l, qty: 0, amount: 0, godowns: new Map() });
    const row = byLine.get(l.line_no);
    row.qty += Number(l.qty) || 0;
    row.amount += Number(l.amount) || 0;
    const g = godownOf(l);
    if (g) row.godowns.set(g, (row.godowns.get(g) || 0) + Math.abs(Number(l.qty) || 0));
  }
  // One godown prints its name; several print how much each delivers ("Adhar Khera 14 box · Ring Road Store 6 box").
  const godownText = (l) => (l.godowns.size > 1
    ? [...l.godowns].map(([g, q]) => `${g} ${+q.toFixed(3)} ${l.unit || ''}`.trim()).join(' · ')
    : [...l.godowns.keys()].join(''));
  const merged = [...byLine.values()];
  // A credit note carries negative amounts: everything is shown the right way up.
  const sign = merged.reduce((s, l) => s + l.amount, 0) < 0 ? -1 : 1;
  const goods = merged.map((l) => {
    const qty = Math.abs(l.qty);
    return {
      itemId: `line-${l.line_no}`,
      itemLabel: String(l.tally_item || '').replace(/\s+/g, ' ').trim(),
      itemCategory: 'bag',
      qtyBags: qty,
      unitLabel: l.unit || '',
      ratePerUnit: Number(l.rate) || (qty ? Math.abs(l.amount) / qty : 0),
      hsnCode: l.hsn || '',
      gstRate: Number(l.gst_rate) || 0,
      godown: godownText(l),
    };
  });
  const charges = (data.ledgers || [])
    .filter((l) => !l.isParty && !TAX_LEDGER.test(l.name) && !ROUND_LEDGER.test(l.name) && Number(l.amount))
    .map((l, i) => ({
      itemId: `charge-${i}`,
      itemLabel: tidyName(l.name),
      itemCategory: 'charge',
      ratePerUnit: Number(l.amount) * sign,
      hsnCode: '',
      // ponytail: Tally names its taxed charge ledgers with "Gst" ("Cartage  Gst"); a miss shows up as round-off. Read the ledger's GST rate if that ever happens.
      gstRate: /gst/i.test(l.name) ? 18 : 0,
    }));
  const party = displayParty(voucher.party_ledger, customer, customerId, linked);
  const salesman = tidySalesman(voucher.salesman_raw);
  const vehicle = String(voucher.vehicle || '').trim();
  const ewb = voucher.kind === 'sale' && data.ewb
    ? { ...data.ewb, to: { ...data.ewb.to, address: maskAadhaar(data.ewb.to?.address || '') } } : null;
  return {
    id: Number(voucher.id),
    kind: voucher.kind,
    status: voucher.deleted_in_tally_at ? 'cancelled' : 'approved',
    invoice_number: voucher.voucher_number,
    invoice_date_text: voucher.date,
    bill_to_name: party.name,
    customer_id: party.customerId,
    bill_to_address: maskAadhaar([party.locality, ...(data.addressLines || []).map(tidyName)].filter(Boolean).join('\n')),
    bill_to_gstin: voucher.party_gstin || '',
    bill_to_state_code: stateCode(voucher.place_of_supply) || homeState,
    salesperson_name: salesman.name,
    salesperson_phone: salesman.phone,
    dispatch_number: dispatches.map((d) => d.shipment_number).join(', '),
    dispatch_vehicle_number: /^(SELF|PORTER)$/i.test(vehicle) ? '' : vehicle,
    notes: data.narration || '',
    reference: voucher.reference || '',
    irn: data.irn || '',
    ack_no: data.irnAckNo || '',
    ack_date: (data.irnAckDate || '').split('-').reverse().join('-'),
    signed_qr: data.irnQr || '',
    ewb_no: ewb?.no || '',
    ewb,
    grand_total: voucher.grand_total,
    items: [...goods, ...charges],
  };
}

/**
 * The version of tools/tally-sync/tally-sync.ps1 in this build ($ScriptVersion
 * there; lib/tally-script.test.mjs keeps the two equal). Copies from before
 * 2026-12-10 report none and cannot update themselves; later ones install each
 * signed release (tools/tally-sync/release.json) by themselves.
 */
export const TALLY_SCRIPT_VERSION = '2026-12-11b';

/**
 * A Tally PC checks in at least every 20 minutes while it runs (tally-sync.ps1),
 * so: seen in the last 25 minutes = online, in the last hour = quiet (a missed
 * check-in or two), else offline (switched off, or the sync stopped).
 */
export function pcStatus(lastSeenAt, now = Date.now()) {
  if (!lastSeenAt) return 'offline';
  const minutes = (now - new Date(lastSeenAt).getTime()) / 60e3;
  return minutes <= 25 ? 'online' : minutes <= 60 ? 'quiet' : 'offline';
}
