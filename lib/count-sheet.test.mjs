import test from 'node:test';
import assert from 'node:assert/strict';
import { asItem } from './location-stock.mjs';
import { countMove, sheetCount, sheetDifferences } from './count-sheet.mjs';

const tile = (id, balance = {}, over = {}) => asItem({ id, sku: `T-${id}`, name: `Tile ${id}`, unit_of_measure: 'box', pieces_per_box: 4, ...over }, balance);

test('sheetCount: blank is not counted; once anything is typed, the other boxes are 0', () => {
  const item = tile(1, { whole_qty: 10, piece_remainder: 2, broken_qty: 1 });
  assert.equal(sheetCount(item, {}), null);
  assert.equal(sheetCount(item, { whole: '  ' }), null);
  assert.deepEqual(sheetCount(item, { whole: '7' }), { whole: 7, pieces: 0, broken: 0 });
  assert.deepEqual(sheetCount(item, { whole: '0' }), { whole: 0, pieces: 0, broken: 0 });
  assert.deepEqual(sheetCount(tile(2, {}, { unit_of_measure: 'sqft' }), { sqft: '12.5' }), { sqft: 12.5 });
  assert.throws(() => sheetCount(item, { whole: '2.5' }), /Check the figures/);
});

test('sheetDifferences: only lines that differ; counted and matched are counted', () => {
  const items = [tile(1, { whole_qty: 10, piece_remainder: 2 }), tile(2, { whole_qty: 3 }), tile(3)];
  const { lines, counted, matched } = sheetDifferences(items, [
    { item_id: 2, counted: { whole: 3 }, counted_by_name: 'Asha' },
    { item_id: 1, counted: { whole: 9, pieces: 1 }, counted_by_name: 'Ravi' },
    { item_id: 3, counted: {} },
    { item_id: 99, counted: { whole: 1 } },
  ]);
  assert.equal(counted, 2);
  assert.equal(matched, 1);
  assert.deepEqual(lines.map((l) => [l.itemId, l.difference, l.countedBy]), [[1, { main: -5, broken: 0 }, 'Ravi']]);
});

test('countMove: an opening count adds to an empty godown; a shortfall throws', () => {
  const item = tile(1);
  const { next, moves } = countMove(item, null, { main: 43, broken: 2 });
  assert.deepEqual([next.whole_qty, next.piece_remainder, next.broken_qty], [10, 3, 2]);
  assert.deepEqual(moves, [{ qty: 43, broken: false }, { qty: 2, broken: true }]);
  assert.throws(() => countMove(item, { whole_qty: 1 }, { main: -5, broken: 0 }), (e) => e.have === 4);
});
