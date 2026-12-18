// Run: node lib/stock-duplicate-items.test.mjs
//
// Guards the judgement that decides whether the duplicate-products tab is
// useful or noise: which two product rows are the same tile typed twice, and
// which are two real products that happen to read alike.
import assert from 'node:assert/strict';
import {
  findDuplicateItemPairs,
  itemBucketKey,
  nameDigits,
  differsOnlyByShortCode,
  nameDistance,
  normalizeItemName,
  summarizeDuplicateItems,
  sameTileNumber,
  tileNumber,
} from './stock-duplicate-items.mjs';

// --- the pieces ---------------------------------------------------------------
assert.equal(normalizeItemName('Delphi Bianco- Matt'), 'delphibiancomatt');
assert.equal(normalizeItemName('  DELPHI   BIANCO MATT '), 'delphibiancomatt');
assert.equal(normalizeItemName(null), '');
assert.equal(nameDigits('K 12646 J'), '12646');
assert.equal(nameDigits('Larchen Nero'), '');
// A piece count is not the tile, but a tile number before PC still is.
assert.equal(normalizeItemName('Lumen Grigio 3 PC'), 'lumengrigio');
assert.equal(normalizeItemName('LUMEN GRIGIO (3PCS)'), 'lumengrigio');
assert.equal(nameDigits('Lumen Grigio 3 PC'), '');
assert.equal(nameDigits('K 4410 PC'), '4410');
assert.equal(nameDistance('larchennero', 'larcennero'), 1);
assert.equal(nameDistance('same', 'same'), 0);

// Two NULLs belong in one bucket. A plain SQL row-value IN () drops them, which
// is how the Gresbond "Adhesive" pair went missing from an earlier count.
assert.equal(
  itemBucketKey({ brand_id: 7, type_id: null, size_id: null, grade: null }),
  itemBucketKey({ brand_id: 7, type_id: null, size_id: null, grade: '' })
);
// Grade is part of the key, so it separates buckets.
assert.notEqual(
  itemBucketKey({ brand_id: 1, type_id: 2, size_id: 3, grade: 'Premium' }),
  itemBucketKey({ brand_id: 1, type_id: 2, size_id: 3, grade: 'Commercial' })
);

// --- pairing ------------------------------------------------------------------
const item = (over) => ({
  id: 1, sku: 'SKU', name: 'Tile', grade: 'Premium',
  brand_id: 1, type_id: 2, size_id: 3, is_active: true,
  qty: 0, sells: 0, last_buy: '2026-05-01', unit_cost: 1000, shipment_ids: [],
  ...over,
});
const pairsOf = (...rows) => findDuplicateItemPairs(rows);

// The one this tab exists for: the same tile, one letter apart, bought at
// exactly the same price.
const delphi = pairsOf(
  item({ id: 193, name: 'Delphi Bianco- Matt', unit_cost: 734.4, qty: 2, last_buy: '2026-05-07' }),
  item({ id: 390, name: 'Delphi Bianca Matt', unit_cost: 734.4, qty: 977, last_buy: '2026-06-13' })
);
assert.equal(delphi.length, 1);
assert.equal(delphi[0].tier, 'near');
assert.equal(delphi[0].editDistance, 1);
assert.equal(delphi[0].costRatio, 1);
assert.equal(delphi[0].confidence, 'certain');
// The stray is the row that stopped being bought, and its stock is what goes missing.
assert.equal(delphi[0].strayId, 193);
assert.equal(delphi[0].strandedValue, Math.round(2 * 734.4));

// Tally's name says how many pieces a box holds; the shop's doesn't. One tile.
const lumen = pairsOf(item({ id: 1, name: 'Lumen Grigio', qty: 290 }), item({ id: 2, name: 'Lumen Grigio 3 PC' }));
assert.equal(lumen.length, 1);
assert.equal(lumen[0].tier, 'identical');

// A merged (inactive, empty) side drops the pair; an inactive one still holding stock keeps it.
assert.deepEqual(pairsOf(item({ id: 1, name: 'Delphi Bianco' }), item({ id: 2, name: 'Delphi Bianco', is_active: false })), []);
assert.equal(pairsOf(item({ id: 1, name: 'Delphi Bianco' }), item({ id: 2, name: 'Delphi Bianco', is_active: false, qty: 3 })).length, 1);

// Commercial and Premium are different products - they buy at Rs 612 and
// Rs 1,062 and sell on accordingly. Same name, and still not a pair.
assert.deepEqual(
  pairsOf(
    item({ id: 151, name: 'Analya Marfil', grade: 'Commercial', unit_cost: 612.09 }),
    item({ id: 325, name: 'Analya Marfil', grade: 'Premium', unit_cost: 1061.96 })
  ),
  []
);

