// Helpers for piece-aware stock balance arithmetic.
//
// Stock is stored as boxes (current_whole_qty) plus a sub-box piece
// counter (current_piece_remainder). When pieces_per_box (ppb) > 1
// and a sale is recorded with sell_unit='piece', the loaded quantity
// is interpreted as pieces and must roll over from whole boxes.
// The arithmetic that moves stock lives in lib/location-stock.mjs.

export function isPieceSale(sellUnit, piecesPerBox) {
  const ppb = Number(piecesPerBox || 0);
  return sellUnit === 'piece' && ppb > 1;
}

export function totalPieces(currentWholeQty, currentPieceRemainder, piecesPerBox) {
  const ppb = Number(piecesPerBox || 0);
  if (ppb <= 1) return Number(currentWholeQty || 0);
  return Number(currentWholeQty || 0) * ppb + Number(currentPieceRemainder || 0);
}

// True when a dispatch or estimate row asks for more than the item has on hand.
// Same units as the server's check when a dispatch is approved.
export function isOverStock(row, item) {
  if (!row || !item) return false;
  if (item.unit_of_measure === 'sqft') return Number(row.qtySqft || 0) > Number(item.current_sqft || 0);
  if (item.unit_of_measure === 'bag') return Number(row.qtyBags || 0) > Number(item.current_whole_qty || 0);
  const [asked, boxes, loose] = row.fromBroken
    ? [row.loadedBrokenQty, item.current_broken_qty, item.current_broken_piece_remainder]
    : [row.loadedWholeQty, item.current_whole_qty, item.current_piece_remainder];
  return isPieceSale(row.sellUnit, item.pieces_per_box)
    ? Number(asked || 0) > totalPieces(boxes, loose, item.pieces_per_box)
    : Number(asked || 0) > Number(boxes || 0);
}
