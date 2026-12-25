// Tally items as app products (Phase 2 part B): what a Tally item name says
// (size, pieces per box, grade), spelling fixes for Tally's words, and what a
// Tally stock group is in the app. Proposals only: a person confirms each
// (Tally → Products). Pure; tested by lib/tally-products.test.mjs.

import { nameDistance } from './stock-duplicate-items.mjs';
import { tidyName } from './tally-display.mjs';

const U = (s) => String(s ?? '').toUpperCase();
const key = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Tile sizes Tally names in inches (Varmora: "12X18") → the app's mm sizes.
const INCH_SIZES = { '12x18': '300x450', '10x24': '250x600', '12x24': '300x600', '12x12': '300x300', '10x15': '250x375', '8x12': '200x300', '16x16': '400x400', '24x24': '600x600', '24x48': '600x1200' };

/**
 * A tile's size in mm, smaller side first as the app writes sizes: "600X1200MM" → '600x1200',
 * "75X300MM" → '75x300', "(20X20CM)" → '200x200', inches "12X18" → '300x450'.
 */
export const sizeOf = (name) => {
  const n = U(name);
  const order = (a, b) => [Number(a), Number(b)].sort((x, y) => x - y).join('x');
  let m = n.match(/(\d{3,4})\s*X\s*(\d{3,4})/);
  if (m) return order(m[1], m[2]);
  if ((m = n.match(/(\d{2,4})\s*X\s*(\d{2,4})\s*MM/))) return order(m[1], m[2]);
  if ((m = n.match(/(\d{2,3})\s*X\s*(\d{2,3})\s*CM/))) return order(m[1] * 10, m[2] * 10);
  if ((m = n.match(/\b(\d{1,2})\s*X\s*(\d{1,2})\b(?!\s*(?:MM|CM|FT))/))) return INCH_SIZES[order(m[1], m[2])] ?? null;
  return null;
};

/** "(3PCS)", "PRM(3 PCS)" → 3. */
export const piecesOf = (name) => {
  const m = U(name).match(/\(\s*(\d{1,2})\s*PCS?\s*\)/);
  return m ? Number(m[1]) : null;
};

/**
 * A tile's name with its piece count written the one way piecesOf reads:
 * "3 PC", "3PCS", "3(PCS)" and "( 3 PCS )" → "(3PCS)". Tiles only: for counted
 * goods "50 PCS" is the pack, part of the name.
 */