// A tile's numbers are its identity: one digit apart is a different tile,
// however close the letters look.
assert.deepEqual(
  pairsOf(item({ id: 324, name: 'K 6212' }), item({ id: 660, name: 'K 6213' })),
  []
);
assert.deepEqual(
  pairsOf(item({ id: 277, name: 'K- 12251' }), item({ id: 274, name: 'K- 12254' })),
  []
);
// But the same number typed differently is the same tile.
const spacing = pairsOf(item({ id: 1, name: 'K 12651- Matt' }), item({ id: 2, name: 'K - 12651 -Matt' }));
assert.equal(spacing.length, 1);
assert.equal(spacing[0].tier, 'identical', 'punctuation is not identity');

// A one-letter word is a code, not a spelling. These three are finishes of the
// same design, one edit apart, and two of them were bought at the same price -
// without this rule they lead the list as the most confident duplicate there is.
assert.deepEqual(
  pairsOf(
    item({ id: 439, name: 'Lira Italino (P)- GVT', unit_cost: 1061.96 }),
    item({ id: 765, name: 'Lira Italino (M)- GVT', unit_cost: 1065.23 })
  ),
  []
);
// Shades of one tile, on one invoice, at one price. Still two products.
assert.deepEqual(
  pairsOf(
    item({ id: 252, name: 'Vega Bianco - A', unit_cost: 648, shipment_ids: [55] }),
    item({ id: 253, name: 'Vega Bianco - B', unit_cost: 648, shipment_ids: [55] })
  ),
  []
);
// A suffixed variant: one name carries a code the other does not.
assert.deepEqual(
  pairsOf(item({ id: 273, name: 'K- 4060 U' }), item({ id: 537, name: 'K 4060' })),
  []
);
assert.deepEqual(
  pairsOf(item({ id: 88, name: 'Venchy Grey C+', grade: 'Commercial' }), item({ id: 694, name: 'Venchy Grey', grade: 'Commercial' })),
  []
);
// The rule must not swallow a real misspelling: the differing tokens are words.
assert.equal(differsOnlyByShortCode('Larchen Nero', 'Larcen Nero'), false);
assert.equal(differsOnlyByShortCode('Florence Gris Endless', 'Florence Grey ( Endless)'), false);
assert.equal(differsOnlyByShortCode('Lira Italino (P)- GVT', 'Lira Italino (M)- GVT'), true);

// Two letters apart is another word, so another tile (the shop's word on it).
assert.deepEqual(pairsOf(item({ id: 1, name: 'Corvane Decor Polished' }), item({ id: 2, name: 'Colmane Decor Polished' })), [], 'two slips');
assert.deepEqual(pairsOf(item({ id: 1, name: 'Tessa Green' }), item({ id: 2, name: 'Tessa Grey' })), [], 'green / grey');
assert.deepEqual(pairsOf(item({ id: 1, name: 'Tessa Gris Endless' }), item({ id: 2, name: 'Tessa Grey Endless' })), [], 'gris / grey');
// Two letters swapped is one slip.
assert.equal(pairsOf(item({ id: 1, name: 'Tessa Bainca' }), item({ id: 2, name: 'Tessa Bianca' })).length, 1, 'swap');

// K in front, J behind, or the K run into the number: one tile when brand, size, grade and finish agree.
assert.equal(tileNumber('K40614'), '40614');
assert.ok(sameTileNumber('K 40614 J', 'K40614'));
const kj = pairsOf(item({ id: 1, name: 'K 40614 J', type: 'Tile', finish: 'Polished' }), item({ id: 2, name: 'K40614', type: 'Tile' }));
assert.equal(kj.length, 1);
assert.equal(kj[0].tier, 'number');
assert.deepEqual(
  pairsOf(item({ id: 1, name: 'K 40614 J', type: 'Tile', finish: 'Polished' }), item({ id: 2, name: 'K40614', type: 'Tile', finish: 'Matte' })),
  [], 'saved finishes differ'
);

// Never bought at a priced receipt: unknown must not read as agreement.
assert.equal(
  pairsOf(item({ id: 1, name: 'Larchen Nero', unit_cost: 0 }), item({ id: 2, name: 'Larcen Nero', unit_cost: 0 }))[0].confidence,
  'check'
);

// Both spellings on one invoice - the case the tab badges, because it is the
// operator keying the same line twice rather than drifting over months.
const oneInvoice = pairsOf(
  item({ id: 1, name: 'Larchen Nero', unit_cost: 1091, shipment_ids: [55] }),
  item({ id: 2, name: 'Larcen Nero', unit_cost: 1091, shipment_ids: [55, 61] })
);
assert.equal(oneInvoice[0].sharesPurchase, true);
assert.equal(oneInvoice[0].confidence, 'likely', 'one invoice listing both is a reason to look, not to merge');

