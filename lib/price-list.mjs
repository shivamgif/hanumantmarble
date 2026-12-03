// The price list: rates with GST included, per box, bag or square foot. Pure;
// tested by lib/price-list.test.mjs.
import { inclusiveRate, isCharge } from './gst-invoice.mjs';

/** A listed rate in the unit being sold: a piece costs its share of the box. */
export function unitRate(listed, sellUnit, piecesPerBox) {
  const rate = Number(listed) || 0;
  return sellUnit === 'piece' && Number(piecesPerBox) > 1 ? Math.round((rate / Number(piecesPerBox)) * 100) / 100 : rate;
}

/** Estimate lines priced under their item's minimum. `stock`: rows with id, min_rate, pieces_per_box. */
export function belowMinimum(items, stock) {
  const byId = new Map(stock.map((row) => [String(row.id), row]));
  return items.filter((item) => !isCharge(item)).flatMap((item) => {
    const row = byId.get(String(item.itemId));
    const min = unitRate(row?.min_rate, item.sellUnit, row?.pieces_per_box);
    const rate = inclusiveRate(item.ratePerUnit, item.gstRate);
    return min > 0 && rate < min ? [{ label: item.itemLabel, rate, min }] : [];
  });
}

// Whole rupees, except goods under ₹100 (stone by the square foot).
const neat = (n) => (n < 100 ? Math.round(n * 100) / 100 : Math.round(n));

/** Purchase price before GST → the rates to sell at, GST included. Null when there is no price. */
export function markUp(cost, gstRate, { list, min }) {
  const paid = Number(cost) * (1 + Number(gstRate) / 100);
  return paid > 0 ? { list: neat(paid * (1 + list / 100)), min: neat(paid * (1 + min / 100)) } : null;
}

/** More than double or under half of the current rate: likelier a slip in the purchase than a real price. */
export const isDoubtfulRate = (current, next) => Number(current) > 0 && (next > current * 2 || next < current / 2);
