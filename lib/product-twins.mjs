// Twin products: one tile entered twice, found from the bills themselves.
//
// Evidence: on a Tally bill that staff also dispatched by hand, Tally's line is
// linked to product A while the dispatch carried product B in the same
// quantity. Names alone can't tell "K 4044" / "K 4044 M" (one tile) from
// "K 6212" / "K 6213" (two); staff loading B for A on bill after bill can.
// The two line queries live in lib/product-twins.js. Pure, no database.
import { piecesIntoBox } from './product-merge.mjs';
import { nameDistance, withoutPieceCount } from './stock-duplicate-items.mjs';

// Words that say finish, grade or series, not which design.
const FILLER = new Set(['endless', 'cplus', 'gvt', 'pgvt', 'matt', 'mat', 'polished', 'pol', 'pc', 'pcs', 'mm', 'prm']);

/** Lower-case words, H/L spelled out, sizes and piece counts ("3 PC") dropped. */
export function nameWords(name) {
  return withoutPieceCount(name).toLowerCase()
    .replace(/\bh\s*\/\s*l\b/g, ' highlighter ')
    .replace(/\bc\s*\+/g, ' cplus ') // the C+ grade, not the C of M/C
    .replace(/\d{3,4}\s*x\s*\d{3,4}\s*(mm)?/g, ' ')
    .replace(/([a-z])(\d{3,})/g, '$1 $2').replace(/(\d{3,})([a-z])/g, '$1 $2') // "K12614" is K 12614
    .split(/[^a-z0-9]+/).filter(Boolean);
}

const digits = (name) => nameWords(name).join(' ').replace(/\D/g, '');

// One slip apart (a swap of two letters counts as one): Pearla/Perla is a typo;
// Almate/Agate, Green/Grey and Gris/Grey, two apart, are different tiles.
const near = (x, y) => x === y || (x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x) || nameDistance(x, y) <= 1));

/**
 * The names could be one tile: same code digits (one may add a size), a design word in common or a slip apart,
 * and no word on each side the other lacks (Gris / Grey, Plain / Slate). Short codes (J / KV2) are left to codesConflict.
 */
export function namesAgree(a, b) {
  const [da, db] = [digits(a), digits(b)];
  if (da !== db && !(da && db && (da.startsWith(db) || db.startsWith(da)))) return false;
  const [wa, wb] = [a, b].map((n) => nameWords(n).filter((w) => !FILLER.has(w) && !/^\d+$/.test(w)));
  if (!wa.length || !wb.length) return da !== '' && da === db; // "6403" and "K 6403"
  const own = (xs, ys) => xs.filter((x) => x.length > 3 && !ys.some((y) => near(x, y)));
  if (own(wa, wb).length && own(wb, wa).length) return false;
  return wa.some((x) => wb.some((y) => near(x, y)));
}

/** Short codes only one name has are fine ("K 4044" / "K 4044 M"); a different code on each side is a variant to check (J / KV2, M/C / M/S). */
export function codesConflict(a, b) {
  const short = (n) => nameWords(n).filter((w) => w.length <= 3 && !/^\d+$/.test(w) && !FILLER.has(w));
  const [sa, sb] = [short(a), short(b)];
  return sa.some((w) => !sb.includes(w)) && sb.some((w) => !sa.includes(w));
}

const num = (x) => Number(x) || 0;

const FINISH = { matt: 'matt', mat: 'matt', matte: 'matt', polished: 'polished', pol: 'polished', glossy: 'polished', gloss: 'polished' };

/** 'matt' | 'polished' | '' from the saved finish, else from the name. */
export function finishOf(item) {
  const saved = FINISH[String(item?.finish ?? '').toLowerCase().trim()];
  if (saved) return saved;
  const named = new Set(nameWords(item?.name).map((w) => FINISH[w]).filter(Boolean));
  return named.size === 1 ? [...named][0] : '';
}

const sizeKey = (s) => String(s ?? '').toLowerCase().replace(/mm|\s/g, '');

const textKey = (s) => String(s ?? '').toLowerCase().trim();

/** Details that say two tiles: matt vs polished, another size, grade or brand. → e.g. ['finish', 'grade'] (empty when none). */
export function detailsConflict(a, b) {
  const [fa, fb] = [finishOf(a), finishOf(b)];
  const [sa, sb] = [sizeKey(a.size), sizeKey(b.size)];
  const [ga, gb] = [textKey(a.grade), textKey(b.grade)];
  const [ba, bb] = [textKey(a.brand), textKey(b.brand)];
  return [fa && fb && fa !== fb && 'finish', sa && sb && sa !== sb && 'size',
    ga && gb && ga !== gb && 'grade', ba && bb && ba !== bb && 'brand'].filter(Boolean);
}