export const tileName = (name) => String(name ?? '')
  .replace(/(^|[^0-9X.])(\d{1,2})\s*\(?\s*PCS?\b\.?\s*\)?/gi, '$1($2PCS)')
  .replace(/\(\s*\(/g, '(');

const GRADES = [[/\b(PRM|PRE|RPM|PREMIUM)\b/, 'Premium'], [/\b(COM|COMMERCIAL)\b/, 'Commercial'], [/\b(STD|STANDARD)\b/, 'Standard']];
/** "… PRM." → 'Premium'; COM → 'Commercial'; STD → 'Standard'; else null. */
export const gradesIn = (name) => GRADES.filter(([re]) => re.test(U(name))).map(([, grade]) => grade);
export const gradeOf = (name) => gradesIn(name)[0] ?? null;

const FINISHES = [[/\b(POLISHED|POL|GLOSSY|GLOSS|HG)\b/, 'Polished'], [/\b(MATTE?|MAT)\b/, 'Matte'], [/\bCARVING\b/, 'Carving'], [/\bSATIN\b/, 'Satin'], [/\bLAPP?ATO\b/, 'Lappato']];
/** "… POL …" → 'Polished', MATT → 'Matte', HG/GLOSSY → 'Polished'; null when the name says none, or two. */
export const finishFromName = (name) => {
  const found = FINISHES.filter(([re]) => re.test(U(name)));
  return found.length === 1 ? found[0][1] : null;
};

// Words that say size, grade or kind, not which design it is.
const NOISE = new Set(['PRM', 'PRE', 'RPM', 'SIM', 'VAR', 'PREMIUM', 'STD', 'STANDARD', 'COM', 'COMMERCIAL', 'MM', 'GVT', 'PGVT', 'DGVT', 'PVT', 'KAJARIA']);

/**
 * The design part of a name, for matching Tally items with app products:
 * spelling fixes applied, size, piece count, grade and noise words dropped,
 * codes kept. "LINEA BEIGE 600X1200MM (3PCS) PRM" → 'LINEA BEIGE'; "K-6351 600X600 PRM" → 'K 6351'.
 */
export function nameKey(name, fixes = new Map()) {
  return applyWordFixes(U(name), fixes)
    .replace(/\(\s*\d+\s*PCS?\s*\)/g, ' ')
    .replace(/(\d{3,4})\s*X\s*(\d{3,4})/g, ' ')
    .replace(/[^A-Z0-9]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !NOISE.has(w))
    .join(' ');
}

/**
 * Which new products are the same one: the name as the product code (SKU) reads
 * it, letters and digits only, so "K 12626" and "K-12626" are one product; plus
 * size and grade. Rows with the same key are made once and all linked to it.
 */
export function sameProductKey({ name, size, grade }) {
  return `${String(name ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '')}|${size || ''}|${grade || ''}`;
}

// ---- Spelling fixes ----------------------------------------------------------

// Tokens with a digit are codes (K-12251-C, DCM6116, F1014502CH): never "fixed".
const eachWord = (text, fn) => String(text ?? '').replace(/[A-Za-z0-9]+/g, (token) => (/\d/.test(token) ? token : fn(token)));

/** Replaces confirmed wrong words (fixes: Map 'SATUARIO' → 'STATUARIO'; null = right as it is). */
export function applyWordFixes(text, fixes = new Map()) {
  if (!fixes.size) return String(text ?? '');
  return eachWord(text, (word) => fixes.get(U(word)) ?? word);
}

/** Edit distance where two swapped letters (TIOLET/TOILET) count as one slip. */
export function slipDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** How many names use each word of five letters or more: Map WORD → count. */
export function wordCounts(names) {
  const counts = new Map();
  for (const name of names) {
    const seen = new Set();
    eachWord(name, (w) => { if (w.length >= 5) seen.add(U(w)); return w; });
    for (const w of seen) counts.set(w, (counts.get(w) || 0) + 1);
  }
  return counts;
}

/**
 * Likely misspellings: a word one slip (two in long words) away from a word
 * with the same first letter that is used at least three times as often.
 * ponytail: half of these are real design names that only look like slips
 * (ARCADIA, PEBBLE): the list is for a person, never applied on its own.
 * @param decided words a person already decided (skipped)
 * @returns [{ word, uses, fix, fixUses }] most-used fix first
 */
export function fixCandidates(counts, decided = new Set()) {
  const byStart = new Map();
  for (const [w, n] of counts) {
    const k = w[0];
    if (!byStart.has(k)) byStart.set(k, []);
    byStart.get(k).push([w, n]);
  }
  const out = [];
  for (const [w, n] of counts) {
    if (decided.has(w)) continue;
    const allow = w.length >= 8 ? 2 : 1;
    let best = null;
    for (const [v, m] of byStart.get(w[0])) {
      if (v === w || m < Math.max(3, 3 * n) || Math.abs(v.length - w.length) > allow) continue;
      if ((!best || m > best[1]) && slipDistance(w, v) <= allow) best = [v, m];
    }
    if (best) out.push({ word: w, uses: n, fix: best[0], fixUses: best[1] });
  }
  return out.sort((a, b) => b.fixUses - a.fixUses || a.word.localeCompare(b.word));
}

/**
 * A pasted list of spelling decisions, one a line: "WORD → FIX" (or -> or =),
 * or "WORD ok" (also "right", "keep") when the word is right as it is.
 * @returns {{ words: Map<string, string|null>, bad: string[] }} fix null = right as it is
 */
export function parseWordList(text) {
  const words = new Map();
  const bad = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const keep = line.match(/^([A-Za-z]{3,30})\s*(?::|→|->|=)?\s*(?:ok|right|keep|right as it is)$/i);
    const fix = line.match(/^([A-Za-z]{3,30})\s*(?:→|->|=)\s*([A-Za-z][A-Za-z ]{0,39})$/);
    if (keep) words.set(U(keep[1]), null);
    else if (fix && U(fix[1]) !== U(fix[2]).trim()) words.set(U(fix[1]), U(fix[2]).trim().replace(/\s+/g, ' '));
    else bad.push(line);
  }
  return { words, bad };
}

// ---- Stock groups -------------------------------------------------------------

/** Tally's "box" for goods that are counted, not tiles: staff keep adhesive, grout, Araldite… in box. */
export const COUNTED_BOX = 'box, counted';
const COUNTED_IN_BOX = /\b(ADHESIVES?|ARALDITE|EPOXY|GROUT|GROUD|FEVI[A-Z]*|SPACERS?|CLIPS?|WEDGES?|CLEANER|VITROFIX|SEALANT|ADMIX)\b|\b\d+\s*X\s*\d+\s*FT\b/;

/**
 * The unit an item's app product is counted in: Tally's own, except counted
 * goods kept in "box", which are COUNTED_BOX (their own stock group, counted products).
 * ponytail: one Tally box of these = one app unit (bag, piece), as the stock
 * figures agree (2026-12-10: adhesive 533 box in Tally, 521 bags in the app).
 */
export function itemUnit(unit, name) {
  return String(unit || '').trim().toLowerCase() === 'box' && COUNTED_IN_BOX.test(U(name)) ? COUNTED_BOX : unit;
}

/** One Tally stock group in one unit: how its tally_links row and the Products screen name it. */
export const groupKey = (group, unit) => `${group ?? ''}\t${unit ?? ''}`;

/** What a Tally unit makes the app product: box → tile, SQF → stone, the rest counted in that unit. */
export function unitKind(unit) {
  const u = String(unit || '').trim().toLowerCase();
  if (u === COUNTED_BOX) return { category: 'bag', unitLabel: 'pcs', uqc: 'OTH' };
  if (u === 'box') return { category: 'tile', unitLabel: null, uqc: 'BOX' };
  if (u === 'sqf' || u === 'sqft') return { category: 'stone', unitLabel: null, uqc: 'SQF' };
  const UQC = { pcs: 'PCS', nos: 'NOS', set: 'SET', kg: 'KGS', bag: 'BAG', pkt: 'PAC', ltr: 'LTR' };
  return { category: 'bag', unitLabel: u || 'pcs', uqc: UQC[u] || 'OTH' };
}

const GENERIC = new Set(['sanitary', 'ware', 'sanitaryware', 'wall', 'floor', 'tiles', 'tile', 'and']);
// What counted goods are, from the words in their names. First match wins.
const COUNTED_TYPES = [
  [/\b(GROUT|GROUD|EPOXY)\b/, 'Grout'],
  [/\b(SPACERS?|CLIPS?|WEDGES?)\b/, 'Spacer'],
  [/\b(ADHESIVE|FIXURA TYPE|ARALDITE|FEVI[A-Z]*|VITROFIX)\b/, 'Adhesive'],
  [/\b(CLEANER|ADMIX)\b/, 'Tile Care'],
  [/\bPENCIL\b/, 'Tile Trim'],
  [/\b\d+\s*X\s*\d+\s*FT\b/, 'Display Board'],
  [/\d{3,4}\s*X\s*\d{3,4}/, 'Decor Tile'],
];
// Types of tile care goods: a product made from a group of these takes the one its own name says.
const CARE_TYPES = new Set(['Grout', 'Spacer', 'Adhesive', 'Tile Care', 'Tile Trim']);

/**
 * The type for one counted product made from Tally: what its name says when the
 * group's type is tile care too (epoxy grout in an adhesive group → Grout), else the group's.
 */
export function itemType(name, groupType) {
  if (!CARE_TYPES.has(groupType)) return groupType;
  const own = COUNTED_TYPES.find(([re]) => re.test(U(name)))?.[1];
  return CARE_TYPES.has(own) ? own : groupType;
}

const byName = (rows, name) => rows.find((r) => key(r.name) === key(name));
const pick = (rows, name) => (name ? (byName(rows, name) ? { id: Number(byName(rows, name).id) } : { create: name }) : {});
const mostCommon = (values) => {
  const n = new Map();
  for (const v of values) if (v) n.set(v, (n.get(v) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

/**
 * Brand, type and division for one Tally stock group and unit.
 * @param row { group, unit, names: [Tally item names] }
 * @param ctx { brands, types: [{id, name, category}], divisions, matchedDivisions: Map divisionId → count
 *              (the divisions of app products these items already match) }
 * @returns { category, unitLabel, uqc, brand, type, division } — each { id } or { create: name } or {}
 */
export function proposeGroup({ group, unit, names }, { brands = [], types = [], divisions = [], matchedDivisions = new Map() } = {}) {
  const kind = unitKind(unit);
  const sanitary = /sanit/i.test(group);
  const groupWords = key(group).split(' ');

  // Brand: one most names start with (FIXURA in an own-brand group), else one named by the group, else the group's name.
  const first = (n) => key(n).split(' ')[0];
  const lead = mostCommon(names.map((n) => brands.find((b) => key(b.name).length >= 4 && nameDistance(key(b.name), first(n)) <= 1)?.name));
  const leadCount = names.filter((n) => lead && nameDistance(key(lead), first(n)) <= 1).length;
  const named = brands.find((b) => groupWords.includes(key(b.name)));
  const brandName = (lead && leadCount * 2 > names.length ? lead : null)
    || (kind.category === 'stone' && byName(brands, 'Stone') ? 'Stone' : null)
    || named?.name
    || tidyName(groupWords.filter((w) => !GENERIC.has(w)).join(' ')) || null;

  // Type: the app's tile type; a stone type the group names; for counted goods, what the names say.
  let typeName = null;
  if (kind.category === 'tile') typeName = types.find((t) => t.category === 'tile' && key(t.name) === 'tile')?.name ?? 'Tile';
  else if (kind.category === 'stone') typeName = types.find((t) => t.category === 'stone' && groupWords.includes(key(t.name)))?.name ?? 'Stone';
  else if (sanitary) typeName = 'Sanitaryware';
  else typeName = mostCommon(names.map((n) => COUNTED_TYPES.find(([re]) => re.test(U(n)))?.[1])) ?? 'Accessories';
  const sameCategory = types.filter((t) => !t.category || t.category === kind.category);

  // Division: where the app keeps what these items already match; sanitaryware one division (decided 2026-12-10).
  const matched = [...matchedDivisions.entries()].sort((a, b) => b[1] - a[1])[0];
  let division = {};
  if (sanitary) division = pick(divisions, 'Sanitaryware');
  else if (kind.category === 'stone') division = pick(divisions, 'Stone');
  else if (matched) division = { id: Number(matched[0]) };
  else if (kind.category === 'bag' && typeName !== 'Decor Tile' && byName(divisions, 'Adhesive')) division = pick(divisions, 'Adhesive');
  else division = pick(divisions, brandName);

  return { ...kind, brand: pick(brands, brandName), type: pick(sameCategory, typeName), division };
}

// ---- Products ----------------------------------------------------------------

const GRADE_WORDS = /\b(PRM|PRE|RPM|PREMIUM|COM|COMMERCIAL|STD|STANDARD|MM)\b\.?/g;
const SIZE = String.raw`\d{1,4}\s*X\s*\d{1,4}\s*(?:MM|CM)?\b(?!\s*FT)`;

/**
 * The app name for a product made from a Tally item: spelling fixed, Title Case,
 * codes as Tally has them; out go piece count, grade, GVT and the brand markers
 * Tally puts first ("(SIM)", "VAR -"). A tile's size is out too (the product has
 * it); other goods keep theirs ("250x250mm"). Thickness stays: "9 MM" → '9mm'.
 * "SATUARIO  WHITE 600X1200MM (3PCS) PRM" → 'Statuario White'; "KA570002 WS RAIN SHOWER" → 'KA570002 WS Rain Shower'.
 */
export function cleanName(name, fixes = new Map(), { tile = true } = {}) {
  const size = (m) => (tile ? ' ' : ` ${m.replace(/\s+/g, '').toLowerCase()} `);
  return applyWordFixes(U(name), fixes)
    .replace(/^\s*\(\s*SIM\s*\)\s*|^\s*VAR\b\s*-?\s*/, '')
    .replace(/\(\s*\d+\s*PCS?\s*\)/g, ' ')
    .replace(new RegExp(String.raw`\(\s*(${SIZE})\s*\)`, 'g'), (_, m) => size(m))
    .replace(new RegExp(SIZE, 'g'), size)
    .replace(/\b(\d+(?:\.\d+)?)\s*MM\b/g, '$1mm')
    .replace(/[\s-]*\bGVT\b/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(GRADE_WORDS, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (/\d/.test(w) ? w : tidyName(w)))
    .join(' ')
    .replace(/^[\s.,(-]+|[\s.,(-]+$/g, '');
}

const CATEGORY_OF_UNIT = { box: 'tile', bag: 'bag', sqft: 'stone' };

/**
 * App products by name key, for proposeProduct.
 * @param products [{ id, name, size_label, pieces_per_box, grade, unit_of_measure, brand_id }]
 */
// The name key with its spaces taken out: "BRICK VILLA" = "BRICKVILLA", "K 4087 AJ" = "K 4087AJ".
const compactKey = (key) => key.replace(/ /g, '');
// Third chance, a person picks: finish, series and code letters dropped, H/L spelled out.
// "VANCOUVER H L V VF" = "Vancouver Highlighter V/VF", "AVON MARFIL" = "Avon Marfil ( Endless)", "K 4044" = "K 4044 M" (12-12 twins).
const LOOSE_NOISE = new Set(['ENDLESS', 'MATT', 'MAT', 'POLISHED', 'POL']);
const looseKey = (key) => key.replace(/\bH L\b/g, 'HIGHLIGHTER').split(' ').filter((w) => w.length > 1 && !LOOSE_NOISE.has(w)).join('');

export function indexProducts(products, fixes = new Map()) {
  const index = new Map();
  index.compact = new Map(); // second chance: the same name written with words split or joined
  index.loose = new Map();
  for (const p of products) {
    const row = {
      id: Number(p.id), name: p.name, size: sizeOf(p.size_label), pieces: p.pieces_per_box == null ? null : Number(p.pieces_per_box),
      grade: p.grade || null, category: CATEGORY_OF_UNIT[p.unit_of_measure] || 'tile', brandId: p.brand_id == null ? null : Number(p.brand_id),
    };
    const k = nameKey(p.name, fixes);
    if (!index.has(k)) index.set(k, []);
    index.get(k).push(row);
    const c = compactKey(k);
    if (!index.compact.has(c)) index.compact.set(c, []);
    index.compact.get(c).push(row);
    const l = looseKey(k);
    if (!index.loose.has(l)) index.loose.set(l, []);
    index.loose.get(l).push(row);
  }
  return index;
}

/**
 * What one Tally item is in the app:
 * - { kind: 'match', id, check }: one product has its name, size, piece count and grade
 *   (check: the names agree only once spelling fixes are applied);
 * - { kind: 'pick', ids, why }: several fit ('several'), the name fits but not the size, pieces or grade ('differs'),
 *   or only a finish, series or code letter differs ('similar': maybe a twin, never made again unasked);
 * - { kind: 'create' }: nothing in the app has its name, even with the spaces taken out.
 */
export function proposeProduct(item, index, fixes = new Map()) {
  const category = unitKind(item.unit).category;
  const key = nameKey(item.name, fixes);
  let same = (index.get(key) || []).filter((p) => p.category === category);
  // Only the spaces differ ("ROPE WOOD" / "Ropewood", "K-4087AJ" / "K- 4087 AJ"): a person checks it.
  const joined = !same.length;
  if (joined) same = (index.compact?.get(compactKey(key)) || []).filter((p) => p.category === category);
  if (!same.length) {
    const similar = (index.loose?.get(looseKey(key)) || []).filter((p) => p.category === category);
    return similar.length ? { kind: 'pick', ids: similar.map((p) => p.id), why: 'similar' } : { kind: 'create' };
  }
  let fit = same;
  if (category === 'tile') {
    const size = sizeOf(item.name);
    const pieces = piecesOf(item.name);
    const grade = gradeOf(item.name);
    fit = same.filter((p) => p.size === size && (!pieces || p.pieces === pieces) && (!grade || !p.grade || p.grade === grade));
  }
  if (fit.length !== 1) return { kind: 'pick', ids: (fit.length ? fit : same).map((p) => p.id), why: fit.length ? 'several' : 'differs' };
  return { kind: 'match', id: fit[0].id, check: joined || nameKey(item.name) !== nameKey(fit[0].name) };
}

/**
 * Pieces per box for a tile whose Tally name doesn't say: the most common
 * figure among app tiles of that size and brand, else of that size (decided 2026-12-10).
 */
export function piecesGuess(index, size, brandId) {
  if (!size) return null;
  const tiles = [...index.values()].flat().filter((p) => p.category === 'tile' && p.size === size && p.pieces);
  return mostCommon(tiles.filter((p) => p.brandId === brandId).map((p) => p.pieces)) ?? mostCommon(tiles.map((p) => p.pieces));
}
