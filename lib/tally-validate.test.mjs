import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parseVouchers, parseVoucherTypes } from './tally-parse.mjs';
import { checkEnvelope, nextState, notLinked, numberPrefix, proposeKind, validateVoucher } from './tally-validate.mjs';
import { gstinChecksumOk } from './gst-invoice.mjs';

const DIR = new URL('./fixtures/tally/', import.meta.url);
const read = (name) => readFileSync(new URL(name, DIR), 'utf8');
const voucher = (name) => parseVouchers(read(`${name}.xml`)).vouchers[0];
const company = { fyStart: '2026-04-01', fyEnd: '2027-03-31' };
const sale = { kind: 'sale', confirmed: true, numberPrefix: '' };
const ctxFor = (v, extra = {}) => ({ company, type: { kind: /CREDIT|Credit/.test(v.type) ? 'credit_note' : 'sale', confirmed: true, numberPrefix: numberPrefix(v.number) }, ...extra });
const codes = (r) => r.problems.map((p) => `${p.code}:${p.level}`);
const clone = (v) => structuredClone(v);
const editLine = (v, change) => ({ ...v, lines: v.lines.map((l, i) => (i ? l : { ...l, ...change(l) })) });

test('every real fixture passes with its series confirmed', () => {
  for (const f of readdirSync(DIR).filter((n) => /^(sale|credit)/.test(n))) {
    const v = voucher(f.replace('.xml', ''));
    const r = validateVoucher(v, ctxFor(v));
    assert.equal(r.state, 'ok', `${f}: ${JSON.stringify(r.problems)}`);
  }
});

test('series meaning is proposed from the parent; Performa and purchase orders are ignored', () => {
  const types = parseVoucherTypes(read('reply-voucher-types.xml')).types;
  const kind = Object.fromEntries(types.map((t) => [t.name, proposeKind(t)]));
  assert.equal(kind.Sales, 'sale');
  assert.equal(kind['GST SALE BRINDAVAN'], 'sale');
  assert.equal(kind['Performa Invoice'], 'ignore');
  assert.equal(kind['AHM CREDIT NOTE'], 'credit_note');
  assert.equal(kind['NAUBASTA KALAN TRNSFER VOUCHAR'], 'transfer');
  assert.equal(kind['Main Transfer Voucher'], 'transfer');
  assert.equal(kind['Stock Journal'], 'ignore');
  assert.equal(kind.Receipt, 'ignore');
  assert.equal(kind['BHM PURCHASE'], 'purchase');
  assert.equal(kind.Purchase, 'purchase');
  assert.equal(kind['Purchase Order'], 'ignore');
  assert.equal(numberPrefix('BHM/2383'), 'BHM/');
  assert.equal(numberPrefix('12679'), '');
});

test('E1/E2: unreadable XML or another company\'s GSTIN rejects the push', () => {
  const ok = parseVouchers(read('sale-adhar-khera-truck.xml'));
  assert.equal(checkEnvelope(ok, { businessGstin: '09AJVPS3729A1ZT' }), null);
  assert.match(checkEnvelope(ok, { businessGstin: '08AAAAA0000A1Z5' }), /belongs to GSTIN 09AJVPS3729A1ZT/);
  assert.match(checkEnvelope(parseVouchers('<x'), { businessGstin: '09AJVPS3729A1ZT' }), /could not be read|ENVELOPE/);
  assert.equal(checkEnvelope(parseVouchers(read('reply-voucher-not-found.xml')), { businessGstin: '09AJVPS3729A1ZT' }), null);
});

test('V1: missing IDs hold', () => {
  const v = { ...voucher('sale-adhar-khera-truck'), alterId: null };
  assert.deepEqual(codes(validateVoucher(v, ctxFor(v))), ['V1:hold']);
});

test('V2: an older or equal AlterID is stale and changes nothing', () => {
  const v = voucher('sale-adhar-khera-truck');
  assert.equal(validateVoucher(v, ctxFor(v, { storedAlterId: v.alterId })).state, 'stale');
  assert.equal(validateVoucher(v, ctxFor(v, { storedAlterId: v.alterId - 1 })).state, 'ok');
});

test('V3: a new or unconfirmed series holds', () => {
  const v = voucher('sale-adhar-khera-truck');
  assert.deepEqual(codes(validateVoucher(v, { company, type: null })), ['V3:hold']);
  assert.deepEqual(codes(validateVoucher(v, { company, type: { ...sale, confirmed: false } })), ['V3:hold']);
});

test('V4: the number must fit the series', () => {
  const v = voucher('sale-bhm-at-adhar-khera');
  assert.deepEqual(codes(validateVoucher({ ...v, number: 'AHM/2383' }, ctxFor(v))), ['V4:hold']);
  assert.deepEqual(codes(validateVoucher({ ...v, number: 'BHM/23A' }, ctxFor(v))), ['V4:hold']);
});

test('V5: date unreadable or outside the year holds', () => {
  const v = voucher('sale-adhar-khera-truck');
  assert.deepEqual(codes(validateVoucher({ ...v, date: null, dateRaw: '2026131' }, ctxFor(v))), ['V5:hold']);
  assert.deepEqual(codes(validateVoucher({ ...v, date: '2026-03-31' }, ctxFor(v))), ['V5:hold']);
});