/**
 * tallyLines: [{ vid, qty, a }] (a: the product Tally's item links to);
 * handLines: [{ vid, b, qty }] (lines of dispatches typed by hand for bill vid).
 * → [{ a, b, bills, aBills }]: bills where a hand dispatch carried b, in the same quantity,
 * for Tally's a, a itself not on it and b not another of the bill's Tally lines;
 * aBills: a's bills that were dispatched by hand at all.
 */
export function twinEvidence(tallyLines, handLines) {
  const hand = new Map();
  for (const d of handLines) { if (!hand.has(d.vid)) hand.set(d.vid, []); hand.get(d.vid).push(d); }
  const tally = new Map();
  for (const t of tallyLines) { if (hand.has(t.vid)) { if (!tally.has(t.vid)) tally.set(t.vid, []); tally.get(t.vid).push(t); } }
  const aBills = new Map();
  const pairs = new Map();
  for (const [vid, lines] of tally) {
    const typed = hand.get(vid);
    const linked = new Set(lines.map((t) => t.a));
    const carried = new Set(typed.map((d) => d.b));
    for (const a of linked) aBills.set(a, (aBills.get(a) || 0) + 1);
    const seen = new Set();
    for (const t of lines) {
      if (carried.has(t.a)) continue;
      for (const d of typed) {
        if (num(d.qty) !== num(t.qty) || linked.has(d.b) || seen.has(`${t.a}-${d.b}`)) continue;
        seen.add(`${t.a}-${d.b}`);
        pairs.set(`${t.a}-${d.b}`, { a: t.a, b: d.b, bills: (pairs.get(`${t.a}-${d.b}`)?.bills || 0) + 1 });
      }
    }
  }
  return [...pairs.values()].map((p) => ({ ...p, aBills: aBills.get(p.a) }));
}

/**
 * evidence: [{ a, b, bills, aBills }] — a: product Tally's line links to; b: product
 *   staff dispatched instead; bills: bills where that happened; aBills: dispatched bills of a.
 * items: Map id → { id, name, unit_of_measure, pieces_per_box, finish, size, stock, created_at, is_active }.
 * → [{ keepId, dropId, bills, aBills, group: 'ready' | 'unit' | 'check', keep, drop }], strongest first.
 *
 * Kept: the side with stock, else the older. A product is dropped at most once and a
 * dropped one is never kept elsewhere, so a batch never merges into something it just made inactive.
 * ponytail: a weaker pair of a product already paired is left out; it shows again once the first is merged.
 */
export function twinPairs(evidence, items) {
  const pairs = [];
  const dropped = new Set();
  const kept = new Set();
  const strongest = [...evidence].sort((x, y) => num(y.bills) - num(x.bills) || num(x.a) - num(y.a));
  for (const e of strongest) {
    const [a, b] = [items.get(Number(e.a)), items.get(Number(e.b))];
    if (!a || !b || a.id === b.id || !a.is_active || !b.is_active) continue;
    if (num(e.bills) / Math.max(1, num(e.aBills)) < 0.3 && num(e.bills) < 5) continue; // coincidence: another tile, same quantity
    if (!namesAgree(a.name, b.name)) continue;
    const older = new Date(a.created_at) - new Date(b.created_at) <= 0 ? a : b;
    // Tally's piece product and the box product of the same tile: the box one is always kept.
    const pieces = piecesIntoBox(a, b) ? a : piecesIntoBox(b, a) ? b : null;
    const keep = pieces || (num(a.stock) !== num(b.stock) ? (num(a.stock) > num(b.stock) ? a : b) : older);
    const drop = keep === a ? b : a;
    if (dropped.has(drop.id) || dropped.has(keep.id) || kept.has(drop.id)) continue;
    dropped.add(drop.id);
    kept.add(keep.id);
    const unit = !pieces && (a.unit_of_measure !== b.unit_of_measure || num(a.pieces_per_box) !== num(b.pieces_per_box));
    pairs.push({
      keepId: keep.id, dropId: drop.id, bills: num(e.bills), aBills: num(e.aBills),
      group: unit ? 'unit' : codesConflict(a.name, b.name) || detailsConflict(a, b).length ? 'check' : 'ready',
      differs: detailsConflict(a, b),
      keep, drop,
    });
  }
  return pairs;
}
