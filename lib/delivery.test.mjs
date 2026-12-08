import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchFitsInvoice, editedLine, fitsQuantity, leftToSend, shipmentLines } from './delivery.mjs';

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

test('an edited line keeps its quantity by the item\'s own unit', () => {
  // Stone keeps its sqft (an edit used to save it as 0).
  assert.deepEqual(editedLine({ qtySqft: '120.4567', sellUnit: 'box' }, 'stone'),
    { itemCategory: 'stone', loadedWholeQty: 0, loadedBrokenQty: 0, qtyBags: 0, qtySqft: 120.457, sellUnit: 'sqft' });
  // A line sold from broken stock keeps its broken boxes.
  assert.deepEqual(editedLine({ loadedWholeQty: 0, loadedBrokenQty: '3', sellUnit: 'box' }, 'tile'),
    { itemCategory: 'tile', loadedWholeQty: 0, loadedBrokenQty: 3, qtyBags: 0, qtySqft: 0, sellUnit: 'box' });
  // Bags carry qtyBags.
  assert.deepEqual(editedLine({ qtyBags: 5, loadedWholeQty: 0 }, 'bag'),
    { itemCategory: 'bag', loadedWholeQty: 5, loadedBrokenQty: 0, qtyBags: 5, qtySqft: 0, sellUnit: 'bag' });
  assert.equal(editedLine({ loadedWholeQty: 7, sellUnit: 'piece' }, 'tile').sellUnit, 'piece');
  // A whole-and-broken line keeps both.
  assert.deepEqual([editedLine({ loadedWholeQty: 5, loadedBrokenQty: 2 }, 'tile')].map((l) => [l.loadedWholeQty, l.loadedBrokenQty]), [[5, 2]]);
});

test('the invoice check sees what the edit saves', () => {
  // The browser thinks tile (as the form sends it: qtyBags 0), the item is a bag:
  // the 50 typed is read as 50 bags, and 50 is what gets checked.
  const line = { itemId: 7, ...editedLine({ itemCategory: 'tile', loadedWholeQty: 50, qtyBags: 0, qtySqft: 0 }, 'bag'), ratePerUnit: 100 };
  assert.equal(editedLine({ loadedWholeQty: 30, qtySqft: 0 }, 'stone').qtySqft, 30);
  const left = [{ itemId: '7', itemCategory: 'bag', sellUnit: 'bag', qtyBags: 10, ratePerUnit: 100 }];
  assert.equal(dispatchFitsInvoice(left, [line]), false);
  assert.equal(dispatchFitsInvoice(left, [{ ...line, qtyBags: 10, loadedWholeQty: 10 }]), true);
});

test('an edited line with no quantity is refused, not saved as nothing', () => {
  const refused = (item, unit) => assert.throws(() => editedLine(item, unit), (error) => error.statusCode === 400);
  refused({ qtySqft: 0 }, 'stone');
  refused({ qtySqft: '-2' }, 'stone');
  refused({ qtyBags: '' }, 'bag');
  refused({ loadedWholeQty: 0, loadedBrokenQty: 0 }, 'tile');
  refused({ loadedWholeQty: 'abc' }, 'tile');
});