test('V6: a number alive under another GUID holds', () => {
  const v = voucher('sale-adhar-khera-truck');
  assert.deepEqual(codes(validateVoucher(v, ctxFor(v, { otherLiveGuids: ['x'] }))), ['V6:hold']);
});

test('V7–V10: optional is ignored, cancelled/post-dated/no goods warn', () => {
  const v = voucher('sale-adhar-khera-truck');
  const optional = validateVoucher({ ...v, isOptional: true }, ctxFor(v));
  assert.equal(optional.state, 'ignored');
  assert.deepEqual(codes(validateVoucher({ ...v, isCancelled: true }, ctxFor(v))), ['V8:warn']);
  assert.deepEqual(codes(validateVoucher({ ...v, isPostDated: true }, ctxFor(v))), ['V9:warn']);
  assert.deepEqual(codes(validateVoucher({ ...v, lines: [], ledgers: [] }, ctxFor(v))), ['V10:warn']);
});

test('P3: a sale needs a party', () => {
  const v = voucher('sale-adhar-khera-truck');
  assert.ok(codes(validateVoucher({ ...v, party: '' }, ctxFor(v))).includes('P3:hold'));
});

test('L2–L6: line problems hold', () => {
  const v = voucher('sale-adhar-khera-truck');
  const ctx = ctxFor(v);
  assert.ok(codes(validateVoucher(editLine(v, () => ({ qty: null })), ctx)).includes('L2:hold'));
  assert.ok(codes(validateVoucher(editLine(v, () => ({ rateUnit: 'pcs' })), ctx)).includes('L2:hold'));
  assert.ok(codes(validateVoucher(editLine(v, (l) => ({ billedQty: l.qty - 1 })), ctx)).includes('L3:hold'));
  assert.ok(codes(validateVoucher(editLine(v, () => ({ qty: 0, billedQty: 0 })), ctx)).includes('L4:hold'));
  assert.ok(codes(validateVoucher(editLine(v, (l) => ({ rate: l.rate + 1 })), ctx)).includes('L5:hold'));
  // A rate Tally rounded to 2 decimals: 100 × 635.60 billed as 63,559.50 (635.595) is fine.
  const rounded = (amount) => editLine(v, (l) => ({ qty: 100, billedQty: 100, rate: 635.6, discount: 0, amount: Math.sign(l.amount || 1) * amount }));
  assert.ok(!codes(validateVoucher(rounded(63559.5), ctx)).includes('L5:hold'));
  assert.ok(codes(validateVoucher(rounded(63555), ctx)).includes('L5:hold'));
  assert.ok(codes(validateVoucher(editLine(v, (l) => ({ batches: [{ ...l.batches[0], qty: 1 }] })), ctx)).includes('L6:hold'));
  assert.ok(codes(validateVoucher(editLine(v, (l) => ({ batches: [{ ...l.batches[0], godown: '' }] })), ctx)).includes('L6:hold'));
  assert.ok(codes(validateVoucher(editLine(v, () => ({ batches: [] })), ctx)).includes('L6:hold'));
});

test('L7: odd HSN or GST rate warns', () => {
  const v = voucher('sale-adhar-khera-truck');
  assert.deepEqual(codes(validateVoucher(editLine(v, () => ({ hsn: '69A' })), ctxFor(v))), ['L7:warn']);
  const odd = editLine(v, () => ({ gstRate: 17 }));
  assert.ok(codes(validateVoucher(odd, ctxFor(v))).includes('L7:warn'));
});

test('T1: totals that do not balance hold', () => {
  const v = clone(voucher('sale-adhar-khera-truck'));
  v.ledgers[0].amount -= 1;
  assert.ok(codes(validateVoucher(v, ctxFor(v))).includes('T1:hold'));
});

