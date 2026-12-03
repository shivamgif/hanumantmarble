import test from 'node:test';
import assert from 'node:assert/strict';
import { exclusiveRate } from './gst-invoice.mjs';
import { belowMinimum, unitRate } from './price-list.mjs';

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
