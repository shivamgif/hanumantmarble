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
