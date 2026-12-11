import test from 'node:test';
import assert from 'node:assert/strict';
import { addressOf, fillsFor, mergeGroups, newCustomerFields, proposeParty, sameName } from './tally-customers.mjs';

const customers = [
  { id: 1, name: 'Meera Joshi', phone: '9000000101' },
  { id: 2, name: 'Rohan Builders', phone: '9000000102' },
  { id: 3, name: 'R. Builders', phone: '9000000103' },
  { id: 4, name: 'Kavya Traders', phone: '9000000104' },
];
const ctx = {
  byId: new Map(customers.map((c) => [c.id, c])),
  byPhone: new Map(customers.map((c) => [c.phone, [c]])),
  since: '2026-01-01',
};
const agg = (extra) => ({ ledger: 'MEERA JOSHI        GREEN PARK', lastDate: '2026-12-01', phones: [], dispatchCustomers: [], ...extra });

test('a ledger its dispatches tie to one customer: match when the names agree, check when not', () => {
  assert.deepEqual(proposeParty(agg({ dispatchCustomers: [{ id: 1, n: 4 }] }), ctx), { state: 'match', id: 1, why: 'dispatch' });
  assert.deepEqual(proposeParty(agg({ dispatchCustomers: [{ id: 4, n: 1 }] }), ctx), { state: 'check', id: 4, why: 'dispatch' });
});

test('several dispatch customers: pick, the most used first', () => {
  const p = proposeParty(agg({ ledger: 'ROHAN BUILDERS', dispatchCustomers: [{ id: 3, n: 9 }, { id: 2, n: 2 }] }), ctx);
  assert.deepEqual(p, { state: 'pick', ids: [3, 2], id: 3, why: 'dispatch' });
});

test('no dispatch: the invoice phone with an agreeing name matches; another name on that phone is a new customer', () => {
  assert.deepEqual(proposeParty(agg({ phones: ['9000000101'] }), ctx), { state: 'match', id: 1, why: 'phone' });
  assert.deepEqual(proposeParty(agg({ ledger: 'ANIL VERMA', phones: ['9000000101'] }), ctx), { state: 'create', samePhone: ['Meera Joshi'], ids: [1] });
  // A shared surname on the same phone is not the same customer.
  assert.equal(proposeParty(agg({ ledger: 'ANIL JOSHI', phones: ['9000000101'] }), ctx).state, 'create');
});

test('new only with a phone and a sale since the cut-off', () => {
  assert.deepEqual(proposeParty(agg({ ledger: 'ANIL VERMA' }), ctx), { state: 'waiting', why: 'no-phone' });
  assert.deepEqual(proposeParty(agg({ ledger: 'ANIL VERMA', phones: ['9000000199'], lastDate: '2025-06-01' }), ctx), { state: 'waiting', why: 'old' });
  assert.deepEqual(proposeParty(agg({ ledger: 'ANIL VERMA', phones: ['9000000199'] }), ctx), { state: 'create', samePhone: [], ids: [] });
});

test('no new customer for a party that bought only where trucks do not load in the app', () => {
  assert.deepEqual(proposeParty(agg({ ledger: 'ANIL VERMA', phones: ['9000000199'], otherGodownsOnly: true }), ctx), { state: 'waiting', why: 'other-godowns' });
  // A customer already in the app is still matched.
  assert.equal(proposeParty(agg({ ledger: 'MEERA JOSHI', phones: ['9000000101'], otherGodownsOnly: true }), ctx).state, 'match');
});

test('address: phones out, number-only lines dropped, tidied', () => {
  assert.equal(addressOf(['B-98, SEC-C, MAHANAGAR, Lucknow', '9000000101', '9000000102     9000000103']), 'B-98, Sec-C, Mahanagar, Lucknow');
  assert.equal(addressOf(['KAKARI CHAURAHA', 'TRIVEDIGANJ 9000000101']), 'Kakari Chauraha, Trivediganj');
  assert.equal(addressOf([]), '');
});

test('new customer fields: tidy name, first phone, valid GSTIN only, the area when there is no address', () => {
  assert.deepEqual(newCustomerFields(agg({ phones: ['9000000199', '9000000198'], gstin: 'bad' })),
    { name: 'Meera Joshi', phone: '9000000199', gstin: null, address: 'Green Park' });
  assert.equal(newCustomerFields(agg({ gstin: '09ABCDE1234F1Z5' })).gstin, '09ABCDE1234F1Z5');
});

test('linking fills only what the customer lacks', () => {
  const a = agg({ phones: ['9000000199'], gstin: '09ABCDE1234F1Z5', addressLines: ['12 MALL ROAD'] });
  assert.deepEqual(fillsFor({ phone: '', gst_number: null, billing_address: '' }, a), { phone: '9000000199', gstin: '09ABCDE1234F1Z5', address: '12 Mall Road' });
  assert.deepEqual(fillsFor({ phone: '9000000101', gst_number: '09ZZZZZ9999Z1Z9', billing_address: 'Somewhere' }, a), {});
});

test('sameName: whole names, titles and dots ignored, a longer firm name allowed', () => {
  assert.equal(sameName('Meera Joshi', 'MEERA JOSHI        GREEN PARK'), true);
  assert.equal(sameName('M/S R B Contractors', 'M/S R.B.CONTRACTORS'), true);
  assert.equal(sameName('Rohan Builders', 'ROHAN BUILDERS PVT LTD'), true);
  assert.equal(sameName('Sunita Rao', 'DEEPAK RAO'), false);
  assert.equal(sameName('Raj', 'RAJ KUMAR'), false);
});

test('merge groups: same-name entries of one party, other names kept apart', () => {
  const byId = new Map([
    [10, { id: 10, name: 'Rohan Builders' }], [11, { id: 11, name: 'ROHAN BUILDERS PVT LTD' }],
    [12, { id: 12, name: 'Site Owner Gupta' }], [20, { id: 20, name: 'Kavya Traders' }], [21, { id: 21, name: 'kavya traders' }],
  ]);
  const ledgers = [
    { ledger: 'ROHAN BUILDERS        GOMTI NAGAR', dispatchCustomers: [{ id: 11, n: 9 }, { id: 12, n: 5 }, { id: 10, n: 2 }] },
    { ledger: 'KAVYA TRADERS', dispatchCustomers: [{ id: 21, n: 3 }, { id: 20, n: 1 }] },
  ];
  // Most dispatched kept; the client under another name is not merged.
  assert.deepEqual(mergeGroups(ledgers, { byId, links: new Map() }).groups, [
    { ledger: 'ROHAN BUILDERS        GOMTI NAGAR', keep: 11, merge: [10] },
    { ledger: 'KAVYA TRADERS', keep: 21, merge: [20] },
  ]);
  // The linked customer is kept, even when it has fewer dispatches.
  assert.deepEqual(mergeGroups([ledgers[1]], { byId, links: new Map([['KAVYA TRADERS', 20]]) }).groups, [{ ledger: 'KAVYA TRADERS', keep: 20, merge: [21] }]);
  // An entry linked to another party is never merged away.
  const r = mergeGroups([ledgers[1]], { byId, links: new Map([['KAVYA TRADING CO', 20]]) });
  assert.deepEqual(r, { groups: [], skipped: 1 });
  // One entry in two parties' groups: both left out.
  const two = mergeGroups([ledgers[1], { ledger: 'KAVYA TRADERS        ALIGANJ', dispatchCustomers: [{ id: 20, n: 2 }, { id: 21, n: 1 }] }], { byId, links: new Map() });
  assert.deepEqual(two, { groups: [], skipped: 2 });
});
