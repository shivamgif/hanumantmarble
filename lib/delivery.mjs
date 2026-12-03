// What an invoice still has to send, when it leaves on several trucks. Pure;
// tested by lib/delivery.test.mjs. `sent` comes from the live dispatches
// (lib/sales-invoices.js): [{ itemId, piece, qty }].
import { isCharge, lineQty } from './gst-invoice.mjs';

const round3 = (n) => Math.round(n * 1000) / 1000;
const key = (row) => `${Number(row.itemId)}|${row.piece ?? row.sellUnit === 'piece'}`;
// Dispatches keep rates to the paisa, invoices to four decimals.
const rate = (row) => Math.round((Number(row.ratePerUnit) || 0) * 100);

const withQty = (row, qty) => ({
  ...row,
  ...(row.itemCategory === 'stone' ? { qtySqft: qty } : row.itemCategory === 'bag' ? { qtyBags: qty } : { loadedWholeQty: qty }),
});

/** The invoice's goods lines with only the quantity still to send; finished lines drop out. */
export function leftToSend(invoiceItems, sent = []) {
  const gone = new Map();
  for (const row of sent || []) gone.set(key(row), (gone.get(key(row)) || 0) + Number(row.qty));
  const left = [];
  for (const item of (invoiceItems || []).filter((row) => !isCharge(row))) {
    const taken = Math.min(lineQty(item), gone.get(key(item)) || 0);
    gone.set(key(item), (gone.get(key(item)) || 0) - taken);
    const qty = round3(lineQty(item) - taken);
    if (qty > 0) left.push(withQty(item, qty));
  }
  return left;
}

/**
 * A truck may carry part of what is left: the same items, no more of them.
 * Broken stock is never billed, so it cannot leave on an invoice.
 */
export function fitsQuantity(left, dispatchItems) {
  const room = new Map();
  for (const row of left) room.set(key(row), (room.get(key(row)) || 0) + lineQty(row));
  if (!dispatchItems?.length) return false;
  return dispatchItems.every((row) => {
    if (row.fromBroken || Number(row.loadedBrokenQty) > 0) return false;
    const after = round3((room.get(key(row)) ?? -1) - lineQty(row));
    room.set(key(row), after);
    return lineQty(row) > 0 && after >= 0;
  });
}

/** fitsQuantity, and at the rates that were billed. */
export function dispatchFitsInvoice(left, dispatchItems) {
  const billed = new Set(left.map((row) => `${key(row)}|${rate(row)}`));
  return fitsQuantity(left, dispatchItems) && dispatchItems.every((row) => billed.has(`${key(row)}|${rate(row)}`));
}

/** Saved dispatch lines (joined with the item's unit_of_measure) in the form's row shape. */
export const shipmentLines = (rows) => rows.map((row) => ({
  itemId: row.item_id,
  itemCategory: row.unit_of_measure === 'sqft' ? 'stone' : row.unit_of_measure === 'bag' ? 'bag' : 'tile',
  sellUnit: row.sell_unit,
  loadedWholeQty: Number(row.loaded_whole_qty) || 0,
  loadedBrokenQty: Number(row.loaded_broken_qty) || 0,
  qtyBags: Number(row.loaded_whole_qty) || 0,
  qtySqft: Number(row.qty_sqft) || 0,
  ratePerUnit: Number(row.rate_per_unit) || 0,
}));
