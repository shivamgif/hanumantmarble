import test from 'node:test';
import assert from 'node:assert/strict';
import { competitionPeriod, competitionQuery, competitionView } from './sales-competition.mjs';

const period = competitionPeriod('2026-12-18');
const sellers = [
  { id: '1', name: 'Private seller', goal: 31000, week_sales: 7000, month_sales: 41000, baseline: 30000, selling_days: 18, revived: 4, returning_buyers: 7 },
  { id: '2', name: 'Second seller', goal: 62000, week_sales: 14000, month_sales: 70000, baseline: 35000, selling_days: 16, shared: true },
  { id: '3', name: 'Viewer', goal: 31000, week_sales: 3500, month_sales: 20000, baseline: 0, selling_days: 18, best_sales: 6900, best_week: '2026-12-07' },
];

test('business week, leap day and prior award months use IST calendar boundaries', () => {
  assert.equal(period.monday, '2026-12-14');
  assert.equal(period.sunday, '2026-12-20');
  const leap = competitionPeriod('2024-03-03');
  assert.equal(leap.monday, '2024-02-26');
  assert.ok(Math.abs(leap.fraction - (4 / 29 + 3 / 31)) < 1e-12);
  assert.equal(competitionPeriod('2024-03-04').monday, '2024-03-04');
  const jan = competitionPeriod('2026-01-01');
  assert.equal(jan.monday, '2025-12-29');
  assert.equal(jan.awardsStart, '2025-12-01');
  assert.equal(jan.baselineStart, '2025-11-01');
});

test('different goals can tie, the next gap uses only the viewer’s target, team totals are weighted', () => {
  const result = competitionView(sellers, 3, period);
  assert.deepEqual(result.team, { percent: 87.5, reached: 2 });
  assert.deepEqual(result.personal, {
    target: 7000, sales: 3500, rank: 3, percent: 50, gap: 3500,
    best: { sales: 6900, week: '2026-12-07' },
  });
  assert.deepEqual(result.board, [
    { self: false, name: 'Second seller', percent: 100, rank: 1 },
    { self: true, name: null, percent: 50, rank: 3 },
  ]);
  assert.equal(competitionView(sellers, 1, period).personal.rank, 1);
  assert.equal(competitionView(sellers, 2, period).personal.gap, null);
});

test('private winners stay private, shared ties and personal awards are visible without raw scores or IDs', () => {
  const result = competitionView(sellers, 3, period);
  assert.deepEqual(result.awards, [
    { category: 'growth', winners: [{ self: false, name: 'Second seller' }] },
    { category: 'consistency', winners: [{ self: true, name: null }] },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /Private seller|14000|62000|41000|70000|"id"|baseline|customer_key/);
  const consent = sellers.map((row) => ({ ...row, shared: true }));
  const publicView = competitionView(consent, 3, period);
  assert.equal(publicView.awards.length, 5);
  assert.equal(publicView.awards[2].winners.length, 2);
  assert.doesNotMatch(JSON.stringify(competitionView(sellers.map((row) => ({ ...row, shared: 'false' })), 3, period)), /Second seller/);
});

test('small teams, missing goals, zero sales and returns do not invent wins', () => {
  assert.equal(competitionView(sellers, 404, period), null);
  const alone = competitionView([sellers[0]], 1, period);
  assert.equal(alone.personal.rank, null);
  assert.deepEqual(alone.awards, []);
  assert.equal(alone.team, null);
  const noGoal = competitionView([...sellers.slice(0, 2), { id: 3, goal: null, week_sales: 57000 }], 3, period);
  assert.equal(noGoal.personal.target, null);
  assert.equal(noGoal.personal.rank, null);
  assert.equal(noGoal.total, 2);
  assert.equal(noGoal.team, null);
  const quiet = competitionView(sellers.map(({id, goal}) => ({ id, goal, week_sales: id === '1' ? -350 : 0 })), 1, period);
  assert.equal(quiet.hasRankings, false);
  assert.equal(quiet.personal.percent, -5);
  assert.equal(quiet.team.reached, 0);
  assert.deepEqual(quiet.awards, []);
  assert.deepEqual(quiet.board, []);
});

test('query scopes active sellers and uses shared Tally and app sales rules', () => {
  const { params, text } = competitionQuery({ hasUserCanSell: true }, period, 17);
  assert.deepEqual(params, ['2026-12-18', '2026-12-14', '2026-12-01', '2026-11-01', '2026-10-01', 17]);
  assert.match(text, /u.status = 'active' AND u.can_view_dashboard/);
  assert.match(text, /u.can_sell = TRUE/);
  assert.match(text, /v.kind = 'credit_note' THEN -1/);
  assert.match(text, /NOT tv.lines_loaded/);
});
