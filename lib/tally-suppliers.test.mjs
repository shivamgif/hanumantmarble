import test from 'node:test';
import assert from 'node:assert/strict';
import { proposeSupplier, supplierFills, supplierKey } from './tally-suppliers.mjs';

const A = '09AAACK1234A1Z0', B = '09AAACK1234B1Z0';
const suppliers = [
  { id: 1, name: 'Sunrise Ceramics', gst_number: A, address: '' },
  { id: 2, name: 'Blue Stone Traders', gst_number: null, address: 'Agra' },
];

test('names compare without M/s, Pvt, Ltd and punctuation', () => {
  assert.equal(supplierKey('M/S SUNRISE CERAMICS PVT. LTD.'), supplierKey('Sunrise Ceramics'));
});

test('GSTIN first, then the name; a name with another GSTIN is checked', () => {
  assert.deepEqual(proposeSupplier({ ledger: 'SUNRISE TILES WORKS', gstin: A }, suppliers), { state: 'match', id: 1 });
  assert.deepEqual(proposeSupplier({ ledger: 'BLUE STONE TRADERS', gstin: B }, suppliers), { state: 'match', id: 2 });
  assert.equal(proposeSupplier({ ledger: 'M/S SUNRISE CERAMICS LTD', gstin: B }, suppliers).state, 'check');
});

test('no match: a new supplier from Tally, tidied', () => {
  assert.deepEqual(proposeSupplier({ ledger: 'GREEN VALLEY ADHESIVES', gstin: B, addressLines: ['PLOT 4, UDYOG NAGAR'] }, suppliers),
    { state: 'create', fields: { name: 'Green Valley Adhesives', gstin: B, address: 'Plot 4, Udyog Nagar' } });
});

test('linking fills only what the supplier lacks', () => {
  assert.deepEqual(supplierFills(suppliers[1], { gstin: B, addressLines: ['Kanpur'] }), { gstin: B });
  assert.deepEqual(supplierFills(suppliers[0], { gstin: B, addressLines: ['Kanpur'] }), { address: 'Kanpur' });
});
