// Merging a duplicate product into the one kept: the rules, no database.
// Tested by lib/product-merge.test.mjs; the database side is lib/product-merge.js.
import { available, perBox } from './location-stock.mjs';

const num = (value) => Number(value) || 0;

/**
 * A product counted in pieces (counted goods whose type's unit is pc/pcs/nos)
 * going into a box product: the same tile Tally bills by the piece. Its pieces
 * carry over as loose pieces. Its history must be empty (mergeProblem checks).
 */
export const piecesIntoBox = (keep, drop) => keep?.unit_of_measure === 'box' && drop?.unit_of_measure === 'bag'
  && /^(pcs?|pieces?|nos?)$/i.test(String(drop.unit_label || '').trim());

/** Why `drop` cannot be merged into `keep`, or null. Both are stock_items rows. */
export function mergeRefusal(keep, drop) {
  if (!keep || !drop) return 'Pick two products.';
  [keep, drop] = [keep, drop].map((row) => ({ ...row, name: `${row.name} #${row.id}` }));
  if (Number(keep.id) === Number(drop.id)) return 'Pick two different products.';
  if (!keep.is_active || !drop.is_active) return `${(!keep.is_active ? keep : drop).name} is already inactive.`;
  const pieces = piecesIntoBox(keep, drop);
  if (keep.unit_of_measure !== drop.unit_of_measure && !pieces) {
    return `${keep.name} is counted in ${keep.unit_of_measure} and ${drop.name} in ${drop.unit_of_measure}: they are not the same product.`;
  }
  if (!pieces && perBox(keep) !== perBox(drop)) {
    return `${keep.name} has ${perBox(keep)} pieces a box and ${drop.name} ${perBox(drop)}: fix the pieces per box first, or they are not the same product.`;
  }
  const onDisplay = ['showroom_whole_qty', 'showroom_sqft', 'showroom_installed_whole_qty', 'showroom_installed_sqft'].some((field) => num(drop[field]) > 0);
  if (onDisplay) return `${drop.name} has showroom stock: move it back to the godown first.`;
  return null;
}

/**
 * The moves that take one godown balance of `item` across: whole stock in
 * pieces (so loose pieces carry over), broken in pieces, stone in sqft.
 * [{ qty, pieces, broken }], only the non-zero ones.
 */
export function mergeAmounts(item, balance) {
  const kinds = item.unit_of_measure === 'sqft' ? [{ pieces: false, broken: false }] : [{ pieces: true, broken: false }, { pieces: true, broken: true }];
  return kinds.map((opts) => ({ ...opts, qty: available(item, balance, opts) })).filter((move) => move.qty > 0);
}
