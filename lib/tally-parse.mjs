// Reads Tally's XML export into plain voucher objects. Pure; tested by
// lib/tally-parse.test.mjs over the anonymised fixtures in lib/fixtures/tally/.
//
// Tally (6.2, XML only) sends three shapes: a voucher fetched by ID
// (TYPE Object), the Day Book, and a Voucher collection. All three carry their
// vouchers under DATA > TALLYMESSAGE or DATA > COLLECTION. The CMPINFO block
// also has a <VOUCHER> element, but it is a count, so only those two parents
// are read.
//
// Names keep Tally's exact spelling and spacing: links match on them. Cleaning
// them for display is Phase 2 (lib/tally-clean.mjs).
import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { phoneKey } from './stock-customer-match.mjs';

// Tally writes raw control bytes (0x05 inside STATKEY), character references
// below 32 (`&#4; Applicable`) and custom tags with an undeclared prefix
// (<UDF:VCH_HMB_SALESMEN>). A strict parser fails on each.
export function sanitise(xml) {
  return String(xml ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&#(x?[0-9a-fA-F]+);/g, (whole, n) => {
      const code = n[0] === 'x' || n[0] === 'X' ? parseInt(n.slice(1), 16) : parseInt(n, 10);
      return code < 32 && code !== 9 && code !== 10 && code !== 13 ? '' : whole;
    })
    .replace(/<(\/?)UDF:/g, '<$1UDF_');
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: false,
  isArray: (name) => ['VOUCHER', 'VOUCHERTYPE', 'STOCKITEM', 'TALLYMESSAGE', 'COMPANY', 'ADDRESS', 'BASICBUYERADDRESS'].includes(name) || name.endsWith('.LIST'),
});

// A tag with attributes comes back as { '#text': …, '@TYPE': … }.
const text = (value) => {
  if (value == null) return '';
  if (typeof value === 'object' && !Array.isArray(value)) return text(value['#text']);
  if (Array.isArray(value)) return text(value[0]);
  return String(value);
};
const trimmed = (value) => text(value).trim();
const list = (value) => (value == null ? [] : Array.isArray(value) ? value : [value]);
const yes = (value) => trimmed(value).toLowerCase() === 'yes';
const cents = (n) => Math.round(n * 100) / 100;

