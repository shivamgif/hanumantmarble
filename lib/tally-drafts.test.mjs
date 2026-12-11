import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftPlan, fitsTally, loadRow, sameRows, tallyLeft, tallyLoadLines } from './tally-drafts.mjs';

const YARD = 39;
const STORE = 423;
const loading = new Set([YARD]);
const line = (over) => ({ tallyItem: 'SAMPLE TILE 600X600', qty: 42, unit: 'box', rate: 512.7119, locationId: YARD, role: 'stock', itemId: 7, unitOfMeasure: 'box', ...over });

test('loadRow reads boxes, pieces, bags and stone', () => {
  assert.deepEqual(
    [loadRow(line({})), loadRow(line({ unit: 'pcs', qty: 6 })), loadRow(line({ unitOfMeasure: 'bag', unit: 'BAG', qty: 10 })), loadRow(line({ unitOfMeasure: 'sqft', unit: 'SQF', qty: 120.5 }))]
      .map((r) => [r.itemCategory, r.sellUnit, r.loadedWholeQty, r.qtyBags, r.qtySqft, r.ratePerUnit]),
    [['tile', 'box', 42, 0, 0, 512.71], ['tile', 'piece', 6, 0, 0, 512.71], ['bag', 'bag', 0, 10, 0, 512.71], ['stone', 'sqft', 0, 0, 120.5, 512.71]]
  );
  assert.equal(loadRow(line({ qty: 2.5 })), null); // half a box can't be counted
  assert.equal(loadRow(line({ qty: 0 })), null);
});

test('tallyLoadLines keeps loading godowns, sends Breakage with them, waits on unlinked items', () => {
  const out = tallyLoadLines([
    line({}),
    line({ qty: 8 }), // same item and rate: one row
    line({ locationId: STORE, qty: 5 }), // a store godown that does not load in the app
    line({ role: 'broken', locationId: null, qty: 3 }),
  ], loading);
  assert.deepEqual([...out.keys()], [YARD]);
  const { rows, waiting } = out.get(YARD);
  assert.deepEqual(waiting, []);
  assert.deepEqual(rows.map((r) => [r.loadedWholeQty, r.loadedBrokenQty, r.fromBroken]), [[50, 0, false], [0, 3, true]]);

  const unlinked = tallyLoadLines([line({}), line({ itemId: null, tallyItem: 'NEW BASIN' })], loading);
  assert.deepEqual(unlinked.get(YARD).waiting, ['NEW BASIN']);
  assert.equal(tallyLoadLines([line({ role: 'broken' })], loading).size, 0); // Breakage alone: nothing loads here
});

test('tallyLeft takes off what trucks carried, whole and broken apart', () => {
  const billed = tallyLoadLines([line({}), line({ role: 'broken', qty: 3 })], loading).get(YARD).rows;
  const sent = [{ ...billed[0], loadedWholeQty: 30 }];
  assert.deepEqual(tallyLeft(billed, sent).map((r) => [r.loadedWholeQty, r.loadedBrokenQty]), [[12, 0], [0, 3]]);
  assert.deepEqual(tallyLeft(billed, [...sent, { ...billed[0], loadedWholeQty: 12 }, billed[1]]), []);
});

test('fitsTally: part of what is left, at the billed rate, never more', () => {
  const left = tallyLoadLines([line({})], loading).get(YARD).rows;
  assert.equal(fitsTally(left, [{ ...left[0], loadedWholeQty: 30 }]), true);
  assert.equal(fitsTally(left, [{ ...left[0], loadedWholeQty: 43 }]), false);
  assert.equal(fitsTally(left, [{ ...left[0], ratePerUnit: 612.71 }]), false); // the typo the locked rate prevents
  assert.equal(fitsTally(left, [{ ...left[0], itemId: 8 }]), false);
  assert.equal(fitsTally(left, [{ ...left[0], loadedWholeQty: 0, loadedBrokenQty: 2, fromBroken: true }]), false); // broken wasn't billed
  assert.equal(fitsTally(left, []), false);
});

