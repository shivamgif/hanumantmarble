import test from 'node:test';
import assert from 'node:assert/strict';
import { exclusiveRate } from './gst-invoice.mjs';
import { belowMinimum, isDoubtfulRate, markUp, unitRate } from './price-list.mjs';

const stock = [{ id: 5, min_rate: '1000.00', pieces_per_box: 4 }, { id: 6, min_rate: null, pieces_per_box: 1 }];
const line = (over) => ({ itemId: '5', itemCategory: 'tile', sellUnit: 'box', itemLabel: 'T', gstRate: 18, ratePerUnit: exclusiveRate(1000, 18), ...over });

test('a piece is priced as its share of the box', () => {
  assert.equal(unitRate('1000', 'piece', 4), 250);
  assert.equal(unitRate('1000', 'piece', 1), 1000);
  assert.equal(unitRate(null, 'box', 4), 0);
});

test('exactly the minimum is fine; a rupee under is not', () => {
  assert.deepEqual(belowMinimum([line()], stock), []);
  assert.deepEqual(belowMinimum([line({ ratePerUnit: exclusiveRate(999, 18) })], stock), [{ label: 'T', rate: 999, min: 1000 }]);
  assert.deepEqual(belowMinimum([line({ sellUnit: 'piece', ratePerUnit: exclusiveRate(250, 18) })], stock), []);
});

test('items without a minimum, and charges, are never flagged', () => {
  assert.deepEqual(belowMinimum([line({ itemId: '6', ratePerUnit: 1 }), { itemCategory: 'charge', ratePerUnit: 1, itemId: '' }], stock), []);
});

test('rates are marked up on the price paid, GST included', () => {
  assert.deepEqual(markUp(1000, 18, { list: 25, min: 15 }), { list: 1475, min: 1357 });
  assert.deepEqual(markUp(23.5, 5, { list: 25, min: 15 }), { list: 30.84, min: 28.38 });
  assert.equal(markUp(0, 18, { list: 25, min: 15 }), null);
  assert.equal(markUp(undefined, 18, { list: 25, min: 15 }), null);
});

test('a price that doubles or halves is doubted; a first price is not', () => {
  assert.equal(isDoubtfulRate('1500.00', 133), true);
  assert.equal(isDoubtfulRate('100', 201), true);
  assert.equal(isDoubtfulRate('100', 160), false);
  assert.equal(isDoubtfulRate(null, 500), false);
});
