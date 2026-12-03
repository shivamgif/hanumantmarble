import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDifference, countDifference, readCount, systemCount } from './stock-count.mjs';

const tile = { sku: 'T1', unit_of_measure: 'box', pieces_per_box: 4, current_whole_qty: 10, current_piece_remainder: 1, current_broken_qty: 2 };
const bag = { sku: 'B1', unit_of_measure: 'bag', pieces_per_box: 1, current_whole_qty: 40 };
const stone = { sku: 'S1', unit_of_measure: 'sqft', current_sqft: '1000.250' };

test('loose pieces roll into boxes', () => {
  const counted = readCount(tile, { whole: '9', pieces: '3' }); // 39 pieces, the app says 41
  const diff = countDifference(tile, counted);
  assert.deepEqual(diff, { main: -2, broken: 0 });
  assert.deepEqual(applyDifference(tile, diff), {
    columns: { current_whole_qty: 9, current_piece_remainder: 3, current_broken_qty: 2 }, units: -0.5,
  });
});

test('a sale between the count and its approval is not undone', () => {
  const diff = countDifference(bag, readCount(bag, { whole: '38' }));
  assert.equal(applyDifference({ ...bag, current_whole_qty: 30 }, diff).columns.current_whole_qty, 28);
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
  assert.equal(applyDifference(stone, diff).columns.current_sqft, 990.5);
});

test('bad figures and impossible results are refused', () => {
  assert.throws(() => readCount(tile, { whole: '-1' }));
  assert.throws(() => readCount(tile, { whole: '1.5' }));
  assert.throws(() => readCount(tile, { whole: 'ten' }));
  assert.throws(() => applyDifference({ ...bag, current_whole_qty: 1 }, { main: -2, broken: 0 }), /below zero/);
});
