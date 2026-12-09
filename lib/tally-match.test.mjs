import test from 'node:test';
import assert from 'node:assert/strict';
import { matchDispatches, namesAgree } from './tally-match.mjs';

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
  assert.deepEqual(r.exact, [{ dispatchId: 'c', voucherId: 3 }]);
  // Never linked as exact: only suggested, for a person to confirm.
  assert.deepEqual(r.suggest, [
    { dispatchId: 'a', voucherIds: [3], why: 'prefix' },
    { dispatchId: 'b', voucherIds: [2], why: 'prefix' },
  ]);
  assert.deepEqual(r.none, []);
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
  assert.deepEqual(r.suggest, [{ dispatchId: 'late', voucherIds: [1], why: 'late' }]);
  assert.deepEqual(r.none, []);
  assert.deepEqual(r.exact, [
    { dispatchId: 'edge', voucherId: 1 },
    { dispatchId: 'april', voucherId: 7 },
    { dispatchId: 'march', voucherId: 6 },
  ]);
});

test('suggestions: prefix left off or wrong, loaded late; typing slips stay unmatched', () => {
  const vs = [
    sale(1, 'BHM/297', '2026-04-27'),
    sale(2, 'AHM/297', '2026-05-04'),
    sale(3, '12646', '2026-10-19'),
    sale(4, 'BHM/2189', '2026-11-03'),
    sale(5, 'AHM/1059', '2026-08-11'),
    sale(6, '13347', '2026-11-16'),
    sale(7, '10008', '2026-09-27'),
  ];
  const r = matchDispatches([
    { id: 'prefix-off', invoiceNumber: '297', date: '2026-04-27' },
    { id: 'wrong-prefix', invoiceNumber: 'AHM/2189', date: '2026-11-03' },
    { id: 'late', invoiceNumber: '12646', date: '2026-10-31' },
    { id: 'late-30', invoiceNumber: '10008', date: '2026-10-27' },
    { id: 'slip', invoiceNumber: 'AHM/10059', date: '2026-08-11' },
    { id: 'invoice-after', invoiceNumber: '13347', date: '2026-10-26' },
    { id: 'too-late', invoiceNumber: '12646', date: '2026-11-20' },
  ], vs);
  assert.deepEqual(r.exact, []);
  assert.deepEqual(r.suggest, [
    { dispatchId: 'prefix-off', voucherIds: [1, 2], why: 'prefix' },
    { dispatchId: 'wrong-prefix', voucherIds: [4], why: 'prefix' },
    { dispatchId: 'late', voucherIds: [3], why: 'late' },
    { dispatchId: 'late-30', voucherIds: [7], why: 'late' },
  ]);
  assert.deepEqual(r.none, ['slip', 'invoice-after', 'too-late']);
});

test('namesAgree: same buyer written differently, and different buyers (invented names)', () => {
  const same = [
    ['P Q R', 'P.Q.R.        SECTOR 9'],
    ['A N Verma', 'A.N.VERMA     SECTOR 5'],
    ['M/S Bright Metal Works', 'M/S      BRIGHT METAL WORKS'],
    ['Pradip Rawat', 'PRADEEP RAWAT'],
    ['V K Chouhan', 'V K CHAUHAN'],
    ['Goodfood', 'GOODFOODS'],
    ['T R Constrution', 'T.R CONSTRUCTION'],
    ['QWE Traders Pvt Ltd', 'QWE TRADERS PRIVATE LIMITED'],
    ['P G Construction Company', 'NEW   P.G. CONSTRUCTION COMPANY'],
    ['Hari Ji', 'HARI JI'],
    ['Dr Nasirudin', 'DR.  NASIRUDDIN   SECTOR 9'],
  ];
  for (const [app, tally] of same) assert.equal(namesAgree(app, tally), true, `${app} / ${tally}`);
  const different = [
    ['Kiran Tiles', 'NEELAM VERMA'],
    ['Rohit Gupta', 'MOHIT YADAV    SECTOR 2'],
    ['Vivek Kumar Singh', 'VIKAS SINGH'],
    ['M/S Zeta Logistics', 'M/S RAJ KUMAR MITTAL'],
    ['', 'ANYONE'],
  ];
  for (const [app, tally] of different) assert.equal(namesAgree(app, tally), false, `${app} / ${tally}`);
});
