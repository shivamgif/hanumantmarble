import test from 'node:test';
import assert from 'node:assert/strict';
import { changeMoves, issuePlan, tallyLoadLines } from './tally-drafts.mjs';

const line = (itemId, qty, locationId, extra = {}) => ({ tallyItem: `ITEM ${itemId}`, qty, unit: 'box', rate: 100, locationId, role: 'stock', itemId, unitOfMeasure: 'box', ...extra });
const LOAD = 1, BRANCH = 2;
const lines = [line(10, 30, LOAD), line(11, 6, BRANCH), line(11, 2, null, { role: 'broken' })];
const handled = new Set([LOAD, BRANCH]);
const following = new Set([BRANCH]);
const box = (itemId, qty) => ({ itemId, itemCategory: 'tile', sellUnit: 'box', loadedWholeQty: qty, loadedBrokenQty: 0, qtyBags: 0, qtySqft: 0, fromBroken: false, ratePerUnit: 100 });

test('a new sale: the following godown issues its part; Brakage goes with the first handled godown', () => {
  const by = tallyLoadLines(lines, handled);
  assert.deepEqual(by.get(LOAD).rows.map((r) => [r.itemId, r.loadedWholeQty, r.loadedBrokenQty]), [[10, 30, 0], [11, 0, 2]]);
  const plan = issuePlan({ eligible: true, byLocation: by, following });
  assert.deepEqual(plan.map((s) => [s.action, s.locationId, s.rows.map((r) => [r.itemId, r.loadedWholeQty])]), [['issue', BRANCH, [[11, 6]]]]);
});

test('already issued, not eligible, or waiting: nothing moves', () => {
  const by = tallyLoadLines(lines, handled);
  assert.deepEqual(issuePlan({ eligible: true, byLocation: by, following, dispatches: [{ locationId: BRANCH, createdBy: 'tally-issue', status: 'dispatched', approvalStatus: 'approved', rows: [] }] }), []);
  assert.deepEqual(issuePlan({ eligible: false, byLocation: by, following }), []);
  const waiting = tallyLoadLines([line(10, 30, LOAD), line(null, 4, BRANCH)], handled);
  assert.deepEqual(issuePlan({ eligible: true, byLocation: waiting, following }).map((s) => s.action), ['wait']);
});

test('a truck typed by hand that took the branch part too: the issue takes only the rest', () => {
  const by = tallyLoadLines(lines, handled);
  // The Adhar Khera truck carried its own 30 + 4 of the branch's 6.
  const plan = issuePlan({ eligible: true, byLocation: by, following, dispatches: [
    { locationId: LOAD, createdBy: 'staff', status: 'dispatched', approvalStatus: 'approved', rows: [box(10, 30), box(11, 4)] },
  ] });
  assert.deepEqual(plan[0].rows.map((r) => [r.itemId, r.loadedWholeQty]), [[11, 2]]);
});

test('a Tally edit after issue moves only the difference', () => {
  const { out, back } = changeMoves([box(11, 8), box(12, 1)], [box(11, 6), box(13, 3)]);
  assert.deepEqual(out.map((r) => [r.itemId, r.loadedWholeQty]), [[11, 2], [12, 1]]);
  assert.deepEqual(back.map((r) => [r.itemId, r.loadedWholeQty]), [[13, 3]]);
  const gone = changeMoves([], [box(11, 6)]);
  assert.deepEqual([gone.out, gone.back.map((r) => r.loadedWholeQty)], [[], [6]]);
});
