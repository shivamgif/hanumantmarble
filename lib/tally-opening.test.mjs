import test from 'node:test';
import assert from 'node:assert/strict';
import { openingRows } from './tally-opening.mjs';

const items = new Map([
  ['TILE A 600X1200 (2PCS)', { id: 1, unit_of_measure: 'box', pieces_per_box: 2 }],
  ['TILE A OLD NAME', { id: 1, unit_of_measure: 'box', pieces_per_box: 2 }],
  ['GROUT 1KG', { id: 2, unit_of_measure: 'bag', pieces_per_box: null }],
  ['GRANITE BLACK', { id: 3, unit_of_measure: 'sqft', pieces_per_box: null }],
  ['BASIN WHITE', { id: 4, unit_of_measure: 'box', pieces_per_box: 1 }],
]);

test('boxes and pieces of one product (two Tally names) add up, as boxes + loose pieces', () => {
  const { rows } = openingRows([
    { item: 'TILE A 600X1200 (2PCS)', qty: 10, unit: 'box' },
    { item: 'TILE A OLD NAME', qty: 3, unit: 'pcs' },
  ], items);
  assert.deepEqual(rows, [{ itemId: 1, counted: { whole: 11, pieces: 1, broken: 0 } }]);
});

test('bags, stone and single-piece goods', () => {
  const { rows } = openingRows([
    { item: 'GROUT 1KG', qty: 40, unit: 'BAG' },
    { item: 'GRANITE BLACK', qty: 120.5, unit: 'SQF' },
    { item: 'BASIN WHITE', qty: 6, unit: 'pcs' },
  ], items);
  assert.deepEqual(rows, [
    { itemId: 2, counted: { whole: 40 } },
    { itemId: 3, counted: { sqft: 120.5 } },
    { itemId: 4, counted: { whole: 6, broken: 0 } },
  ]);
});

test('negatives and zeros are left out; unlinked and odd quantities are listed', () => {
  const out = openingRows([
    { item: 'TILE A 600X1200 (2PCS)', qty: -4, unit: 'box' },
    { item: 'GROUT 1KG', qty: 0, unit: 'BAG' },
    { item: 'NEW TAP', qty: 5, unit: 'pcs' },
    { item: 'NEW TAP', qty: 2, unit: 'pcs' },
    { item: 'TILE A OLD NAME', qty: 2.5, unit: 'box' },
    { item: 'GRANITE BLACK', qty: 3, unit: 'box' },
  ], items);
  assert.deepEqual(out.rows, []);
  assert.deepEqual(out.unlinked, ['NEW TAP']);
  assert.deepEqual(out.odd.map((o) => o.item), ['TILE A OLD NAME', 'GRANITE BLACK']);
});
