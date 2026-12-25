import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { autoItem, autoParty, piecesForSize, WAIT_WORDS } from './tally-auto.mjs';
import { newCustomerFields, partyName } from './tally-customers.mjs';
import { groupKey, indexProducts, piecesOf, tileName } from './tally-products.mjs';

// ---- Customers ----
test('partyName: split only when clear, else the whole Tally name', () => {
  const clear = { name: 'RAHUL VARMA', locality: 'GREEN PARK' };
  assert.deepEqual(partyName('RAHUL VARMA           GREEN PARK'), clear);
  assert.deepEqual(partyName('RAHUL VARMA   GREEN PARK'), clear, 'three spaces');
  const whole = (ledger, name) => assert.deepEqual(partyName(ledger), { name, locality: '' }, ledger);
  whole('RAHUL VARMA  GREEN PARK', 'RAHUL VARMA GREEN PARK');
  whole('JAI  BAHADUR  RANA   HARI PUR', 'JAI BAHADUR RANA HARI PUR');
  whole('M/S   ARUN BOSE', 'M/S ARUN BOSE');
  whole('A.K.   GREEN PARK', 'A.K. GREEN PARK');
  whole('MOHIT     JEE', 'MOHIT JEE');
  whole('MOHIT JI GREEN PARK', 'MOHIT JI GREEN PARK');
  whole('ROHAN     LAXMI ENTERPRISES', 'ROHAN LAXMI ENTERPRISES');
  whole('', '');
});

test('partyName: one word before the gap needs the address to name the place', () => {
  assert.equal(partyName('SANDIP   MANKAR').name, 'SANDIP MANKAR', 'a surname, not a place');
  assert.equal(partyName('SANDIP      GREEN PARK', ['12, Green Park, Lucknow']).name, 'SANDIP');
  assert.equal(partyName('SANDIP      LKO').name, 'SANDIP');
});

test('newCustomerFields: the place joins an address that lacks it', () => {
  const f = (ledger, addressLines) => newCustomerFields({ ledger, addressLines, phones: ['9000000101'] });
  assert.equal(f('RAHUL VARMA      GREEN PARK', ['12 MALL ROAD']).address, '12 Mall Road, Green Park');
  assert.equal(f('RAHUL VARMA      GREEN PARK', ['12 GREENPARK, LKO']).address, '12 Greenpark, Lko');
  assert.equal(f('RAHUL VARMA      LKO', ['12 MALL ROAD LUCKNOW']).address, '12 Mall Road Lucknow');
  assert.equal(f('RAHUL VARMA', []).address, null);
});

const people = [
  { id: 1, name: 'Rahul Varma', phone: '9000000101' },
  { id: 2, name: 'Rohan Builders Pvt Ltd', phone: '9000000102', gst_number: '09ABCDE1234F1Z5' },
  { id: 3, name: 'Kavya Traders', phone: '9000000103' },
  { id: 4, name: 'Kavya Traders', phone: '9000000103' },
];
const byPhone = Map.groupBy(people, (c) => c.phone);
const pctx = { byId: new Map(people.map((c) => [c.id, c])), byPhone, byGstin: new Map([['09ABCDE1234F1Z5', [people[1]]]]), staff: new Set(['9000000900']) };
const party = (ledger, extra = {}) => autoParty({ ledger, phones: [], dispatchCustomers: [], addressLines: [], ...extra }, pctx);
const why = (r) => [r.action, r.why];

test('customer: linked on the whole name with the phone or its own dispatches', () => {
  assert.deepEqual(party('MR. RAHUL  VARMA', { phones: ['+91 90000 00101'] }), { action: 'link', id: 1 });
  assert.deepEqual(party('RAHUL VARMA        GREEN PARK', { phones: ['9000000101'] }), { action: 'link', id: 1 });
  assert.deepEqual(party('RAHUL VARMA', { dispatchCustomers: [{ id: 1, n: 2 }] }), { action: 'link', id: 1 });
});

