import test from 'node:test';
import assert from 'node:assert/strict';
import { matchDispatches } from './tally-match.mjs';

const sale = (id, number, date) => ({ id, kind: 'sale', number, date });
const vouchers = [
  sale(1, '12679', '2026-11-01'),
  sale(2, 'BHM/2383', '2026-11-30'),
  sale(3, 'AHM/1726', '2026-11-02'),
  { id: 4, kind: 'credit_note', number: '12680', date: '2026-11-02' },
  sale(5, '12680', '2026-11-03'),
  sale(6, '9', '2026-03-30'), // last year's 9
  sale(7, '9', '2026-04-02'), // this year's 9
  sale(8, '500', '2026-10-01'),
  sale(9, '500', '2026-10-04'), // number reused after a delete
];

test('exact, choose and none', () => {
  const r = matchDispatches([
    { id: 'a', invoiceNumber: '12679', date: '2026-11-05' },
    { id: 'b', invoiceNumber: 'bhm / 02383', date: '2026-12-02' },
    { id: 'c', invoiceNumber: '500', date: '2026-10-03' },
    { id: 'd', invoiceNumber: '777', date: '2026-10-03' },
    { id: 'e', invoiceNumber: '', date: '2026-10-03' },
  ], vouchers);
  assert.deepEqual(r.exact, [{ dispatchId: 'a', voucherId: 1 }, { dispatchId: 'b', voucherId: 2 }]);
  assert.deepEqual(r.choose, [{ dispatchId: 'c', voucherIds: [8, 9] }]);
  assert.deepEqual(r.none, ['d', 'e']);
});

test('series never mix: AHM/1726 is not 1726, BHM/2383 is not AHM/2383', () => {
  const r = matchDispatches([
    { id: 'a', invoiceNumber: '1726', date: '2026-11-02' },
    { id: 'b', invoiceNumber: 'AHM/2383', date: '2026-11-30' },
    { id: 'c', invoiceNumber: 'AHM-1726', date: '2026-11-02' },
  ], vouchers);
  assert.deepEqual(r.none, ['a', 'b']);
  assert.deepEqual(r.exact, [{ dispatchId: 'c', voucherId: 3 }]);
});

test('credit notes are never proposed, even with the same number', () => {
  const r = matchDispatches([{ id: 'a', invoiceNumber: '12680', date: '2026-11-02' }], vouchers);
  assert.deepEqual(r.exact, [{ dispatchId: 'a', voucherId: 5 }]);
});

test('7-day window and the financial year', () => {
  const r = matchDispatches([
    { id: 'late', invoiceNumber: '12679', date: '2026-11-09' },
    { id: 'edge', invoiceNumber: '12679', date: '2026-11-08' },
    { id: 'april', invoiceNumber: '9', date: '2026-04-03' },
    { id: 'march', invoiceNumber: '9', date: '2026-03-31' },
  ], vouchers);
  assert.deepEqual(r.none, ['late']);
  assert.deepEqual(r.exact, [
    { dispatchId: 'edge', voucherId: 1 },
    { dispatchId: 'april', voucherId: 7 },
    { dispatchId: 'march', voucherId: 6 },
  ]);
});
