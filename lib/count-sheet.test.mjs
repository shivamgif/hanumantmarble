import test from 'node:test';
import assert from 'node:assert/strict';
import { asItem } from './location-stock.mjs';
import { countClash, countMove, sheetCount, sheetDifferences, sheetMark } from './count-sheet.mjs';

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

test('countClash: a count saved since the screen loaded is never replaced unseen', () => {
  const line = { item_id: 1, counted: { whole: 5, pieces: 0 }, counted_at: '2026-01-05T10:00:00.123Z' };
  assert.equal(countClash(null, null, { whole: 9 }), false); // nobody counted it
  assert.equal(countClash(line, line.counted_at, { whole: 9, pieces: 0 }), false); // a correction of what is shown
  assert.equal(countClash(line, new Date(line.counted_at), { whole: 9 }), false);
  assert.equal(countClash(line, null, { whole: 9, pieces: 0 }), true); // a colleague got there first
  assert.equal(countClash(line, '2026-01-05T09:00:00.000Z', null), true); // clearing it too
  assert.equal(countClash(line, null, { whole: 5, pieces: 0 }), false); // same figures, or a retry after a lost reply
  assert.equal(countClash(line, undefined, { whole: 9 }), false); // an older screen
});

test('sheetMark changes when a count is added, changed or cleared', () => {
  const a = { counted_at: '2026-01-05T10:00:00Z' };
  const b = { counted_at: '2026-01-05T11:00:00Z' };
  const marks = [[], [a], [b], [a, b]].map(sheetMark);
  assert.equal(new Set(marks).size, 4);
  assert.equal(sheetMark([b, a]), sheetMark([a, b]));
  assert.equal(sheetMark([{ counted_at: new Date(a.counted_at) }]), sheetMark([a])); // the server's Date, the screen's text
});