test('customer: same name with another phone, or another name on the phone, is a new one', () => {
  const same = party('RAHUL VARMA       GREEN PARK', { phones: ['9000000199'] });
  assert.deepEqual(same, { action: 'create', name: 'Rahul Varma', phone: '9000000199', gstin: null, address: 'Green Park' });
  assert.equal(party('SUNITA BOSE', { phones: ['9000000101'] }).action, 'create');
});

test('customer: every doubt waits', () => {
  assert.deepEqual(why(party('SUNITA BOSE')), ['wait', 'no-phone']);
  assert.deepEqual(why(party('SUNITA BOSE', { phones: ['9000000900', '12345'] })), ['wait', 'no-phone'], 'a staff number is not theirs');
  assert.deepEqual(why(party('KAVYA TRADERS', { phones: ['9000000103'] })), ['wait', 'several']);
  assert.deepEqual(why(party('KAVYA TRADERS', { dispatchCustomers: [{ id: 3, n: 1 }, { id: 4, n: 1 }] })), ['wait', 'several']);
  assert.deepEqual(why(party('SUNITA BOSE', { phones: ['9000000199'], dispatchCustomers: [{ id: 1, n: 1 }] })), ['wait', 'dispatch']);
  assert.deepEqual(why(party('ROHAN BUILDERS PRIVATE LIMITED', { phones: ['9000000102'] })), ['wait', 'near-name']);
  assert.deepEqual(why(party('SUNITA VARMA', { phones: ['9000000101'] })), ['wait', 'near-name']);
  assert.deepEqual(why(party('SUNITA BOSE', { phones: ['9000000199'], gstin: '09ABCDE1234F1Z5' })), ['wait', 'gstin']);
  assert.deepEqual(why(party('A.K.', { phones: ['9000000199'] })), ['wait', 'name']);
});

// ---- Products ----
const tile = (id, name, size_label, pieces_per_box, grade = 'Premium', finish = null) => ({ id, name, size_label, pieces_per_box, grade, finish, unit_of_measure: 'box' });
const filler = (from, n, size, pieces) => Array.from({ length: n }, (_, i) => tile(from + i, `Zeta ${1000 + i}`, size, pieces));
const products = [
  tile(1, 'Linea Beige - GVT', '600x1200', 3), tile(2, 'Dunes', '600x1200', 3, 'Commercial'),
  tile(3, 'Statuario Gold', '600x1200', 3), tile(4, 'Lumo Endless', '600x1200', 3),
  tile(5, 'Onda Grey', '300x600', 5, 'Premium', 'Polished'), tile(6, 'Bosco', '300x600', 5, null),
  tile(7, 'Twice', '300x600', 5, 'Premium', 'Matte'), tile(8, 'Twice', '300x600', 5, 'Premium', 'Polished'),
  tile(9, 'Florence Gris', '600x1200', 3), tile(10, 'K 6212', '600x1200', 3), tile(11, 'Ropewood', '300x600', 5),
  tile(12, 'Nosize', null, 3), tile(13, 'Rivo Matt', '300x600', 5, 'Premium', 'Polished'),
  ...filler(100, 10, '300x600', 5), ...filler(200, 9, '450x900', 4), ...filler(300, 12, '600x600', 4), tile(400, 'Zeta 9000', '600x600', 3),
];
const fixes = new Map([['SATUARIO', 'STATUARIO']]);
const ictx = { products, index: indexProducts(products, fixes), fixes, groups: new Set([groupKey('TILES', 'box')]) };
const item = (name, extra = {}) => autoItem({ name, stock_group: 'TILES', unit: 'box', ...extra }, ictx);

test('tileName: every way Tally writes the pieces', () => {
  for (const t of ['(3PCS)', '3 PC', '3PCS', '3(PCS)', '( 3 PCS )', '(3pcs)', '3 PCS.', '3PCS)']) assert.equal(piecesOf(tileName(`LINEA 600X1200MM ${t} PRM`)), 3, t);
  assert.equal(piecesOf(tileName('LINEA 600X1200MM (PCS) PRM')), null);
  assert.equal(piecesOf(tileName('LINEA 600X1200 PRM')), null);
});

