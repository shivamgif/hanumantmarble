import test from 'node:test';
import assert from 'node:assert/strict';
import { countDifference, readCount, systemCount, tooManyLines, typedAmount } from './stock-count.mjs';
import { applyMove } from './location-stock.mjs';

// Approval: the difference lands on the godown balance as it is then.
const apply = (item, balance, diff) => applyMove(item, applyMove(item, balance, { qty: diff.main, pieces: true }), { qty: diff.broken, broken: true });

const tile = { sku: 'T1', unit_of_measure: 'box', pieces_per_box: 4, current_whole_qty: 10, current_piece_remainder: 1, current_broken_qty: 2 };
const bag = { sku: 'B1', unit_of_measure: 'bag', pieces_per_box: 1, current_whole_qty: 40 };
const stone = { sku: 'S1', unit_of_measure: 'sqft', current_sqft: '1000.250' };

test('loose pieces roll into boxes', () => {
  const counted = readCount(tile, { whole: '9', pieces: '3' }); // 39 pieces, the app says 41
  const diff = countDifference(tile, counted);
  assert.deepEqual(diff, { main: -2, broken: 0 });
  assert.deepEqual(apply(tile, { whole_qty: 10, piece_remainder: 1, broken_qty: 2 }, diff),
    { whole_qty: 9, piece_remainder: 3, broken_qty: 2, broken_piece_remainder: 0, sqft: 0 });
});

test('a sale between the count and its approval is not undone', () => {
  const diff = countDifference(bag, readCount(bag, { whole: '38' }));
  assert.equal(apply(bag, { whole_qty: 30 }, diff).whole_qty, 28);
});

test('only what was typed changes', () => {
  const diff = countDifference(tile, readCount(tile, { broken: '5' }));
  assert.deepEqual(diff, { main: 0, broken: 3 });
  assert.equal(readCount(tile, { whole: ' ' }), null);
  assert.deepEqual(systemCount(bag), { whole: 40 });
});

test('stone counts in square feet', () => {
  const diff = countDifference(stone, readCount(stone, { sqft: '990.5' }));
  assert.equal(diff.main, -9.75);
  assert.equal(apply(stone, { sqft: '1000.250' }, diff).sqft, 990.5);
});

test('bad figures and impossible results are refused', () => {
  assert.throws(() => readCount(tile, { whole: '-1' }));
  assert.throws(() => readCount(tile, { whole: '1.5' }));
  assert.throws(() => readCount(tile, { whole: 'ten' }));
  assert.throws(() => apply(bag, { whole_qty: 1 }, { main: -2, broken: 0 }), (error) => error.have === 1);
});

test('a move reads like a count: boxes and loose pieces in pieces, broken in boxes', () => {
  assert.deepEqual(typedAmount(tile, { whole: '2', pieces: '1', broken: '3' }), { main: 9, broken: 3 });
  assert.deepEqual(typedAmount(stone, { sqft: '12.5' }), { main: 12.5, broken: 0 });
  assert.equal(typedAmount(bag, {}), null);
});

test('a list over the limit is refused whole', () => {
  assert.equal(tooManyLines('move', Array(500)), null);
  assert.match(tooManyLines('move', Array(501)), /501 products .* Clear 1 /);
  assert.equal(tooManyLines('count', undefined), null);
});
