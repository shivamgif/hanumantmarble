import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOverStock } from './stock-piece-balance.js';

test('warns only when a row asks for more than is on hand', () => {
  const tile = { unit_of_measure: 'box', pieces_per_box: 4, current_whole_qty: 10, current_piece_remainder: 2, current_broken_qty: 1 };
  assert.equal(isOverStock({ loadedWholeQty: '10', sellUnit: 'box' }, tile), false);
  assert.equal(isOverStock({ loadedWholeQty: '11', sellUnit: 'box' }, tile), true);
  assert.equal(isOverStock({ loadedWholeQty: '42', sellUnit: 'piece' }, tile), false); // 10 × 4 + 2
  assert.equal(isOverStock({ loadedWholeQty: '43', sellUnit: 'piece' }, tile), true);
  assert.equal(isOverStock({ loadedBrokenQty: '2', fromBroken: true, sellUnit: 'box' }, tile), true);
  assert.equal(isOverStock({ qtyBags: '5' }, { unit_of_measure: 'bag', current_whole_qty: 5 }), false);
  assert.equal(isOverStock({ qtySqft: '400.5' }, { unit_of_measure: 'sqft', current_sqft: '400' }), true);
  assert.equal(isOverStock({ loadedWholeQty: '' }, tile), false);
  assert.equal(isOverStock({ loadedWholeQty: '99' }, undefined), false);
});
