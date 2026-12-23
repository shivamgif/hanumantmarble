// One product line of a purchase, dispatch or estimate form, read back for its
// folded summary: how much, for how much, and whether it is finished.
const num = (value) => Number(value) || 0;
const filled = (row, keys) => keys.every((key) => String(row?.[key] ?? '').trim() !== '');

const PURCHASE_NEEDS = {
  tile: ['itemName', 'brandName', 'divisionName', 'finish', 'grade', 'sizeWidthMm', 'sizeLengthMm', 'thicknessMm', 'piecesPerBox', 'hsnCode', 'orderedBoxes', 'costPerSqm'],
  bag: ['itemName', 'brandName', 'typeName', 'qtyBags', 'ratePerBag'],
  stone: ['itemName', 'brandName', 'typeName', 'qtySqft', 'ratePerSqft'],
};

/** Square metres in one box, or null until width, length and pieces are known. */
export function sqmPerBox(row) {
  const sqm = (num(row?.sizeWidthMm) / 1000) * (num(row?.sizeLengthMm) / 1000) * num(row?.piecesPerBox);
  return sqm > 0 ? sqm : null;
}

/** `totals` is in the shape of unitTotals (lib/tally-drafts.mjs). */
export function purchaseLine(kind, row) {
  const discount = num(row?.discountAmount);
  const done = (totals) => filled(row, PURCHASE_NEEDS[kind]) && Object.values(totals).some((n) => n > 0);
  if (kind === 'bag') {
    const totals = { bag: num(row?.qtyBags) };
    return { totals, amount: totals.bag * num(row?.ratePerBag) - discount, done: done(totals) };
  }
  if (kind === 'stone') {
    const totals = { sqft: num(row?.qtySqft) };
    return { totals, amount: totals.sqft * num(row?.ratePerSqft) - discount, done: done(totals) };
  }
  const totals = { box: num(row?.wholeQty), broken: num(row?.brokenQty) };
  return { totals, amount: (totals.box + totals.broken) * (sqmPerBox(row) || 0) * num(row?.costPerSqm) - discount, done: done(totals) };
}

/** A dispatch or estimate line. An estimate also needs its rate (`needsRate`). */
export function saleLine(row, { needsRate = false } = {}) {
  const totals = row?.itemCategory === 'stone' ? { sqft: num(row.qtySqft) }
    : row?.itemCategory === 'bag' ? { bag: num(row.qtyBags) }
      : { [row?.sellUnit === 'piece' ? 'piece' : 'box']: num(row?.loadedWholeQty), broken: num(row?.loadedBrokenQty) };
  const qty = Object.values(totals).reduce((sum, n) => sum + n, 0);
  const rate = num(row?.ratePerUnit);
  return { totals, amount: qty * rate, done: Boolean(row?.itemId) && qty > 0 && (!needsRate || rate > 0) };
}
