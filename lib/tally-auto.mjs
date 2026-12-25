// Which Tally names the app may link or add by itself (user, 2026-12-25).
// Strict on purpose: a wrong product link takes stock from the wrong tile, so
// anything short of certain waits for a person (Tally → Products, Customers)
// with the reason in WAIT_WORDS. Pure; tested by lib/tally-auto.test.mjs. The
// database side is lib/tally-auto.js.
import { exactName, newCustomerFields, partyName, sameName } from './tally-customers.mjs';
import { namesAgree as peopleAgree } from './tally-match.mjs';
import { namesAgree as tilesAgree } from './product-twins.mjs';
import { phoneKey } from './stock-customer-match.mjs';
import { cleanName, finishFromName, gradesIn, groupKey, itemUnit, piecesOf, proposeProduct, sizeOf, tileName, unitKind } from './tally-products.mjs';

export const WAIT_WORDS = {
  'no-phone': 'No mobile number on its Tally bills',
  several: 'Several customers in the app fit',
  dispatch: 'Its dispatches went to a customer with another name',
  'near-name': 'A customer with a similar name has this phone',
  gstin: 'Another customer has this GSTIN',
  'no-item': 'Not in the item list from the Tally PC yet',
  'not-tile': 'Not a tile',
  group: 'Its Tally stock group is not confirmed',
  size: 'The name does not say one size',
  grade: 'The name does not say one grade',
  spelling: 'Matches a product only after a spelling fix',
  'app-grade': 'The product in the app has no grade',
  finish: 'The product in the app has another finish',
  products: 'Several products in the app fit',
  near: 'A product with almost the same name is in the app',
  pieces: 'Pieces in a box are not certain',
  name: 'The name is not clear',
  follows: 'Also sold at a branch where Tally moves the stock',
  unlinked: 'Someone unlinked it',
};
const wait = (why, extra = {}) => ({ action: 'wait', why, ...extra });

/**
 * One Tally party with a bill waiting to load.
 * agg: as proposeParty takes it (lib/tally-customers.mjs).
 * ctx: { byId: Map(id → customer), byPhone: Map(phone → [customer]), byGstin: Map(GSTIN → [customer]), staff: Set(phone) }
 * → { action: 'link', id } | { action: 'create', name, phone, gstin, address } | { action: 'wait', why, ids? }
 * Identity stays name + phone: another name on the phone, or the same name on
 * another phone, is another customer.
 */
export function autoParty(agg, { byId, byPhone, byGstin = new Map(), staff = new Set() }) {
  const known = (agg.dispatchCustomers || []).map((d) => byId.get(Number(d.id))).filter(Boolean);
  if (known.length > 1) return wait('several', { ids: known.map((c) => Number(c.id)) });
  if (known.length) return exactName(known[0].name, agg) ? { action: 'link', id: Number(known[0].id) } : wait('dispatch', { ids: [Number(known[0].id)] });

  const phones = [...new Set((agg.phones || []).map(phoneKey))].filter((p) => /^[6-9]\d{9}$/.test(p) && !staff.has(p));
  if (!phones.length) return wait('no-phone');
  const onPhone = [...new Map(phones.flatMap((p) => byPhone.get(p) || []).map((c) => [Number(c.id), c])).values()];
  const same = onPhone.filter((c) => exactName(c.name, agg));
  if (same.length > 1) return wait('several', { ids: same.map((c) => Number(c.id)) });
  if (same.length) return { action: 'link', id: Number(same[0].id) };
  const { name } = partyName(agg.ledger, agg.addressLines);
  const near = onPhone.filter((c) => sameName(c.name, agg.ledger) || peopleAgree(c.name, name));
  if (near.length) return wait('near-name', { ids: near.map((c) => Number(c.id)) });

  const fields = { ...newCustomerFields(agg), phone: phones[0] };
  const firm = fields.gstin ? byGstin.get(fields.gstin) || [] : [];
  if (firm.length) return wait('gstin', { ids: firm.map((c) => Number(c.id)) });
  if ((fields.name.match(/\p{L}/gu) || []).length < 3) return wait('name');
  return { action: 'create', ...fields };
}

const ENOUGH = 10;
/** Pieces per box of a size, when at least ten app tiles have that size and every one agrees; else null. */
export function piecesForSize(products, size) {
  const pieces = products.filter((p) => p.unit_of_measure === 'box' && Number(p.pieces_per_box) > 0 && sizeOf(p.size_label) === size).map((p) => Number(p.pieces_per_box));
  return pieces.length >= ENOUGH && new Set(pieces).size === 1 ? pieces[0] : null;
}

/**
 * One Tally item on a bill, with no app product.
 * item: { name, stock_group, unit } from Tally's item list.
 * ctx: { products: [{ id, name, size_label, pieces_per_box, grade, finish, unit_of_measure }],
 *        index: indexProducts(products, fixes), fixes, groups: Set(groupKey) confirmed }
 * → { action: 'link', id } | { action: 'create', name, size, pieces, grade, piecesFrom } | { action: 'wait', why, ids? }
 */
export function autoItem(item, { products, index, fixes = new Map(), groups }) {
  const unit = itemUnit(item.unit ?? '', item.name);
  if (unitKind(unit).category !== 'tile') return wait('not-tile');
  if (!groups.has(groupKey(item.stock_group, unit))) return wait('group');
  const name = tileName(item.name);
  const size = sizeOf(name);
  const sizes = new Set((name.toUpperCase().match(/\d{2,4}\s*X\s*\d{2,4}/g) || []).map((s) => s.replace(/\s/g, '')));
  if (!size || sizes.size !== 1) return wait('size');
  const [grade, ...more] = gradesIn(name);
  if (!grade || more.length) return wait('grade');

  const found = proposeProduct({ name, unit }, index, fixes);
  if (found.kind === 'match') {
    const product = products.find((p) => Number(p.id) === found.id);
    if (found.check) return wait('spelling', { ids: [found.id] });
    if (product.grade !== grade) return wait('app-grade', { ids: [found.id] });
    const [theirs, ours] = [finishFromName(name), finishFromName(product.finish)];
    if (theirs && ours && theirs !== ours) return wait('finish', { ids: [found.id] });
    return { action: 'link', id: found.id };
  }
  if (found.why === 'several') return wait('products', { ids: found.ids });
  if (found.why === 'similar') return wait('near', { ids: found.ids });

  // New: no tile of this size and grade (or with either unknown) may have the same or nearly the same name.
  const clean = cleanName(name, fixes);
  if ((clean.match(/[A-Za-z0-9]/g) || []).length < 3) return wait('name');
  const near = products.filter((p) => p.unit_of_measure === 'box' && [null, size].includes(sizeOf(p.size_label)) && (!p.grade || p.grade === grade) && tilesAgree(p.name, clean));
  if (near.length) return wait('near', { ids: near.map((p) => Number(p.id)) });
  const [said, usual] = [piecesOf(name), piecesForSize(products, size)];
  const pieces = said ?? usual;
  if (!pieces || pieces > 50 || (said && usual && said !== usual)) return wait('pieces');
  return { action: 'create', name: clean, size, pieces, grade, piecesFrom: said ? 'name' : 'size' };
}
