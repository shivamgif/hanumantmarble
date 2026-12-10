import test from 'node:test';
import assert from 'node:assert/strict';
import { batchesOf } from './batches.mjs';

test('batchesOf: plain split', () => {
  assert.deepEqual(batchesOf([1, 2, 3, 4, 5], 2).map((b) => b.length), [2, 2, 1]);
  assert.deepEqual(batchesOf([], 20), []);
});

test('batchesOf: rows with the same key stay in one batch', () => {
  const rows = ['a', 'b', 'b', 'c', 'd', 'd', 'd', 'e'];
  const batches = batchesOf(rows, 2, (r) => r);
  assert.deepEqual(batches, [['a', 'b', 'b'], ['c', 'd', 'd', 'd'], ['e']]);
  assert.equal(batches.flat().length, rows.length);
});
