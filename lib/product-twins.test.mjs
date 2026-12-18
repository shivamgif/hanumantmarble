import test from 'node:test';
import assert from 'node:assert/strict';
import { codesConflict, detailsConflict, finishOf, namesAgree, twinEvidence, twinPairs } from './product-twins.mjs';

test('names that are one tile', () => {
  for (const [a, b] of [
    ['Vancouver H/L V/VF', 'Vancouver Highlighter V/VF'],
    ['Avon Marfil', 'Avon Marfil ( Endless)'],
    ['Fog Pearla', 'Fog Perla'],
    ['K 4044', 'K 4044 M'],
    ['6403', 'K 6403'],
    ['K-12351-C 300x1200mm', 'K- 12351'],
    ['Lady Gudiva Silver Matt', 'Lady Gudiva Silver'],
    ['Lumen Grigio 3 PC', 'Lumen Grigio'],
    ['LUMEN GRIGIO 600X1200 MM PRM (3PCS)', 'Lumen Grigio'],
    ['K 40614 J', 'K40614'],
    ['Tessa Bainca', 'Tessa Bianca'],
  ]) assert.ok(namesAgree(a, b), `${a} / ${b}`);
});

test('names that are not', () => {
  assert.ok(!namesAgree('K 6212', 'K 6213'), 'other code');
  assert.ok(!namesAgree('K 4410 PC', 'K 4411 PC'), 'a tile number before PC is still the code');
  assert.ok(!namesAgree('Tessa Gris', 'Tessa Grey'), 'gris / grey');
  assert.ok(!namesAgree('Tessa Green', 'Tessa Grey'), 'green / grey');
  assert.ok(!namesAgree('Corvane Decor', 'Colmane Decor'), 'two slips');
  assert.ok(!namesAgree('Silver Pine', 'Cape White Marble'), 'other design');
  assert.ok(!namesAgree('Fixura Type - I', 'Fixura Type - II') || codesConflict('Fixura Type - I', 'Fixura Type - II'));
});

test('a code on each side is a variant to check', () => {
  assert.ok(codesConflict('K-12604-J', 'K 12604 - KV2'));
  assert.ok(codesConflict('Coral Trapezio M/C', 'Coral Trapezio M/S'));
  assert.ok(!codesConflict('K 4044', 'K 4044 M'));
  assert.ok(!codesConflict('Coral Azul H/L', 'Coral Azul Highlighter'));
});

test('twinPairs: keep the stock, groups, one drop each, coincidences left out', () => {
  const item = (id, name, stock, made, extra = {}) => [id, { id, name, stock, created_at: made, is_active: true, unit_of_measure: 'box', pieces_per_box: 4, ...extra }];
  const items = new Map([
    item(1, 'Fog Pearla', 0, '2026-12-10'), item(2, 'Fog Perla', 137, '2026-06-12'),
    item(3, 'K-12351-C 300x1200mm', 0, '2026-12-10', { unit_of_measure: 'bag', pieces_per_box: null }), item(4, 'K- 12351', 79, '2026-05-24'),
    item(5, 'K-12604-J', 0, '2026-12-10', { pieces_per_box: 3 }), item(6, 'K 12604 - KV2', 537, '2026-06-26', { pieces_per_box: 3 }),
    item(7, 'Florence Bianco Carving', 0, '2026-12-10'), item(8, 'Florence Crema Carving', 160, '2026-05-21'),
    item(9, 'Rachel Mist', 0, '2026-12-10'), item(10, 'Rachela Mist', 36, '2026-08-13'), item(11, 'Rachele Mist', 1, '2026-05-14'),
    item(12, 'K 4060', 0, '2026-08-01'), item(13, 'K- 4060 U', 404, '2026-05-24'),
  ]);
  const pairs = twinPairs([
    { a: 1, b: 2, bills: 25, aBills: 25 },
    { a: 3, b: 4, bills: 20, aBills: 20 },
    { a: 5, b: 6, bills: 76, aBills: 76 },
    { a: 7, b: 8, bills: 1, aBills: 60 }, // same quantity by chance
    { a: 9, b: 10, bills: 14, aBills: 26 },
    { a: 9, b: 11, bills: 12, aBills: 26 }, // 9 already paired
    { a: 12, b: 13, bills: 36, aBills: 44 },
  ], items);
  const by = Object.fromEntries(pairs.map((p) => [p.dropId, [p.keepId, p.group]]));
  assert.deepEqual(by, { 1: [2, 'ready'], 3: [4, 'unit'], 5: [6, 'check'], 9: [10, 'ready'], 12: [13, 'ready'] });
  assert.equal(pairs[0].dropId, 5, 'strongest first');
});

