import assert from 'node:assert/strict';
import test from 'node:test';
import { rankAmong } from './stock-analytics-sql.mjs';
import { deriveStreak, goalPercent, nextGoalStep } from '../app/stock/analytics/lib/streak.mjs';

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

test('rank handles shared first place and small gaps without exposing the team', () => {
  const team = [
    { id: 1, goal: 100, actual: 50, name: 'One' },
    { id: 2, goal: 200, actual: 100, name: 'Two' },
    { id: 3, goal: 100, actual: 49.99, name: 'Three' },
  ];
  assert.deepEqual(rankAmong(team, 2), {
    position: 1, total: 3, gapToNext: null, leadOverNext: 0, mostImproved: false,
  });
  assert.equal(rankAmong(team, 3).position, 3);
  assert.equal(rankAmong(team, 3).gapToNext, 1);
  assert.equal(rankAmong([team[0], team[2]], 1).leadOverNext, 0.01);
  assert.equal(rankAmong(team, 4), null);
});

test('weekly rest and holidays preserve a streak without a sale today', () => {
  const streak = deriveStreak(['2026-12-19'], '2026-12-21', { weeklyOffDow: 0, holidays: ['2026-12-21'] });
  assert.equal(streak.current, 1);
  assert.equal(streak.last7.at(-1).state, 'off');
  assert.equal(streak.activeToday, false);
});
