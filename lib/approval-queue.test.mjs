import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalQueue } from './approval-queue.mjs';

const arrivals = [{ id: 5, created_at: '2026-12-22', supplier_name: 'Jo', truck_license_plate: 'RJ-77' }];
const dispatches = [{ id: 5, dispatch_date: '2026-12-21', invoice_date: '2026-12-23', customer_name: 'शिव' }, { id: 8 }];

test('orders by submission across both tables, preserving document dates and missing values', () => {
  const queue = approvalQueue(arrivals, dispatches);
  assert.deepEqual(queue.map((r) => r.key), ['dispatch-5', 'arrival-5', 'dispatch-8']);
  assert.equal(queue[0].date, '2026-12-23');
  assert.deepEqual(approvalQueue(arrivals, dispatches, '', true).map((r) => r.key), ['arrival-5', 'dispatch-5', 'dispatch-8']);
});

test('search includes both parties and vehicle numbers and handles empty queues', () => {
  for (const q of [' jo ', 'RJ-77', 'शिव']) assert.equal(approvalQueue(arrivals, dispatches, q).length, 1);
  assert.deepEqual(approvalQueue([], []), []);
});

test('a draft waits for approval from submission, not creation', () => {
  const draft = { ...dispatches[0], submitted_at: '2026-12-24' };
  assert.deepEqual(approvalQueue(arrivals, [draft]).map((row) => row.key), ['arrival-5', 'dispatch-5']);
});
