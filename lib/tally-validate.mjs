// Checks one Tally voucher before the app stores it. Pure; tested by
// lib/tally-validate.test.mjs over the anonymised fixtures.
//
// Levels (the plan's validation catalogue):
//   reject — the whole push fails, nothing is stored (checkEnvelope);
//   hold   — stored with state 'held': acts on nothing until a person decides;
//   warn   — stored and used, the warning is shown;
//   ignore — stored as 'ignored' (e.g. an optional voucher).
// Item, godown and salesman links (Phase 2) are only counted (notLinked),
// never a hold, or every voucher would be held.
//
// Messages are shown to managers as they are, so they are plain words.
import { GST_SLABS, GST_STATES, gstinChecksumOk, isValidGstin } from './gst-invoice.mjs';

const KINDS = new Set(['sale', 'credit_note', 'transfer', 'purchase', 'ignore']);
const STATE_NAMES = new Set(Object.values(GST_STATES).map((s) => s.toLowerCase()));
const STATE_BY_NAME = Object.fromEntries(Object.entries(GST_STATES).map(([code, name]) => [name.toLowerCase(), code]));
const TAX_HEAD = /\b(CGST|SGST|IGST|UTGST)\b/i;
const NOT_A_CHARGE = /\b(CGST|SGST|IGST|UTGST)\b|ROUND\s*OFF|DISCOUNT|\bDISC\b|\bC\.?\s?D\b/i;
// A discount on the bill: before tax (a trade discount lowers what GST is on) or after it (cash discount).
const DISCOUNT = /DISCOUNT|\bDISC\b|\bC\.?\s?D\b/i;
const money = (n) => `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * What a Tally voucher type most likely means, from its parent. A person
 * confirms it once (Settings → Tally) before vouchers of that type are used.
 */
export function proposeKind({ name, parent }) {
  const base = String(parent || name || '').trim().toLowerCase();
  const own = String(name || '').toLowerCase();
  if (base === 'sales') return /perf?orma|pro\s*forma/.test(own) ? 'ignore' : 'sale';
  if (base === 'credit note') return 'credit_note';
  if (base === 'purchase') return 'purchase';
  if (base === 'stock journal') return /tra?n?s?fer|trnsfer/.test(own) ? 'transfer' : 'ignore';
  return 'ignore';
}

/** "BHM/2383" → "BHM/"; "12679" → "". The series' number prefix, proposed from its first voucher. */
export const numberPrefix = (number) => String(number || '').trim().replace(/\d+$/, '');

/**
 * Push-level checks (E1, E2). Any failure rejects the whole push: nothing is
 * stored and the cursor does not move, so the script sends it again later.
 */
export function checkEnvelope(parsed, { businessGstin }) {
  if (parsed.error) return parsed.error;
  if (parsed.status !== 1 && !parsed.notFound?.length) return `Tally answered with status ${parsed.status ?? 'none'}`;
  const want = String(businessGstin || '').toUpperCase();
  const wrong = parsed.vouchers.find((v) => v.cmpGstin && v.cmpGstin !== want);
  if (wrong) return `Voucher ${wrong.number} belongs to GSTIN ${wrong.cmpGstin}, not this business (${want})`;
  return null;
}

const near = (a, b, tolerance) => Math.abs(Number(a) - Number(b)) <= tolerance + 1e-9;

/**
 * @param v      a voucher from parseVouchers
 * @param ctx    { type: {kind, confirmed, numberPrefix} | null, company: {fyStart, fyEnd},
 *                 storedAlterId, otherLiveGuids: [guid…] (same type + number, still in Tally) }
 * @returns { state: 'ok' | 'held' | 'ignored' | 'stale', kind, problems: [{code, level, message, line?}] }
 */
export function validateVoucher(v, ctx = {}) {
  const problems = [];
  const add = (code, level, message, line) => problems.push({ code, level, message, ...(line ? { line } : {}) });

  // V2: an older copy than the one stored (a replay) changes nothing.
  if (ctx.storedAlterId != null && v.alterId != null && v.alterId <= ctx.storedAlterId) {
    return { state: 'stale', kind: ctx.type?.kind ?? null, problems: [] };
  }

  // V1
  if (!v.guid || !v.masterId || !(v.alterId > 0)) add('V1', 'hold', 'Tally sent this voucher without its ID numbers (GUID, MasterID, AlterID).');

  // V3: the series must be known and confirmed by a person.
  const type = ctx.type;
  const kind = type && KINDS.has(type.kind) ? type.kind : null;
  if (!type) add('V3', 'hold', `New Tally series "${v.type}": confirm what it is in Settings → Tally.`);
  else if (!type.confirmed) add('V3', 'hold', `Tally series "${v.type}" is waiting for a person to confirm what it is.`);

  // V7 / V8
  if (v.isOptional) add('V7', 'ignore', 'Optional voucher in Tally: kept for the record, not used.');
  if (v.isCancelled) add('V8', 'warn', 'Cancelled in Tally.');
  if (v.isPostDated) add('V9', 'warn', 'Post-dated in Tally.');

  // V4: number format of the series
  if (type?.numberPrefix != null && type.confirmed) {
    const prefix = type.numberPrefix;
    const ok = v.number.startsWith(prefix) && /^\d+$/.test(v.number.slice(prefix.length));
    if (!ok) add('V4', 'hold', `Number "${v.number}" does not look like this series (${prefix || 'plain numbers'}${prefix ? 'n' : ''}).`);
  }

  // V5: date valid and inside the company's year
  if (!v.date) add('V5', 'hold', `Date "${v.dateRaw}" could not be read.`);
  else if (ctx.company?.fyStart && (v.date < ctx.company.fyStart || (ctx.company.fyEnd && v.date > ctx.company.fyEnd))) {
    add('V5', 'hold', `Date ${v.date} is outside this Tally company's year (${ctx.company.fyStart} to ${ctx.company.fyEnd || 'now'}).`);
  }

  // V6: the same number still alive under another GUID (a number reused after a delete)
  if (ctx.otherLiveGuids?.length) add('V6', 'hold', `Number ${v.number} is also used by another voucher in Tally: check which one is real.`);

  // P3
  if ((kind === 'sale' || kind === 'credit_note') && !v.party) add('P3', 'hold', 'No party (customer) on this voucher.');

  // V10: a sale without goods is kept but makes no dispatch
  if ((kind === 'sale' || kind === 'credit_note') && !v.lines.length) add('V10', 'warn', 'No goods on this voucher (accounting only): nothing to dispatch.');

  // Lines
  for (const l of v.lines) {
    const at = l.lineNo;
    if (!l.item) add('L1', 'hold', 'A line has no item name.', at);
    if (l.qty == null) add('L2', 'hold', `Quantity "${l.qtyRaw}" of ${l.item} could not be read.`, at);
    if (l.rate == null) add('L2', 'hold', `Rate "${l.rateRaw}" of ${l.item} could not be read.`, at);
    if (l.qty != null && l.rate != null) {
      if ((l.billedUnit && l.billedUnit !== l.unit) || (l.rateUnit && l.unit && l.rateUnit !== l.unit)) {
        add('L2', 'hold', `${l.item}: units differ (${l.unit} / billed ${l.billedUnit} / rate per ${l.rateUnit}).`, at);
      }
      if (l.billedQty != null && l.billedQty !== l.qty) add('L3', 'hold', `${l.item}: ${l.qty} ${l.unit} sent but ${l.billedQty} billed (free goods?).`, at);
      if (!(l.qty > 0)) add('L4', 'hold', `${l.item}: quantity must be more than 0.`, at);
      const expected = Math.round(l.qty * l.rate * (1 - (l.discount || 0) / 100) * 100) / 100;
      // Tally sends the rate rounded to 2 decimals (635.595 → 635.60): up to half a paisa a unit.
      if (!near(Math.abs(l.amount), expected, 0.011 + Math.abs(l.qty) * 0.005)) add('L5', 'hold', `${l.item}: ${l.qty} × ${l.rate} should be ${money(expected)}, Tally shows ${money(Math.abs(l.amount))}.`, at);
      if (l.batches.length) {
        const qty = l.batches.reduce((s, b) => s + (Number(b.qty) || 0), 0);
        const amount = l.batches.reduce((s, b) => s + (Number(b.amount) || 0), 0);
        if (!near(qty, l.qty, 0.001) || !near(Math.abs(amount), Math.abs(l.amount), 0.011)) add('L6', 'hold', `${l.item}: godown split (${qty}) does not add up to the line (${l.qty}).`, at);
        if (l.batches.some((b) => !b.godown)) add('L6', 'hold', `${l.item}: a godown is missing.`, at);
      } else if (kind === 'sale' || kind === 'credit_note') {
        add('L6', 'hold', `${l.item}: no godown on this line.`, at);
      }
    }
    if (l.hsn && !/^\d{4,8}$/.test(l.hsn)) add('L7', 'warn', `${l.item}: HSN "${l.hsn}" looks wrong.`, at);
    if (l.gstRate != null && !GST_SLABS.includes(l.gstRate) && l.gstRate !== 0) add('L7', 'warn', `${l.item}: GST ${l.gstRate}% is not a GST rate.`, at);
  }

  if (v.lines.length) {
    // T1: Tally balances, so a miss means we read it wrong.
    const sum = v.lines.reduce((s, l) => s + (l.amount || 0), 0) + v.ledgers.reduce((s, l) => s + (l.amount || 0), 0);
    if (!near(sum, 0, 0.011)) add('T1', 'hold', `Totals do not balance (off by ${money(sum)}): the app may have read this voucher wrong.`);

    // T2: tax heads match the goods (and taxable charges such as cartage at 18%).
    const charges = v.ledgers.filter((l) => !l.isParty && !NOT_A_CHARGE.test(l.name));
    const expected = v.lines.reduce((s, l) => s + (l.amount || 0) * (l.gstRate || 0) / 100, 0)
      + charges.reduce((s, l) => s + (l.amount || 0) * 0.18, 0);
    // The same with the discounts taken off before tax, at the goods' rate when they share one.
    const rates = new Set(v.lines.map((l) => l.gstRate || 0));
    const discountRate = rates.size === 1 ? [...rates][0] / 100 : 0.18;
    const lessDiscounts = expected + v.ledgers.filter((l) => !l.isParty && DISCOUNT.test(l.name) && !TAX_HEAD.test(l.name))
      .reduce((s, l) => s + (l.amount || 0) * discountRate, 0);
    const matches = (tax) => near(tax, expected, 1) || near(tax, lessDiscounts, 1);
    const head = (re) => v.ledgers.filter((l) => !l.isParty && re.test(l.name)).reduce((s, l) => s + (l.amount || 0), 0);
    const cgst = head(/\bCGST\b/i);
    const sgst = head(/\b(SGST|UTGST)\b/i);
    const igst = head(/\bIGST\b/i);
    const hasTax = v.ledgers.some((l) => !l.isParty && TAX_HEAD.test(l.name));
    const home = String(ctx.homeState || 'Uttar Pradesh');
    // A purchase is inter-state when the supplier is in another state (its GSTIN
    // says which); a sale, when the place of supply is.
    const supplierState = kind === 'purchase' && v.partyGstin && isValidGstin(v.partyGstin) ? v.partyGstin.slice(0, 2) : null;
    const intra = supplierState
      ? supplierState === STATE_BY_NAME[home.toLowerCase()]
      : !v.placeOfSupply || v.placeOfSupply.toLowerCase() === home.toLowerCase();
    const deal = kind === 'purchase' ? 'purchase' : 'sale';
    if (hasTax || v.lines.some((l) => l.gstRate)) {
      if (intra) {
        if (igst) add('T2', 'hold', `IGST on a ${deal} inside ${home}.`);
        else if (!near(cgst, sgst, 0.02)) add('T2', 'hold', `CGST ${money(cgst)} and SGST ${money(sgst)} should be equal.`);
        else if (!matches(cgst + sgst)) add('T2', 'hold', `GST ${money(cgst + sgst)} does not match the goods (${money(expected)}).`);
      } else if (cgst || sgst) add('T2', 'hold', kind === 'purchase' ? 'CGST/SGST on a purchase from another state (should be IGST).' : `CGST/SGST on a sale to ${v.placeOfSupply} (should be IGST).`);
      else if (!matches(igst)) add('T2', 'hold', `IGST ${money(igst)} does not match the goods (${money(expected)}).`);
    }
  }

  // T3
  if (v.placeOfSupply && !STATE_NAMES.has(v.placeOfSupply.toLowerCase())) add('T3', 'hold', `Place of supply "${v.placeOfSupply}" is not a state name.`);

  // P1: the party's GSTIN (on a purchase the party is the supplier, in its own state)
  if (v.partyGstin) {
    const stateCode = STATE_BY_NAME[String(v.placeOfSupply || '').toLowerCase()];
    if (!isValidGstin(v.partyGstin) || !gstinChecksumOk(v.partyGstin)) add('P1', 'warn', `${kind === 'purchase' ? 'Supplier' : 'Buyer'} GSTIN ${v.partyGstin} is not valid.`);
    else if (kind !== 'purchase' && stateCode && v.partyGstin.slice(0, 2) !== stateCode) add('P1', 'warn', `Buyer GSTIN ${v.partyGstin} is from another state than the place of supply (${v.placeOfSupply}).`);
  }

  // P2: phones that cannot be used to recognise the customer
  if (v.phones?.invalid?.length) add('P2', 'warn', `Phone number(s) ${v.phones.invalid.join(', ')} are not 10-digit mobiles: kept as text only.`);

  const level = (l) => problems.some((p) => p.level === l);
  const state = level('hold') ? 'held' : level('ignore') ? 'ignored' : 'ok';
  return { state, kind, problems };
}

