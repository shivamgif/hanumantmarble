import test from 'node:test';
import assert from 'node:assert/strict';
import { goalTier } from '../app/stock/analytics/lib/streak.mjs';

test('goalTier: anything under the expected pace is behind, at or over it is not', () => {
  for (const pct of [0, 20, 55, 73.9]) assert.equal(goalTier(pct, 74).behind, true, `${pct}%`);
  for (const pct of [74, 90, 100]) assert.ok(!goalTier(pct, 74).behind, `${pct}%`);
});
