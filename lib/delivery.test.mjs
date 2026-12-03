import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchFitsInvoice, fitsQuantity, leftToSend, shipmentLines } from './delivery.mjs';

const tile = { itemId: '7', itemCategory: 'tile', sellUnit: 'box', loadedWholeQty: 100, ratePerUnit: 847.4576 };
const stone = { itemId: '9', itemCategory: 'stone', sellUnit: 'sqft', qtySqft: 500.5, ratePerUnit: 40 };
const cartage = { itemCategory: 'charge', itemLabel: 'Cartage', ratePerUnit: 600 };
const invoice = [tile, stone, cartage];
const load = (over) => ({ itemId: 7, itemCategory: 'tile', sellUnit: 'box', loadedWholeQty: 40, ratePerUnit: 847.46, ...over });

test('nothing sent: everything but charges is left', () => {
  assert.deepEqual(leftToSend(invoice, []).map((r) => r.itemId), ['7', '9']);
});

test('two trucks: the second may take the rest and no more', () => {
  const left = leftToSend(invoice, [{ itemId: 7, piece: false, qty: '40' }, { itemId: 9, piece: false, qty: '500.5' }]);
  assert.deepEqual(left.map((r) => [r.itemId, r.loadedWholeQty]), [['7', 60]]);
  assert.equal(dispatchFitsInvoice(left, [load({ loadedWholeQty: 60 })]), true);
  assert.equal(dispatchFitsInvoice(left, [load({ loadedWholeQty: 61 })]), false);
  // Split over two rows of one truck, still too many.
  assert.equal(dispatchFitsInvoice(left, [load({ loadedWholeQty: 31 }), load({ loadedWholeQty: 30 })]), false);
});

test('all sent: nothing is left and nothing fits', () => {
  const left = leftToSend([tile], [{ itemId: 7, piece: false, qty: 100 }]);
  assert.deepEqual(left, []);
  assert.equal(fitsQuantity(left, [load()]), false);
});

test('other items, other units, other rates, broken or empty loads are refused', () => {
  const left = leftToSend(invoice, []);
  assert.equal(dispatchFitsInvoice(left, [load({ itemId: 8 })]), false);
  assert.equal(dispatchFitsInvoice(left, [load({ sellUnit: 'piece' })]), false);
  assert.equal(dispatchFitsInvoice(left, [load({ ratePerUnit: 800 })]), false);
  assert.equal(dispatchFitsInvoice(left, [load({ loadedBrokenQty: 1 })]), false);
  assert.equal(dispatchFitsInvoice(left, [load({ loadedWholeQty: 0 })]), false);
  assert.equal(dispatchFitsInvoice(left, []), false);
});

test('saved lines, whose rate is kept to the paisa, still match', () => {
  const rows = shipmentLines([
    { item_id: '7', unit_of_measure: 'box', sell_unit: 'box', loaded_whole_qty: 100, rate_per_unit: '847.46', qty_sqft: '0' },
    { item_id: '9', unit_of_measure: 'sqft', sell_unit: 'sqft', loaded_whole_qty: 0, rate_per_unit: '40.00', qty_sqft: '500.500' },
  ]);
  assert.equal(dispatchFitsInvoice(leftToSend(invoice, []), rows), true);
});