/**
 * The state a newer Tally copy gets, given what a person decided about the
 * older one. Ignored by a person stays ignored. Accepted stays accepted only
 * while the new copy holds for the same reasons a person already accepted;
 * a new reason needs a new decision. Otherwise the checks decide.
 */
export function nextState(previous, result) {
  if (!previous || result.state === 'stale') return result.state;
  if (previous.state === 'ignored' && previous.decidedBy) return 'ignored';
  if (previous.state === 'accepted' && result.state === 'held') {
    const accepted = new Set((previous.problems || []).filter((p) => p.level === 'hold').map((p) => p.code));
    return result.problems.filter((p) => p.level === 'hold').every((p) => accepted.has(p.code)) ? 'accepted' : 'held';
  }
  return result.state;
}

/** Tally names nobody has linked yet (Settings → Tally → Names). Counted, never a hold. */
export function notLinked(v, links = {}) {
  const missing = { items: [], godowns: [], salesman: null };
  const has = (set, name) => !set || set.has(String(name).toLowerCase().replace(/\s+/g, ' ').trim());
  for (const l of v.lines) {
    if (!has(links.items, l.item) && !missing.items.includes(l.item)) missing.items.push(l.item);
    for (const b of l.batches) if (!has(links.godowns, b.godown) && !missing.godowns.includes(b.godown)) missing.godowns.push(b.godown);
  }
  if (v.salesmanRaw && !has(links.salesmen, v.salesmanRaw)) missing.salesman = v.salesmanRaw;
  return missing;
}
