import test from 'node:test';
import assert from 'node:assert/strict';
import { purchaseLine, saleLine, sqmPerBox } from './form-lines.mjs';

const tile = { itemName: 'Test Beige', brandName: 'Brand', divisionName: 'Ceramic', finish: 'Matte', grade: 'Premium', sizeWidthMm: '600', sizeLengthMm: '1200', thicknessMm: '9', piecesPerBox: '2', hsnCode: '690721', orderedBoxes: '10', wholeQty: '9', brokenQty: '1', costPerSqm: '100', discountAmount: '44' };

test('a tile purchase is priced by square metre, less its discount', () => {
  assert.equal(sqmPerBox(tile), 1.44);
  const line = purchaseLine('tile', tile);
  assert.deepEqual(line.totals, { box: 9, broken: 1 });
  assert.equal(Math.round(line.amount), 1396);
  assert.equal(line.done, true);
});

test('a purchase line with a gap, or nothing received, is not finished', () => {
  assert.equal(purchaseLine('tile', { ...tile, finish: ' ' }).done, false);
  assert.equal(purchaseLine('tile', { ...tile, wholeQty: '', brokenQty: '0' }).done, false);
  assert.equal(purchaseLine('tile', {}).done, false);
  assert.equal(sqmPerBox({}), null);
});

test('bags and stone go by their own unit', () => {
  const base = { itemName: 'Grey', brandName: 'B', typeName: 'T' };
  assert.deepEqual(purchaseLine('bag', { ...base, qtyBags: '20', ratePerBag: '250' }), { totals: { bag: 20 }, amount: 5000, done: true });
  assert.deepEqual(purchaseLine('stone', { ...base, qtySqft: '100.5', ratePerSqft: '10' }), { totals: { sqft: 100.5 }, amount: 1005, done: true });
});

test('a dispatch line is finished without a rate, an estimate line is not', () => {
  const row = { itemCategory: 'tile', itemId: '1', sellUnit: 'piece', loadedWholeQty: '5', loadedBrokenQty: '', ratePerUnit: '' };
  assert.deepEqual(saleLine(row), { totals: { piece: 5, broken: 0 }, amount: 0, done: true });
  assert.equal(saleLine(row, { needsRate: true }).done, false);
  assert.equal(saleLine({ ...row, ratePerUnit: '40' }, { needsRate: true }).amount, 200);
  assert.equal(saleLine({ ...row, itemId: '' }).done, false);
  assert.equal(saleLine({ itemCategory: 'tile', itemId: '1', fromBroken: true, loadedWholeQty: '', loadedBrokenQty: '3' }).done, true);
});
