import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMove, asItem, available, inventoryAt, describeQty, pickGodown, shortLines, splitPlan, unitName } from './location-stock.mjs';
import { systemCount } from './stock-count.mjs';
import { isOverStock } from './stock-piece-balance.js';

const tile = { sku: 'T1', unit_of_measure: 'box', pieces_per_box: 4 };
const bag = { sku: 'B1', unit_of_measure: 'bag', pieces_per_box: 10 };
const stone = { sku: 'S1', unit_of_measure: 'sqft' };
const pick = (row, ...keys) => Object.fromEntries(keys.map((key) => [key, row[key]]));

test('a piece sale opens a box', () => {
  const next = applyMove(tile, { whole_qty: 2, piece_remainder: 1 }, { qty: -5, pieces: true });
  assert.deepEqual(pick(next, 'whole_qty', 'piece_remainder'), { whole_qty: 1, piece_remainder: 0 });
});

test('returned pieces close a box', () => {
  const next = applyMove(tile, { whole_qty: 1, piece_remainder: 3 }, { qty: 3, pieces: true });
  assert.deepEqual(pick(next, 'whole_qty', 'piece_remainder'), { whole_qty: 2, piece_remainder: 2 });
});

test('loose pieces do not make a box sale', () => {
  assert.throws(() => applyMove(tile, { whole_qty: 0, piece_remainder: 3 }, { qty: -1 }), (error) => error.have === 0 && error.statusCode === 409);
});

test('bags count in bags whatever pieces_per_box says', () => {
  assert.equal(applyMove(bag, { whole_qty: 30 }, { qty: -12, pieces: true }).whole_qty, 18);
  assert.equal(unitName(bag, { pieces: true }), 'bags');
});

test('stone moves in square feet without drift', () => {
  assert.equal(applyMove(stone, { sqft: '100.250' }, { qty: -10.5 }).sqft, 89.75);
  assert.throws(() => applyMove(stone, { sqft: '1.000' }, { qty: -1.001 }), (error) => error.have === 1);
});

test('broken stock is its own pile', () => {
  const next = applyMove(tile, { whole_qty: 5, broken_qty: 1, broken_piece_remainder: 2 }, { qty: -5, pieces: true, broken: true });
  assert.deepEqual(pick(next, 'whole_qty', 'broken_qty', 'broken_piece_remainder'), { whole_qty: 5, broken_qty: 0, broken_piece_remainder: 1 });
  assert.equal(available(tile, next, { broken: true, pieces: true }), 1);
  assert.equal(unitName(tile, { broken: true, pieces: true }), 'broken pieces');
});

test('a missing godown row is empty', () => {
  assert.equal(available(tile, null, { pieces: true }), 0);
  assert.equal(applyMove(tile, null, { qty: 3 }).whole_qty, 3);
});

test('asItem lets the count and over-stock checks read one godown', () => {
  const item = asItem(tile, { whole_qty: 2, piece_remainder: 3, broken_qty: 1 });
  assert.deepEqual(systemCount(item), { whole: 2, pieces: 3, broken: 1 });
  assert.equal(isOverStock({ loadedWholeQty: 11, sellUnit: 'piece' }, item), false);
  assert.equal(isOverStock({ loadedWholeQty: 12, sellUnit: 'piece' }, item), true);
});

test('the opening split moves what is there and never makes stock', () => {
  const items = new Map([[1, { item: { ...tile, id: 1 }, balance: { whole_qty: 10, piece_remainder: 2, broken_qty: 1 } }]]);
  // 42 pieces + 1 broken box at Main Godown (id 9).
  const { moves, short } = splitPlan(items, [
    { itemId: 1, locationId: 9, main: 99, broken: 9 }, // the default godown's own figure: ignored
    { itemId: 1, locationId: 2, main: 30, broken: 0 },
    { itemId: 1, locationId: 3, main: 20, broken: 2 }, // only 12 pieces and 1 broken left
    { itemId: 7, locationId: 2, main: 5, broken: 0 }, // not an item here
  ], 9);
  assert.deepEqual(moves, [{ itemId: 1, locationId: 2, main: 30, broken: 0 }, { itemId: 1, locationId: 3, main: 12, broken: 1 }]);
  assert.deepEqual(short, [{ itemId: 1, locationId: 3, wanted: { main: 20, broken: 2 }, got: { main: 12, broken: 1 } }]);
});