// Different bucket, identical name: a 600x600 and a 600x1200 of one design are
// two products, and Blanco Nieve is legitimately both.
assert.deepEqual(
  pairsOf(item({ id: 1, name: 'Blanco Nieve', size_id: 3 }), item({ id: 2, name: 'Blanco Nieve', size_id: 9 })),
  []
);

// --- one tile number, names made from Tally --------------------------------------
// The hand-entered tile and the two Tally spellings of it: J3 is a series mark,
// K the brand letter, POL the finish. One tile, three rows.
assert.equal(tileNumber('K 40123-J3-POL-DARK'), '40123');
assert.equal(tileNumber('Floor 600x1200 K 40123'), '40123', 'a size is not the tile number');
assert.equal(tileNumber('Plain Tile'), '');
const tile = (over) => item({ type: 'Tile', ...over });
const trio = pairsOf(
  tile({ id: 1, name: '40123 POL Dark', qty: 2 }),
  tile({ id: 2, name: 'K 40123-J3-POL-DARK' }),
  tile({ id: 3, name: 'K-40123- Pol-Dark' }),
);
assert.equal(trio.length, 3);
assert.ok(trio.every((p) => p.tier === 'number' || p.tier === 'identical'));
assert.ok(sameTileNumber('K 40123 Matt-Dark', 'K-40123-MATT'), 'a word on one side only is the longer name');
assert.ok(sameTileNumber('K 40129 J-3PCS', 'K 40129'), 'a piece count is not the design');
// Matt and polished of one number are two tiles.
assert.equal(sameTileNumber('40123 POL Dark', 'K 40123 Matt-Dark'), false);
assert.deepEqual(pairsOf(tile({ id: 1, name: '40123 POL Dark' }), tile({ id: 2, name: 'K-40123-MATT' })), []);
assert.equal(sameTileNumber('K 40170 Polish', 'K 40170 Matt'), false);
// Taps and basins: RG / CG is a colour, so the number rule stays off them.
assert.deepEqual(pairsOf(item({ id: 1, name: '770003 Angle Valve', type: 'Sanitaryware' }), item({ id: 2, name: 'KB-770003-RG Angle Valve', type: 'Sanitaryware' })), []);
// Two designs under one number: each name has a word the other lacks.
assert.equal(sameTileNumber('K 40168 - Magic', 'K 40168 Liner'), false);
assert.equal(sameTileNumber('K 40166 Pentagon', 'K 40166-PLAIN'), false);
// A one-letter code on one side only is still a variant.
assert.equal(sameTileNumber('K 40121', 'K-40121-H/L'), false);
assert.deepEqual(pairsOf(item({ id: 273, name: 'K- 4060 U' }), item({ id: 537, name: 'K 4060' })), []);
// Grade still splits the bucket, whatever the number says.
assert.deepEqual(pairsOf(tile({ id: 1, name: 'K 40123 POL', grade: 'Commercial' }), tile({ id: 2, name: 'K-40123-POL' })), []);

// --- ordering and totals --------------------------------------------------------
const ranked = findDuplicateItemPairs([
  item({ id: 1, name: 'Check Me', unit_cost: 100, qty: 10, last_buy: '2026-01-01' }),
  item({ id: 2, name: 'Check Mo', unit_cost: 130, qty: 10, last_buy: '2026-02-01' }),
  item({ id: 3, name: 'Sure Thing', size_id: 44, unit_cost: 500, qty: 4, last_buy: '2026-01-01' }),
  item({ id: 4, name: 'Sure Thing', size_id: 44, unit_cost: 500, qty: 4, last_buy: '2026-02-01' }),
]);
assert.equal(ranked.length, 2);
assert.equal(ranked[0].confidence, 'certain', 'the certain pair leads');
assert.equal(ranked[1].confidence, 'check');

// A product in three pairs must not have its stock counted three times.
const shared = findDuplicateItemPairs([
  item({ id: 10, name: 'Trio Uno', unit_cost: 100, qty: 5, last_buy: '2026-01-01' }),
  item({ id: 11, name: 'Trio Una', unit_cost: 100, qty: 5, last_buy: '2026-02-01' }),
  item({ id: 12, name: 'Trio Uno', unit_cost: 100, qty: 5, last_buy: '2026-03-01' }),
]);
assert.equal(shared.length, 3);
const summary = summarizeDuplicateItems(shared);
assert.equal(summary.productCount, 3);
assert.equal(summary.pairCount, 3);
assert.equal(summary.strandedValue, 1000, 'two distinct strays at 5 x 100, not three pairs x 500');

assert.deepEqual(findDuplicateItemPairs([]), []);
assert.deepEqual(findDuplicateItemPairs(null), []);

console.log('stock-duplicate-items: ok');
