import assert from 'node:assert/strict';
import test from 'node:test';
import { goalPercent, nextGoalStep } from '../app/stock/analytics/lib/streak.mjs';

test('a partial goal never displays completion early', () => {
  assert.equal(goalPercent(999.99, 1000), 99);
  assert.equal(goalPercent(1000, 1000), 100);
  assert.equal(goalPercent(1260, 1000), 126);
  assert.equal(goalPercent(1000, 0), 0);
  assert.equal(nextGoalStep(1000, 0), null);
  assert.equal(nextGoalStep(1260, 1000), null);
});

test('quarter milestones advance on the boundary and include net returns', () => {
  assert.deepEqual(nextGoalStep(-10, 1000), { percent: 25, amount: 260 });
  assert.deepEqual(nextGoalStep(250, 1000), { percent: 50, amount: 250 });
  assert.deepEqual(nextGoalStep(500.01, 1000), { percent: 75, amount: 249.99 });
  assert.deepEqual(nextGoalStep(999.99, 1000), { percent: 100, amount: 0.01 });
  assert.deepEqual(nextGoalStep(25, 100.01), { percent: 25, amount: 0.01 });
});
