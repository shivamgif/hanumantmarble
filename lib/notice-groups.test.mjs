import test from 'node:test';
import assert from 'node:assert/strict';
import { groupNotices } from './notice-groups.mjs';

test('one row per task and day, each notice still there', () => {
  const at = (id, created_at, message_text) => ({ id, created_at, message_text });
  const days = groupNotices([
    at(6, '2026-12-18T09:00:00Z', 'New stock dispatch submitted: DSP-2 (Tally invoice BHM/21). Review and approve before issue.'),
    at(5, '2026-12-18T08:00:00Z', 'New stock purchase submitted: PUR-1. Review and approve to add to inventory.'),
    at(4, '2026-12-18T07:00:00Z', 'New stock dispatch submitted: DSP-1. Review and approve before issue.'),
    at(3, '2026-12-17T20:00:00Z', 'Today: 6 dispatches worth ₹1,000 before GST.'), // 01:30 on the 18th in India
    at(2, '2026-12-17T08:00:00Z', 'Dispatch DSP-0 approved.'),
    at(1, '2026-12-17T07:00:00Z', 'Stock purchase approved: PUR-0. New Stone inventory is available.'),
  ]);
  assert.deepEqual(days.map((d) => [d.day, d.rows.map((r) => [r.task, r.notices.map((n) => n.ref ?? n.id)])]), [
    ['18 Dec 2026', [['newDispatches', ['Tally invoice BHM/21', 'DSP-1']], ['newPurchases', ['PUR-1']], [null, [3]]]],
    ['17 Dec 2026', [['dispatchesApproved', ['DSP-0']], ['purchasesApproved', ['PUR-0']]]],
  ]);
  assert.deepEqual(groupNotices([]), []);
});