test('product: a second Tally name of the same tile is linked', () => {
  for (const n of ['LINEA BEIGE  600X1200MM (3PCS) PRM', 'LINEA BEIGE 600X1200 MM PRM-GVT', 'LINEA BEIGE 600X1200MM PRM 3 PC']) assert.deepEqual(item(n), { action: 'link', id: 1 }, n);
});

test('product: a new design, or a known one in another size or grade, is made', () => {
  assert.deepEqual(item('MOSSO GREEN 600X1200MM (3PCS) PRM'), { action: 'create', name: 'Mosso Green', size: '600x1200', pieces: 3, grade: 'Premium', piecesFrom: 'name' });
  assert.deepEqual(item('DUNES 600X1200 MM PRM 3 PCS'), { action: 'create', name: 'Dunes', size: '600x1200', pieces: 3, grade: 'Premium', piecesFrom: 'name' });
  assert.deepEqual(item('LINEA BEIGE 300X600 MM PRM'), { action: 'create', name: 'Linea Beige', size: '300x600', pieces: 5, grade: 'Premium', piecesFrom: 'size' });
  assert.equal(item('FLORENCE GREY 600X1200MM (3PCS) PRM').action, 'create', 'Gris is not Grey');
  assert.equal(item('K 6213 600X1200MM (3PCS) PRM').action, 'create', 'another code is another tile');
});

test('pieces from the size: ten tiles or more, all the same', () => {
  assert.equal(piecesForSize(products, '300x600'), 5);
  assert.equal(piecesForSize(products, '450x900'), null, 'nine are too few');
  assert.equal(piecesForSize(products, '600x600'), null, 'one disagrees');
});

test('product: every doubt waits', () => {
  const waits = {
    'MOSSO 600X1200MM (3PCS)': 'grade', 'MOSSO 600X1200MM (3PCS) PRM COM': 'grade',
    'MOSSO (3PCS) PRM': 'size', 'MOSSO 600X1200 300X600 (3PCS) PRM': 'size',
    'MOSSO 600X600 MM PRM': 'pieces', 'MOSSO 450X900 MM PRM': 'pieces', 'MOSSO 600X600 93PCS) PRM': 'pieces', 'MOSSO 300X600 (4PCS) PRM': 'pieces',
    'SATUARIO GOLD 600X1200MM (3PCS) PRM': 'spelling', 'ROPE WOOD 300X600 MM PRM': 'spelling',
    'LUMO 600X1200MM (3PCS) PRM': 'near', 'LUMO C+ 600X1200MM (3PCS) PRM': 'near', 'STATUARIA GOLD 600X1200MM (3PCS) PRM': 'near',
    'LINEA BEIGE MATT 600X1200MM (3PCS) PRM': 'near', 'LINEA BEIGE 600X1200MM (4PCS) PRM': 'near', 'NOSIZE 600X1200MM (3PCS) PRM': 'near',
    'TWICE 300X600 MM PRM': 'products', 'BOSCO 300X600 MM PRM': 'app-grade', 'RIVO MATT 300X600 MM PRM': 'finish',
    '600X1200MM (3PCS) PRM': 'name',
  };
  for (const [n, reason] of Object.entries(waits)) assert.deepEqual(why(item(n)), ['wait', reason], n);
  assert.deepEqual(why(item('MOSSO 600X1200MM (3PCS) PRM', { stock_group: 'OTHER' })), ['wait', 'group']);
  assert.deepEqual(why(item('MOSSO GROUT 1 KG', { unit: 'pcs' })), ['wait', 'not-tile']);
  assert.deepEqual(why(item('TILE ADHESIVE 600X1200 PRM')), ['wait', 'not-tile'], 'adhesive kept in box is not a tile');
  for (const w of Object.values(waits)) assert.ok(WAIT_WORDS[w], w);
});

test('every reason for waiting has its Hindi', () => {
  const { phrases } = JSON.parse(readFileSync(new URL('../locales/hi.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.values(WAIT_WORDS).filter((word) => !phrases[word]), []);
});