test('T2: GST heads must match the goods, and the state', () => {
  const v = clone(voucher('sale-adhar-khera-truck'));
  const unequal = clone(v);
  unequal.ledgers.find((l) => /CGST/.test(l.name)).amount += 5;
  unequal.ledgers.find((l) => l.isParty).amount -= 5;
  assert.ok(codes(validateVoucher(unequal, ctxFor(v))).includes('T2:hold'));
  const igstHere = clone(voucher('sale-inter-state'));
  assert.equal(validateVoucher(igstHere, ctxFor(igstHere)).state, 'ok');
  assert.ok(codes(validateVoucher({ ...igstHere, placeOfSupply: 'Uttar Pradesh' }, ctxFor(igstHere))).includes('T2:hold'));
  assert.ok(codes(validateVoucher({ ...v, placeOfSupply: 'Delhi' }, ctxFor(v))).includes('T2:hold'));
  // A discount on the bill: before tax (trade discount, GST on the lower amount) or after it (cash discount).
  const bill = (tax, discount) => ({
    ...clone(v), placeOfSupply: 'Uttar Pradesh', partyGstin: '',
    lines: [{ ...clone(v).lines[0], qty: 10, billedQty: 10, rate: 100, discount: 0, amount: -1000, gstRate: 18 }],
    ledgers: [{ name: 'Supplier', isParty: true, amount: 1000 - discount - 2 * tax }, { name: 'TRADE DISCOUNT', isParty: false, amount: discount },
      { name: 'CGST PURCHASE @9%', isParty: false, amount: tax }, { name: 'SGST PURCHASE @9%', isParty: false, amount: tax }],
  });
  const t2 = (x) => codes(validateVoucher(x, ctxFor(x))).filter((c) => c.startsWith('T2'));
  assert.deepEqual(t2(bill(-81, 100)), [], 'GST on 900 after a 100 trade discount');
  assert.deepEqual(t2(bill(-90, 100)), [], 'GST on 1000, discount after tax');
  assert.deepEqual(t2(bill(-85, 100)), ['T2:hold'], 'neither');
  // A purchase from a supplier in another state is IGST, though the place of supply is home.
  const buy = { ...igstHere, placeOfSupply: 'Uttar Pradesh', partyGstin: `08${igstHere.partyGstin.slice(2, 14)}${igstHere.partyGstin[14]}` };
  const asPurchase = (x) => ({ ...ctxFor(x), type: { ...ctxFor(x).type, kind: 'purchase' } });
  assert.ok(!codes(validateVoucher(buy, asPurchase(buy))).some((c) => c.startsWith('T2')));
  // …and IGST from a supplier in the home state is still wrong.
  assert.ok(codes(validateVoucher({ ...buy, partyGstin: `09${buy.partyGstin.slice(2)}` }, asPurchase(buy))).includes('T2:hold'));
  const cartage = voucher('sale-cartage-cash-discount');
  assert.equal(validateVoucher(cartage, ctxFor(cartage)).state, 'ok', 'cartage is taxed at 18%, cash discount is not taxed');
});

test('T3: place of supply must be a state', () => {
  const v = voucher('sale-adhar-khera-truck');
  assert.ok(codes(validateVoucher({ ...v, placeOfSupply: 'Lucknow' }, ctxFor(v))).includes('T3:hold'));
});

test('P1: buyer GSTIN format, checksum and state', () => {
  const v = voucher('sale-buyer-gstin');
  assert.equal(validateVoucher(v, ctxFor(v)).state, 'ok');
  assert.ok(gstinChecksumOk(v.partyGstin));
  const bad = `${v.partyGstin.slice(0, 14)}${v.partyGstin[14] === 'A' ? 'B' : 'A'}`;
  assert.deepEqual(codes(validateVoucher({ ...v, partyGstin: bad }, ctxFor(v))), ['P1:warn']);
  const other = voucher('sale-inter-state');
  assert.deepEqual(codes(validateVoucher({ ...v, partyGstin: other.partyGstin }, ctxFor(v))), ['P1:warn']);
});

test('P2: phones that are not mobiles warn', () => {
  const v = parseVouchers(read('daybook-sale-and-receipt.xml')).vouchers[0];
  assert.deepEqual(codes(validateVoucher(v, ctxFor(v))), ['P2:warn']);
});

test('names the app does not know are counted, never held', () => {
  const v = voucher('sale-with-breakage');
  const none = notLinked(v, { items: new Set(), godowns: new Set(), salesmen: new Set() });
  assert.equal(none.items.length, 2);
  assert.deepEqual(none.godowns, ['ADHAR KHERA', 'Brakage']);
  assert.equal(none.salesman, v.salesmanRaw);
  const known = notLinked(v, { items: new Set(v.lines.map((l) => l.item.toLowerCase().replace(/\s+/g, ' '))), godowns: new Set(['adhar khera', 'brakage']), salesmen: new Set([v.salesmanRaw.toLowerCase().replace(/\s+/g, ' ').trim()]) });
  assert.deepEqual(known, { items: [], godowns: [], salesman: null });
  assert.equal(validateVoucher(v, ctxFor(v)).state, 'ok');
});

test('nextState: a person\'s decision survives a Tally edit unless something new turns up', () => {
  const held = (...c) => ({ state: 'held', problems: c.map((code) => ({ code, level: 'hold' })) });
  assert.equal(nextState(null, held('T2')), 'held');
  assert.equal(nextState({ state: 'held' }, { state: 'stale', problems: [] }), 'stale');
  assert.equal(nextState({ state: 'ignored', decidedBy: 945 }, { state: 'ok', problems: [] }), 'ignored');
  assert.equal(nextState({ state: 'ignored' }, { state: 'ok', problems: [] }), 'ok', 'V7 ignore without a person follows Tally');
  assert.equal(nextState({ ...held('T2'), state: 'accepted' }, held('T2')), 'accepted', 'same problem already accepted');
  assert.equal(nextState({ ...held('T2'), state: 'accepted' }, held('T2', 'L5')), 'held', 'a new problem asks again');
  assert.equal(nextState({ ...held('T2'), state: 'accepted' }, { state: 'ok', problems: [] }), 'ok');
  assert.equal(nextState(held('E3'), { state: 'ok', problems: [] }), 'ok');
});
