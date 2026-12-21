import test from 'node:test';
import assert from 'node:assert/strict';
import { newlyStuck, stuckMessage, stuckThings } from './tally-attention.mjs';

const bill = (since, items, part_qty = []) => ({ since, items, part_qty });

test('one entry per thing to fix, with its bills and the first one\'s time', () => {
  const things = stuckThings(
    [bill('2026-12-19T06:00:00Z', ['TILE A']), bill('2026-12-13T06:00:00Z', ['TILE A', 'TILE B']), bill('2026-12-14T06:00:00Z', [], ['GLUE C'])],
    [{ name: 'PARTY D', bills: 5, since: '2026-12-12T06:00:00Z' }]
  );
  assert.deepEqual(things.map((t) => [t.kind, t.name, t.bills]), [['party', 'PARTY D', 5], ['item', 'TILE A', 2], ['qty', 'GLUE C', 1], ['item', 'TILE B', 1]]);
  assert.equal(things[1].since, '2026-12-13T06:00:00Z');
});

test('a thing is new only when its first waiting bill came after the last alert', () => {
  const things = stuckThings([bill('2026-12-13T06:00:00Z', ['TILE A']), bill('2026-12-19T06:00:00Z', ['TILE A', 'TILE B'])]);
  assert.deepEqual(newlyStuck(things, '2026-12-14T00:00:00Z').map((t) => t.name), ['TILE B']);
  assert.equal(newlyStuck(things, null).length, 2);
  assert.equal(newlyStuck(things, '2026-12-20T00:00:00Z').length, 0);
});

test('the message counts each kind and names three', () => {
  assert.equal(stuckMessage([]), '');
  assert.equal(stuckMessage(stuckThings([bill('2026-12-13T06:00:00Z', ['TILE  A'])])), 'Tally bills are waiting: 1 product to link (TILE A).');
  const four = stuckThings([bill('2026-12-13T06:00:00Z', ['A', 'B', 'C'])], [{ name: 'D', bills: 1, since: '2026-12-13T06:00:00Z' }]);
  assert.equal(stuckMessage(four), 'Tally bills are waiting: 3 products to link, 1 customer to link (A, B, C and 1 more).');
});
