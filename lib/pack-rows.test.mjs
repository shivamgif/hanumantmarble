import test from 'node:test';
import assert from 'node:assert/strict';
import { packRows, unpackRows } from './pack-rows.mjs';

test('rows survive packing, JSON and unpacking', () => {
  const rows = [{ id: 1, name: 'Plain Grey', rate: null, by: { 3: [2, 0] } }, { id: 2, name: '', rate: '0', by: null }];
  assert.deepEqual(unpackRows(JSON.parse(JSON.stringify(packRows(rows)))), rows);
  assert.deepEqual(unpackRows(packRows([])), []);
  assert.equal(unpackRows(rows), rows);
  assert.equal(unpackRows(undefined), undefined);
});
