import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMove } from './location-stock.mjs';
import { mergeAmounts, mergeRefusal } from './product-merge.mjs';

const tile = (over = {}) => ({ id: 1, name: 'Rivo Grey', unit_of_measure: 'box', pieces_per_box: 4, is_active: true, ...over });

test('mergeRefusal: same kind of product passes; anything that would miscount is refused', () => {
  assert.equal(mergeRefusal(tile(), tile({ id: 2 })), null);
  assert.match(mergeRefusal(tile(), tile()), /two different/);
  assert.match(mergeRefusal(tile(), tile({ id: 2, is_active: false })), /inactive/);
  assert.match(mergeRefusal(tile(), tile({ id: 2, unit_of_measure: 'bag' })), /counted in/);
  assert.match(mergeRefusal(tile(), tile({ id: 2, pieces_per_box: 3 })), /pieces a box/);
  assert.match(mergeRefusal(tile(), tile({ id: 2, showroom_whole_qty: 2 })), /showroom/);
  assert.equal(mergeRefusal(tile(), tile({ id: 2, showroom_whole_qty: 2 })).includes('Rivo Grey'), true);
  // Tally's piece product into the box product of the same tile; not the other way, not bags.
  const piece = tile({ id: 2, unit_of_measure: 'bag', pieces_per_box: null, unit_label: 'pcs' });
  assert.equal(mergeRefusal(tile(), piece), null);
  assert.match(mergeRefusal(piece, tile()), /counted in/);
  assert.match(mergeRefusal(tile(), { ...piece, unit_label: 'bag' }), /counted in/);
  assert.match(mergeRefusal(tile(), { ...piece, unit_label: null }), /counted in/);
  // Bags: pieces per box does not count.
  assert.equal(mergeRefusal(tile({ unit_of_measure: 'bag', pieces_per_box: 1 }), tile({ id: 2, unit_of_measure: 'bag', pieces_per_box: null })), null);
});

test('mergeAmounts: a piece product moves its pieces, which roll into the kept boxes', () => {
  const piece = tile({ id: 2, unit_of_measure: 'bag', pieces_per_box: null, unit_label: 'pcs' });
  const moves = mergeAmounts(piece, { whole_qty: 9, piece_remainder: 0, broken_qty: 0, broken_piece_remainder: 0 });
  assert.deepEqual(moves, [{ pieces: true, broken: false, qty: 9 }]);
  assert.deepEqual(applyMove(tile(), { whole_qty: 1, piece_remainder: 0, broken_qty: 0, broken_piece_remainder: 0 }, moves[0]),
    { whole_qty: 3, piece_remainder: 1, broken_qty: 0, broken_piece_remainder: 0, sqft: 0 });
});

test('mergeAmounts: loose and broken pieces carry over, and the kept balance rolls them into boxes', () => {
  const item = tile();
  const drop = { whole_qty: 10, piece_remainder: 3, broken_qty: 1, broken_piece_remainder: 2 };
  const moves = mergeAmounts(item, drop);
  assert.deepEqual(moves, [{ pieces: true, broken: false, qty: 43 }, { pieces: true, broken: true, qty: 6 }]);
  let keep = { whole_qty: 5, piece_remainder: 2, broken_qty: 0, broken_piece_remainder: 3 };
  let left = drop;
  for (const move of moves) {
    keep = applyMove(item, keep, move);
    left = applyMove(item, left, { ...move, qty: -move.qty });
  }
  assert.deepEqual([keep.whole_qty, keep.piece_remainder, keep.broken_qty, keep.broken_piece_remainder], [16, 1, 2, 1]);
  assert.deepEqual([left.whole_qty, left.piece_remainder, left.broken_qty, left.broken_piece_remainder], [0, 0, 0, 0]);
});

test('mergeAmounts: stone moves once, in sqft; an empty godown moves nothing', () => {
  assert.deepEqual(mergeAmounts(tile({ unit_of_measure: 'sqft' }), { sqft: '120.5' }), [{ pieces: false, broken: false, qty: 120.5 }]);
  assert.deepEqual(mergeAmounts(tile(), { whole_qty: 0 }), []);
});
