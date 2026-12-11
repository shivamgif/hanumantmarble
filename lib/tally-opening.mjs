// Opening stock for a godown from Tally's stock read (Phase 4B). Pure; tested
// by lib/tally-opening.test.mjs. The figures become a count sheet's lines,
// which a person checks and a second person approves; nothing moves stock here.
import { perBox } from './location-stock.mjs';

const PIECES = /^(pcs?|pieces?|nos?)$/i;
const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * lines: [{ item, qty, unit }]: one godown's lines of a read (Tally's names; one
 *   app product may have several Tally names, e.g. renamed by the company).
 * items: Map(Tally item → { id, unit_of_measure, pieces_per_box }) of linked, active products.
 * → { rows: [{ itemId, counted }] in the count sheet's shape,
 *     unlinked: [Tally item] with stock but no product,
 *     odd: [{ item, qty, unit }] a quantity the product can't hold (a box fraction, the wrong unit) }.
 * Negatives and zeros are left out: negatives are on Count later, and open at 0.
 */
export function openingRows(lines, items) {
  const totals = new Map(); // item id → { item, main } (pieces, bags or sqft)
  const unlinked = [];
  const odd = [];
  for (const line of lines) {
    const qty = round3(Number(line.qty) || 0);
    if (!(qty > 0)) continue;
    const item = items.get(line.item);
    if (!item) { unlinked.push(line.item); continue; }
    const stone = item.unit_of_measure === 'sqft';
    const sqftUnit = /^sq/i.test(String(line.unit || ''));
    // Boxes, pieces and bags are whole; stone is in square feet.
    if (stone !== sqftUnit || (!stone && !Number.isInteger(qty))) { odd.push({ item: line.item, qty, unit: line.unit }); continue; }
    const main = stone || item.unit_of_measure === 'bag' || PIECES.test(String(line.unit || '').trim()) ? qty : qty * perBox(item);
    const id = Number(item.id);
    const sum = totals.get(id) || { item, main: 0 };
    sum.main = round3(sum.main + main);
    totals.set(id, sum);
  }
  const rows = [...totals.entries()].map(([itemId, { item, main }]) => {
    if (item.unit_of_measure === 'sqft') return { itemId, counted: { sqft: main } };
    if (item.unit_of_measure === 'bag') return { itemId, counted: { whole: main } };
    const box = perBox(item);
    return { itemId, counted: { whole: Math.floor(main / box), ...(box > 1 ? { pieces: main % box } : {}), broken: 0 } };
  });
  return { rows, unlinked: [...new Set(unlinked)], odd };
}
