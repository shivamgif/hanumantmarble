import test from 'node:test';
import assert from 'node:assert/strict';
import { leftToReceive, orderMessage, orderState } from './purchase-orders.mjs';

const items = [{ itemId: 1, sku: 'A', name: 'Ivory', kind: 'tile', qty: 100 }, { itemId: 2, sku: 'B', name: 'Kota', kind: 'tile', qty: 50 }];

test('short deliveries stay open; extra boxes do not go negative', () => {
  const received = [{ itemId: 1, qty: '60' }, { itemId: 2, qty: 55 }];
  assert.deepEqual(leftToReceive(items, received).map((i) => [i.itemId, i.qty]), [[1, 40]]);
  assert.equal(orderState({ status: 'ordered', items, received }), 'part');
  assert.equal(orderState({ status: 'ordered', items, received: [] }), 'ordered');
  assert.equal(orderState({ status: 'ordered', items, received: [{ itemId: 1, qty: 100 }, { itemId: 2, qty: 50 }] }), 'received');
  assert.equal(orderState({ status: 'received', items, received }), 'received');
  assert.equal(orderState({ status: 'cancelled', items, received: [] }), 'cancelled');
});

test('the message lists every item with its unit', () => {
  assert.equal(orderMessage({ po_number: 'PO-7', items, notes: '' }, 'Sharma Traders'), 'Order PO-7 from Sharma Traders\n1. Ivory (A): 100 boxes\n2. Kota (B): 50 boxes');
});
