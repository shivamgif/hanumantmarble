import test from 'node:test';
import assert from 'node:assert/strict';
import { countLaterRows } from './tally-count-later.mjs';
import { parseBatches } from './tally-parse.mjs';

test('parseBatches: one row per godown, batches added up, zeros left out', () => {
  const xml = `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>
    <BATCH NAME="Primary Batch"><GODOWNNAME>Main Location</GODOWNNAME><CLOSINGBALANCE> 22 pcs</CLOSINGBALANCE></BATCH>
    <BATCH NAME="Lot 2"><GODOWNNAME>Main Location</GODOWNNAME><CLOSINGBALANCE> 3 pcs</CLOSINGBALANCE></BATCH>
    <BATCH NAME="Primary Batch"><GODOWNNAME>VRINDAVAN</GODOWNNAME><CLOSINGBALANCE>-1 pcs</CLOSINGBALANCE></BATCH>
    <BATCH NAME="Primary Batch"><GODOWNNAME>A &amp; B STORE</GODOWNNAME><CLOSINGBALANCE></CLOSINGBALANCE></BATCH>
  </COLLECTION></DATA></BODY></ENVELOPE>`;
  assert.deepEqual(parseBatches(xml), [
    { godown: 'Main Location', qty: 25, unit: 'pcs' },
    { godown: 'VRINDAVAN', qty: -1, unit: 'pcs' },
  ]);
});

test('countLaterRows: negatives only, with the likely reason', () => {
  const godowns = new Map([['MAIN', { locationId: 5, role: 'stock' }], ['BRANCH', { locationId: 6, role: 'stock' }], ['DISPLAY', { locationId: 5, role: 'display' }]]);
  const items = new Map([['TILE OLD NAME', 1], ['TILE NEW NAME', 1], ['BASIN', 2], ['TAP', 3], ['GLUE', 4]]);
  const lines = [
    { item: 'TILE OLD NAME', godown: 'MAIN', qty: -4, unit: 'box' },
    { item: 'TILE NEW NAME', godown: 'MAIN', qty: 30, unit: 'box' },
    { item: 'BASIN', godown: 'MAIN', qty: -1, unit: 'pcs' },
    { item: 'BASIN', godown: 'DISPLAY', qty: 2, unit: 'pcs' },
    { item: 'TAP', godown: 'BRANCH', qty: -2, unit: 'pcs' },
    { item: 'TAP', godown: 'MAIN', qty: 5, unit: 'pcs' },
    { item: 'GLUE', godown: 'BRANCH', qty: -3, unit: 'BAG' },
    { item: 'UNLINKED THING', godown: 'NEW GODOWN', qty: -1, unit: 'pcs' },
  ];
  assert.deepEqual(countLaterRows(lines, { godowns, items }).map((r) => [r.item, r.godown, r.itemId, r.locationId, r.hint]), [
    ['TILE OLD NAME', 'MAIN', 1, 5, 'renamed'],
    ['BASIN', 'MAIN', 2, 5, 'display'],
    ['TAP', 'BRANCH', 3, 6, 'other_godown'],
    ['GLUE', 'BRANCH', 4, 6, null],
    ['UNLINKED THING', 'NEW GODOWN', null, null, null],
  ]);
});