test('twinEvidence: same quantity, Tally product not on the dispatch, dispatched product not another Tally line', () => {
  const tally = [
    { vid: 1, a: 10, qty: 13 }, { vid: 1, a: 20, qty: 5 },
    { vid: 2, a: 10, qty: 7 },
    { vid: 3, a: 10, qty: 4 }, // dispatched as itself
    { vid: 4, a: 10, qty: 9 }, // not dispatched by hand
  ];
  const hand = [
    { vid: 1, b: 11, qty: 13 }, { vid: 1, b: 20, qty: 5 },
    { vid: 2, b: 11, qty: 7 }, { vid: 2, b: 12, qty: 7 },
    { vid: 3, b: 10, qty: 4 },
  ];
  const by = Object.fromEntries(twinEvidence(tally, hand).map((e) => [`${e.a}-${e.b}`, [e.bills, e.aBills]]));
  assert.deepEqual(by, { '10-11': [2, 3], '10-12': [1, 3] });
});

test('matt vs polished or another size is a variant to check', () => {
  assert.equal(finishOf({ name: 'K 6604 - Matt', finish: 'Polished' }), 'polished'); // saved finish wins
  assert.equal(finishOf({ name: 'K-6604- Matt (L)' }), 'matt');
  assert.equal(finishOf({ name: 'Florence Carving' }), '');
  assert.deepEqual(detailsConflict({ name: 'K-6604- Matt (L)', size: '600x600' }, { name: 'K 6604 - Matt', finish: 'Polished', size: '600x600' }), ['finish']);
  assert.deepEqual(detailsConflict({ name: 'Cape White', size: '600x1200' }, { name: 'Cope White', size: '600x1208 mm' }), ['size']);
  assert.deepEqual(detailsConflict({ name: 'K 12672-POL-L' }, { name: 'K 12672 - PoL', finish: 'Polished', size: '600x1200' }), []);
  assert.deepEqual(detailsConflict({ name: 'K 40614 J', grade: 'Premium', brand: 'Acme' }, { name: 'K40614', grade: 'Commercial', brand: 'Orbit' }), ['grade', 'brand']);
  assert.deepEqual(detailsConflict({ name: 'K 40614 J', grade: 'Premium', brand: 'Acme' }, { name: 'K40614', grade: 'premium ', brand: 'ACME' }), []);
  const items = new Map([[1, { id: 1, name: 'Oslo Marfil Matt', unit_of_measure: 'box', stock: 0, created_at: '2026-12-10', is_active: true }],
    [2, { id: 2, name: 'Oslo Marfil Matt C+', finish: 'Polished', unit_of_measure: 'box', stock: 9, created_at: '2026-01-01', is_active: true }]]);
  const [p] = twinPairs([{ a: 1, b: 2, bills: 6, aBills: 6 }], items);
  assert.equal(p.group, 'check');
  assert.deepEqual(p.differs, ['finish']);
});

test("twinPairs: Tally's piece product and the box product of one tile pair up, box kept, not a unit fix", () => {
  const items = new Map([
    [1, { id: 1, name: 'K-12252-C 200x1200mm', unit_of_measure: 'bag', unit_label: 'pcs', stock: 0, created_at: '2026-12-10', is_active: true }],
    [2, { id: 2, name: 'K - 12252', unit_of_measure: 'box', pieces_per_box: 6, stock: 25, created_at: '2026-01-01', is_active: true }],
  ]);
  const [pair] = twinPairs([{ a: 1, b: 2, bills: 2, aBills: 2 }], items);
  assert.equal(pair.keepId, 2);
  assert.equal(pair.dropId, 1);
  assert.notEqual(pair.group, 'unit');
});