/** "20261208" → "2026-12-08"; anything else → null. */
export function parseTallyDate(value) {
  const s = trimmed(value);
  if (!/^\d{8}$/.test(s)) return null;
  const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** "-1380.00" → -1380; blank → 0; not a number → null. */
export function parseAmount(value) {
  const s = trimmed(value).replace(/,/g, '');
  if (!s) return 0;
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

/**
 * " 30.00 box" → { qty: 30, unit: 'box' }. A compound quantity ("1 box 2 pcs")
 * or anything else unexpected → { qty: null, unit, raw } so the checks hold
 * the voucher instead of guessing.
 */
export function parseQty(value) {
  const raw = trimmed(value);
  if (!raw) return { qty: 0, unit: '', raw };
  const m = raw.match(/^(-?\d+(?:\.\d+)?)\s*([A-Za-z][A-Za-z.]*)?$/);
  return m ? { qty: Number(m[1]), unit: m[2] || '', raw } : { qty: null, unit: '', raw };
}

/** "1355.93/box" → { rate: 1355.93, unit: 'box' }. */
export function parseRate(value) {
  const raw = trimmed(value);
  if (!raw) return { rate: 0, unit: '', raw };
  const m = raw.match(/^(-?\d+(?:\.\d+)?)(?:\s*\/\s*([A-Za-z][A-Za-z.]*))?$/);
  return m ? { rate: Number(m[1]), unit: m[2] || '', raw } : { rate: null, unit: '', raw };
}

// Words that make the part after the spaces the rest of a firm's name, not a
// place ("VAIBHAV  LAXMI INTERPRISE"). Kept in step with tally_party_parts()
// in db/migrations/0036_tally_party_surnames.sql.
export const FIRM_WORDS = /\b(enterprises?|enterprizes?|interprises?|interprizes?|associates?|controls?|traders?|trading|builders?|constructions?|industries|pvt|ltd|limited|llp|co|company|corporation|agency|agencies|solutions?|developers?|infra\w*|projects?|services|sons|brothers|bros|group|works|hardware|sanitary|sanitation|electricals?|interiors?|architects?|consultants?|engineers?|engineering|contractors?|suppliers?|decor\w*)\b/i;
// Surnames written after the spaces, before the place (or alone):
// "RAKESH  VERMA", "MAMTA  VERMA CHINHAT", "ANIL  SINGH YADAV ALIGANJ".
// ponytail: a fixed list of common local surnames. Left as the place when a
// place word follows ("THAKUR GANJ", "SHUKLA CHAURAHA").
const SURNAMES = 'verma|sharma|gupta|singh|yadav|kumar|mishra|shukla|srivastava|tiwari|tripathi|pandey|agarwal|agrawal|jain|khan|saxena|dubey|dwivedi|chauhan|rajput|bajpai|awasthi|dixit|kapoor|arora|tandon|sinha|maurya|rawat|rastogi|mehrotra|bhatia|siddiqui|ansari|ahmad|ahmed|rizvi|kushwaha|nigam|khanna|malhotra|chaudhary|chaudhari|rathore|thakur|soni|prajapati|katiyar|sachan';
export const SURNAME_FIRST = new RegExp(`^((?:${SURNAMES})(?: (?:${SURNAMES}))*)(?: (.*))?$`, 'i');
const PLACE_WORD = /^(ganj|chauraha|nagar|puram|colony|market|marg|road|vihar|bagh|mod|tola)\b/i;

/** "MEERA JOSHI        GREEN PARK" → { name, locality }: split at the first run of 2+ spaces. */
export function splitPartyName(value) {
  const s = text(value).trim();
  const m = s.match(/^(.*?\S)\s{2,}(\S.*)$/);
  if (!m) return { name: s, locality: '' };
  const [, name, rest] = m;
  if (FIRM_WORDS.test(rest)) return { name: `${name} ${rest.replace(/\s+/g, ' ')}`, locality: '' };
  const tidy = rest.replace(/\s+/g, ' ');
  const sur = tidy.match(SURNAME_FIRST);
  if (sur && !PLACE_WORD.test(sur[2] || '')) return { name: `${name} ${sur[1]}`, locality: sur[2] || '' };
  return { name, locality: rest };
}

/** "VIKAS RANA (9811122233 )" → { name: 'VIKAS RANA', phone: '9811122233' }. */
export function parseSalesman(value) {
  const s = trimmed(value);
  if (!s) return { name: '', phone: '' };
  const m = s.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  const name = (m ? m[1] : s).trim();
  const phone = m ? phoneKey(m[2]) : '';
  return { name, phone: /^[6-9]\d{9}$/.test(phone) ? phone : '' };
}

/** Every valid 10-digit mobile number in the address lines; invalid ones are kept separately as text. */
export function extractPhones(lines) {
  const valid = [];
  const invalid = [];
  for (const line of lines || []) {
    for (const chunk of String(line).match(/\+?\d[\d\s-]{7,}\d/g) || []) {
      for (const part of chunk.split(/\s{2,}|\s*[,/]\s*/)) {
        const key = phoneKey(part);
        if (!key) continue;
        if (/^[6-9]\d{9}$/.test(key)) {
          if (!valid.includes(key)) valid.push(key);
        } else if (key.length >= 8 && !invalid.includes(key)) invalid.push(key);
      }
    }
  }
  return { valid, invalid };
}

const gstRate = (entry) => {
  const rows = list(entry['RATEDETAILS.LIST']);
  const igst = rows.find((r) => trimmed(r.GSTRATEDUTYHEAD) === 'IGST');
  const value = Number(trimmed(igst?.GSTRATE));
  return Number.isFinite(value) && trimmed(igst?.GSTRATE) !== '' ? value : null;
};

function readLine(entry, lineNo, direction) {
  const qty = parseQty(entry.ACTUALQTY);
  const billed = parseQty(entry.BILLEDQTY);
  const rate = parseRate(entry.RATE);
  const incl = parseRate(entry.INCLVATRATE);
  const batches = list(entry['BATCHALLOCATIONS.LIST']).map((b) => {
    const q = parseQty(b.ACTUALQTY);
    return {
      godown: text(b.GODOWNNAME).trim(),
      destGodown: text(b.DESTINATIONGODOWNNAME).trim(),
      qty: q.qty,
      unit: q.unit,
      billedQty: parseQty(b.BILLEDQTY).qty,
      amount: parseAmount(b.AMOUNT),
    };
  });
  return {
    lineNo,
    direction,
    item: text(entry.STOCKITEMNAME).trim(),
    qty: qty.qty,
    unit: qty.unit,
    qtyRaw: qty.raw,
    billedQty: billed.qty,
    billedUnit: billed.unit,
    rate: rate.rate,
    rateUnit: rate.unit,
    rateRaw: rate.raw,
    inclRate: incl.rate,
    amount: parseAmount(entry.AMOUNT),
    discount: parseAmount(entry.DISCOUNT),
    hsn: trimmed(entry.GSTHSNNAME),
    gstRate: gstRate(entry),
    batches,
  };
}

function readVoucher(v) {
  const addressLines = list(v['ADDRESS.LIST']).flatMap((l) => list(l.ADDRESS)).map((a) => text(a).trim()).filter(Boolean);
  const buyerLines = list(v['BASICBUYERADDRESS.LIST']).flatMap((l) => list(l.BASICBUYERADDRESS)).map((a) => text(a).trim()).filter(Boolean);
  const udf = (name) => list(v[`UDF_${name}.LIST`]).map((l) => trimmed(l[`UDF_${name}`])).find(Boolean) || '';
  const lines = [
    ...list(v['ALLINVENTORYENTRIES.LIST']).map((e) => ['', e]),
    ...list(v['INVENTORYENTRIES.LIST']).map((e) => ['', e]),
    ...list(v['INVENTORYENTRIESOUT.LIST']).map((e) => ['out', e]),
    ...list(v['INVENTORYENTRIESIN.LIST']).map((e) => ['in', e]),
  ].filter(([, e]) => text(e.STOCKITEMNAME).trim())
    .map(([direction, e], i) => readLine(e, i + 1, direction));
  const ledgerRows = [...list(v['LEDGERENTRIES.LIST']), ...list(v['ALLLEDGERENTRIES.LIST'])];
  const ledgers = ledgerRows.filter((l) => text(l.LEDGERNAME).trim()).map((l) => ({
    name: text(l.LEDGERNAME).trim(),
    amount: parseAmount(l.AMOUNT),
    isParty: yes(l.ISPARTYLEDGER),
    bills: list(l['BILLALLOCATIONS.LIST']).filter((b) => trimmed(b.NAME)).map((b) => ({
      name: trimmed(b.NAME),
      type: trimmed(b.BILLTYPE),
      amount: parseAmount(b.AMOUNT),
    })),
  }));
  const salesman = udf('VCH_HMB_SALESMEN');
  return {
    guid: trimmed(v.GUID),
    masterId: Number(trimmed(v.MASTERID)) || null,
    alterId: Number(trimmed(v.ALTERID)) || null,
    type: text(v.VOUCHERTYPENAME).trim() || text(v['@VCHTYPE']).trim(),
    number: trimmed(v.VOUCHERNUMBER),
    date: parseTallyDate(v.DATE),
    dateRaw: trimmed(v.DATE),
    party: text(v.PARTYLEDGERNAME).trim(),
    buyer: text(v.BASICBUYERNAME).trim(),
    partyGstin: trimmed(v.PARTYGSTIN).toUpperCase(),
    cmpGstin: trimmed(v.CMPGSTIN).toUpperCase(),
    placeOfSupply: trimmed(v.PLACEOFSUPPLY),
    registrationType: trimmed(v.GSTREGISTRATIONTYPE),
    pincode: trimmed(v.PARTYPINCODE),
    addressLines: addressLines.length ? addressLines : buyerLines,
    phones: extractPhones([...addressLines, ...buyerLines]),
    whatsapp: phoneKey(udf('WHATSAPPNO')),
    vehicle: trimmed(v.BASICSHIPVESSELNO),
    salesmanRaw: salesman,
    salesman: parseSalesman(salesman),
    driverName: udf('DRIVERNAME'),
    driverMobile: phoneKey(udf('DRIVERMOBILE')),
    narration: trimmed(v.NARRATION),
    reference: trimmed(v.REFERENCE),
    referenceDate: parseTallyDate(v.REFERENCEDATE),
    enteredBy: trimmed(v.ENTEREDBY),
    entryMode: trimmed(v.VCHENTRYMODE),
    isInvoice: yes(v.ISINVOICE),
    isCancelled: yes(v.ISCANCELLED),
    isOptional: yes(v.ISOPTIONAL),
    isPostDated: yes(v.ISPOSTDATED),
    isDeleted: yes(v.ISDELETED),
    lines,
    ledgers,
  };
}

const vouchersUnder = (data) => [
  ...list(data?.TALLYMESSAGE).flatMap((m) => list(m?.VOUCHER)),
  ...list(data?.COLLECTION).flatMap((c) => list(c?.VOUCHER)),
];

/**
 * Parses a Tally reply. Returns { status, vouchers, notFound, error }:
 * - status: the envelope's STATUS (1 = OK);
 * - notFound: the ID asked for when Tally answered "Could not find Voucher:ID:n";
 * - error: why the XML could not be read (the caller rejects the push).
 */
export function parseVouchers(xml) {
  const clean = sanitise(xml);
  const missing = clean.match(/Could not find Voucher:ID:(\d+)/);
  if (missing) return { status: 0, vouchers: [], notFound: [Number(missing[1])], error: null };
  let doc;
  try {
    doc = parser.parse(clean, true);
  } catch (err) {
    return { status: null, vouchers: [], notFound: [], error: `XML could not be read: ${err.message}` };
  }
  const env = doc?.ENVELOPE;
  if (!env) return { status: null, vouchers: [], notFound: [], error: 'Not a Tally reply (no ENVELOPE)' };
  const status = Number(trimmed(env.HEADER?.STATUS)) || null;
  const data = env.BODY?.DATA ?? env.BODY?.IMPORTDATA?.REQUESTDATA;
  return { status, vouchers: vouchersUnder(data).map(readVoucher), notFound: [], error: null };
}

/**
 * The companies open in Tally with their change counters (the 2-minute check).
 * An empty list means Tally answered but no company is open: nothing can be
 * read until someone opens it, which the app reports.
 */
export function parseCompanies(xml) {
  let doc;
  try {
    doc = parser.parse(sanitise(xml), true);
  } catch (err) {
    return { companies: [], error: `XML could not be read: ${err.message}` };
  }
  const data = doc?.ENVELOPE?.BODY?.DATA;
  if (!doc?.ENVELOPE) return { companies: [], error: 'Not a Tally reply (no ENVELOPE)' };
  const rows = list(data?.COLLECTION).flatMap((c) => list(c?.COMPANY));
  return {
    error: null,
    companies: rows.map((c) => ({
      name: trimmed(c.NAME) || trimmed(c['@NAME']),
      guid: trimmed(c.GUID),
      altVchId: Number(trimmed(c.ALTVCHID)) || null,
      altMstId: Number(trimmed(c.ALTMSTID)) || null,
      lastVoucherDate: parseTallyDate(c.LASTVOUCHERDATE),
      booksFrom: parseTallyDate(c.BOOKSFROM),
    })).filter((c) => c.name),
  };
}

/** Tally's voucher types with their parents: [{ name, parent }]. A root type is its own parent. */
export function parseVoucherTypes(xml) {
  let doc;
  try {
    doc = parser.parse(sanitise(xml), true);
  } catch (err) {
    return { types: [], error: `XML could not be read: ${err.message}` };
  }
  if (!doc?.ENVELOPE) return { types: [], error: 'Not a Tally reply (no ENVELOPE)' };
  const rows = list(doc.ENVELOPE.BODY?.DATA?.COLLECTION).flatMap((c) => list(c?.VOUCHERTYPE));
  return {
    error: null,
    types: rows.map((t) => {
      const name = text(t['@NAME']).trim() || text(t.NAME).trim();
      return { name, parent: text(t.PARENT).trim() || name, active: !trimmed(t.ISACTIVE) || yes(t.ISACTIVE) };
    }).filter((t) => t.name),
  };
}

/**
 * Tally's item list (collection of StockItem with Parent, BaseUnits, MasterID,
 * ClosingBalance): [{ name, group, unit, masterId, closing }]. closing is the
 * total over all godowns, in the item's unit (negative when Tally is short).
 */
export function parseItems(xml) {
  let doc;
  try {
    doc = parser.parse(sanitise(xml), true);
  } catch (err) {
    return { items: [], error: `XML could not be read: ${err.message}` };
  }
  if (!doc?.ENVELOPE) return { items: [], error: 'Not a Tally reply (no ENVELOPE)' };
  const status = Number(trimmed(doc.ENVELOPE.HEADER?.STATUS));
  if (status !== 1) return { items: [], error: `Tally answered with status ${Number.isNaN(status) ? 'none' : status}` };
  const rows = list(doc.ENVELOPE.BODY?.DATA?.COLLECTION).flatMap((c) => list(c?.STOCKITEM));
  return {
    error: null,
    items: rows.map((i) => ({
      name: text(i['@NAME']) || text(i.NAME),
      group: trimmed(i.PARENT),
      unit: trimmed(i.BASEUNITS),
      masterId: Number(trimmed(i.MASTERID)) || null,
      closing: parseQty(i.CLOSINGBALANCE).qty ?? 0,
    })).filter((i) => i.name.trim()),
  };
}

/**
 * The goods of a voucher, independent of everything else Tally may change
 * (GST status, bill settling, narration). Two versions with the same hash
 * move the same stock, so a later edit with the same hash needs nothing.
 */
export function goodsHash(voucher) {
  const rows = [];
  for (const line of voucher?.lines || []) {
    const batches = line.batches?.length ? line.batches : [{ godown: '', qty: line.qty, unit: line.unit }];
    for (const b of batches) {
      rows.push([line.direction || '', line.item, cents(Number(b.qty) || 0), b.unit || line.unit, cents(Number(line.rate) || 0), b.godown, b.destGodown || ''].join('|'));
    }
  }
  rows.sort();
  return createHash('sha256').update(rows.join('\n')).digest('hex');
}

/**
 * One item's closing stock per godown (collection of Batch, CHILDOF the item,
 * fetching GodownName and ClosingBalance): [{ godown, qty, unit }], one per
 * godown, batches added up; godowns at zero left out. Read with a regex, as on
 * the 12-09 trial: the reply is tiny and its nesting was never pinned down.
 */
export function parseBatches(xml) {
  const clean = sanitise(xml);
  const tag = (block, name) => (block.match(new RegExp(`<${name}[^>]*>([^<]*)</${name}>`)) || [])[1] ?? '';
  const decode = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const byGodown = new Map();
  for (const block of clean.split(/<BATCH\b/).slice(1)) {
    const godown = decode(tag(block, 'GODOWNNAME'));
    const { qty, unit } = parseQty(decode(tag(block, 'CLOSINGBALANCE')));
    if (!godown || !qty) continue;
    const row = byGodown.get(godown) || { godown, qty: 0, unit };
    row.qty = Math.round((row.qty + qty) * 1000) / 1000;
    byGodown.set(godown, row);
  }
  return [...byGodown.values()].filter((r) => r.qty);
}