test('the split keeps stone to three decimals', () => {
  const items = new Map([[5, { item: { ...stone, id: 5 }, balance: { sqft: '10.300' } }]]);
  const { moves, short } = splitPlan(items, [{ itemId: 5, locationId: 2, main: 4.1, broken: 0 }, { itemId: 5, locationId: 3, main: 7, broken: 0 }], 9);
  assert.deepEqual(moves.map((m) => m.main), [4.1, 6.2]);
  assert.equal(short.length, 1);
});

test('quantities read as boxes and pieces', () => {
  assert.equal(describeQty(tile, 41, { pieces: true }), '10 boxes 1 pcs');
  assert.equal(describeQty(tile, 2, { broken: true }), '2 broken boxes');
  assert.equal(describeQty(tile, 3, { pieces: true }), '3 pcs');
  assert.equal(describeQty(stone, 12.5), '12.5 sqft');
  assert.equal(describeQty(bag, 4, { pieces: true }), '4 bags');
});

test('forms start at the own godown unless an item is not there', () => {
  const at = (stock) => ({ by_location: stock });
  const ids = [39, 50, 60];
  assert.equal(pickGodown(39, ids, [at({ 39: [5, 0, 0, 0, 0] })]), 39);
  assert.equal(pickGodown(39, ids, [at({ 50: [0, 3, 0, 0, 0] })]), 50, 'loose pieces count');
  assert.equal(pickGodown(39, ids, [at({ 39: [1, 0, 0, 0, 0] }), at({ 50: [2, 0, 0, 0, 0] }), at({ 50: [0, 0, 0, 0, 9.5] })]), 50, 'most of the items');
  assert.equal(pickGodown(39, ids, [at({ 39: [1, 0, 0, 0, 0] }), at({ 50: [2, 0, 0, 0, 0] })]), 39, 'a tie stays');
  assert.equal(pickGodown(39, ids, [at({})]), 39, 'nowhere: stays');
  assert.equal(pickGodown(39, ids, []), 39);
});

test('the browse filter never hides products in an editor or changes their original balances', () => {
  const rows = [{ ...tile, by_location: { 1: [2], 2: [4] }, current_whole_qty: 6 }, bag];
  assert.equal(inventoryAt(rows, '1', null).length, 1);
  assert.equal(inventoryAt(rows, '1', null)[0].current_whole_qty, 2);
  for (const mode of ['count', 'move', 'rates', 'sheets']) assert.equal(inventoryAt(rows, '1', mode), rows);
  assert.equal(rows[0].current_whole_qty, 6);
});

test('short lines: what the godown lacks, two lines of an item counted together', () => {
  const line = (item, over) => ({ item_id: item.sku, name: item.sku, ...item, sell_unit: 'box', loaded_whole_qty: 0, loaded_broken_qty: 0, qty_sqft: 0, balance: null, ...over });
  const two = { whole_qty: 2, piece_remainder: 1 };
  assert.deepEqual(shortLines([line(tile, { loaded_whole_qty: 2, balance: two })]), []);
  assert.deepEqual(shortLines([line(tile, { loaded_whole_qty: 1, balance: two }), line(tile, { loaded_whole_qty: 2, balance: two })]), [{ name: 'T1', have: '2 boxes', need: '3 boxes' }]);
  assert.deepEqual(shortLines([line(tile, { sell_unit: 'piece', loaded_whole_qty: 9, balance: two })]), []);
  assert.deepEqual(shortLines([line(tile, { loaded_broken_qty: 1, balance: two })]), [{ name: 'T1', have: '0 broken boxes', need: '1 broken boxes' }]);
  // pg sends numerics as text; a product never stocked has no balance row.
  assert.deepEqual(shortLines([line(stone, { sell_unit: 'sqft', qty_sqft: '13.750' })]), [{ name: 'S1', have: '0 sqft', need: '13.75 sqft' }]);
  assert.deepEqual(shortLines([line(bag, { sell_unit: 'bag', loaded_whole_qty: 2, balance: { whole_qty: 2 } })]), []);
});
