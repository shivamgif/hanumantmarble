import test from 'node:test';
import assert from 'node:assert/strict';
import { proposeGodown, proposeSalesman, proposeSeries } from './tally-links.mjs';

const locations = [
  { id: 1, name: 'Sunpur', type: 'warehouse' },
  { id: 2, name: 'Lake Road', type: 'showroom' },
];

test('godowns: same name, broken, display, the main location and new ones', () => {
  assert.deepEqual(proposeGodown('SUNPUR', locations), { role: 'stock', targetId: 1 });
  assert.deepEqual(proposeGodown('Brakage', locations), { role: 'broken' });
  assert.deepEqual(proposeGodown('Breakage', locations), { role: 'broken' });
  assert.deepEqual(proposeGodown('DISPLAY', locations), { role: 'display', targetId: 2 });
  assert.deepEqual(proposeGodown('Main Location', locations), { role: 'stock', create: 'Lake Road Store' });
  assert.deepEqual(proposeGodown('NEW  TOWN', locations), { role: 'stock', create: 'New Town' });
  // Two showrooms: the person picks.
  const two = [...locations, { id: 3, name: 'Hill Side', type: 'showroom' }];
  assert.deepEqual(proposeGodown('DISPLAY', two), { role: 'display' });
  assert.deepEqual(proposeGodown('Main Location', two), { role: 'stock', create: 'Main Store' });
  // A showroom is never a stock godown.
  assert.deepEqual(proposeGodown('LAKE ROAD', locations), { role: 'stock', create: 'Lake Road' });
});

test('series: plain → the showroom, named → the branch, prefix-only → the series numbered that way', () => {
  const withBranches = [...locations, { id: 4, name: 'Vrindavan', type: 'warehouse' }, { id: 5, name: 'Ahimamau', type: 'warehouse' }];
  const types = [
    { name: 'Sales', prefix: '' },
    { name: 'GST SALE BRINDAVAN', prefix: 'BHM/' },
    { name: 'GST SALE AHIMAMAU', prefix: 'AHM/' },
    { name: 'BHM CREDIT NOTE', prefix: '' },
    { name: 'AHM CREDIT NOTE', prefix: '' },
    { name: 'Credit Note', prefix: '' },
  ];
  const branch = (name) => proposeSeries(types.find((t) => t.name === name), types, withBranches);
  assert.equal(branch('Sales'), 2);
  assert.equal(branch('Credit Note'), 2);
  assert.equal(branch('GST SALE BRINDAVAN'), 4);
  assert.equal(branch('GST SALE AHIMAMAU'), 5);
  assert.equal(branch('BHM CREDIT NOTE'), 4);
  assert.equal(branch('AHM CREDIT NOTE'), 5);
  // The branch has no location yet.
  assert.equal(proposeSeries(types[1], types, locations), null);
});

test('salesman: by phone, then by name; never a guess between two', () => {
  const users = [
    { id: 10, name: 'Vikas Rana', phone: '+91 98111 22233' },
    { id: 11, name: 'Tarun Bedi', phone: '9822233344' },
    { id: 12, name: 'Tarun Malik', phone: null },
  ];
  assert.deepEqual(proposeSalesman('VIKAS KUMAR (9811122233 )', users), { targetId: 10, why: 'phone' });
  assert.deepEqual(proposeSalesman('TARUN BEDI', users), { targetId: 11, why: 'name' });
  assert.deepEqual(proposeSalesman('TARUN (9000000001)', users), { targetId: null });
  assert.deepEqual(proposeSalesman('NEERAJ SONI (9000000001)', users), { targetId: null });
});