test('draftPlan makes, keeps, rebuilds and removes the To load item', () => {
  const byLocation = tallyLoadLines([line({})], loading);
  const rows = byLocation.get(YARD).rows;
  assert.deepEqual(draftPlan({ eligible: true, byLocation }), [{ action: 'create', locationId: YARD, rows }]);

  const open = { id: 1, locationId: YARD, approvalStatus: 'draft', status: 'draft', rows };
  assert.deepEqual(draftPlan({ eligible: true, byLocation, dispatches: [open] }), []); // the same push again

  // 30 of 42 sent for approval: the item now holds the other 12.
  const sent = { id: 2, locationId: YARD, approvalStatus: 'pending', status: 'submitted', rows: [{ ...rows[0], loadedWholeQty: 30 }] };
  const [rebuild] = draftPlan({ eligible: true, byLocation, dispatches: [open, sent] });
  assert.equal(rebuild.action, 'rebuild');
  assert.equal(rebuild.rows[0].loadedWholeQty, 12);

  // Rejected: the 30 come back to the item.
  assert.deepEqual(draftPlan({ eligible: true, byLocation, dispatches: [{ ...open, rows: rebuild.rows }, { ...sent, approvalStatus: 'rejected', status: 'cancelled' }] })[0].rows, rows);

  // All loaded, deleted in Tally, or closed by a manager: nothing to load.
  assert.deepEqual(draftPlan({ eligible: true, byLocation, dispatches: [{ ...sent, rows }] }), []);
  assert.deepEqual(draftPlan({ eligible: false, byLocation, dispatches: [open] }), [{ action: 'remove', locationId: YARD, draftId: 1 }]);
  assert.deepEqual(draftPlan({ eligible: true, byLocation, dispatches: [{ ...open, status: 'cancelled' }] }), []);
  assert.deepEqual(draftPlan({ eligible: true, byLocation, typedByHand: true }), []);
});

test('draftPlan: Tally edits rebuild an open item, other goods after loading leave it be', () => {
  const before = tallyLoadLines([line({})], loading);
  const after = tallyLoadLines([line({ qty: 40 })], loading);
  const open = { id: 1, locationId: YARD, approvalStatus: 'draft', status: 'draft', rows: before.get(YARD).rows };
  assert.deepEqual(draftPlan({ eligible: true, byLocation: after, dispatches: [open] })[0].rows[0].loadedWholeQty, 40);
  // Already all on a truck and Tally now bills less: no item; the dispatch shows as changed after loading.
  const loaded = { id: 2, locationId: YARD, approvalStatus: 'approved', status: 'dispatched', rows: before.get(YARD).rows };
  assert.deepEqual(draftPlan({ eligible: true, byLocation: after, dispatches: [loaded] }), []);
  assert.equal(sameRows(before.get(YARD).rows, after.get(YARD).rows), false);
});

test('two loading godowns get one item each', () => {
  const both = tallyLoadLines([line({}), line({ locationId: 424, itemId: 9, qty: 5 })], new Set([YARD, 424]));
  assert.deepEqual(draftPlan({ eligible: true, byLocation: both }).map((p) => [p.action, p.locationId]), [['create', YARD], ['create', 424]]);
});

test('unitTotals adds each unit apart', async () => {
  const { unitTotals } = await import('./tally-drafts.mjs');
  const rows = tallyLoadLines([line({}), line({ itemId: 8, unitOfMeasure: 'bag', unit: 'BAG', qty: 10 }), line({ role: 'broken', qty: 3 }), line({ itemId: 9, unit: 'pcs', qty: 6 })], loading).get(YARD).rows;
  assert.deepEqual(unitTotals(rows), { box: 42, piece: 6, bag: 10, sqft: 0, broken: 3 });
});
