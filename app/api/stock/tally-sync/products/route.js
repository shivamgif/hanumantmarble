import { NextResponse } from 'next/server';
import { normalizeText, stockRoute, upsertNamedRecord } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { logAudit } from '@/lib/audit-logger';
import { tallyAdminGuard } from '@/lib/tally-sync';
import { generateSku, upsertItemMaster } from '@/lib/item-master';
import { sellerFilter } from '@/lib/stock-analytics-sql.mjs';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import { syncTallyDraftsSince } from '@/lib/tally-drafts';
import {
  cleanName, finishFromName, fixCandidates, gradeOf, indexProducts, itemType, itemUnit, nameKey, piecesGuess, piecesOf, proposeGroup, proposeProduct, sameProductKey, sizeOf, unitKind, wordCounts,
} from '@/lib/tally-products.mjs';

// Settings → Tally → Products (Phase 2B): spelling fixes for Tally's words, what
// each Tally stock group is in the app (brand, type, division), and which app
// product each Tally item is (match, pick or create). Proposals are computed
// here; only what a person confirms is stored.
const json = (body, status = 200) => NextResponse.json(body, { status });
const WORD = /^[A-Z]{3,30}$/;
const groupKey = (group, unit) => `${group ?? ''}\t${unit ?? ''}`;

// Items worth a product: in Tally's latest list with stock, or sold/bought this year (or already linked).
const ACTIVE_ITEMS = `SELECT i.name, i.stock_group, i.unit, i.closing_qty,
    EXISTS (SELECT 1 FROM tally_voucher_lines l WHERE l.tally_item = i.name) AS moved FROM tally_items i
  WHERE i.in_tally AND (COALESCE(i.closing_qty, 0) <> 0 OR EXISTS (SELECT 1 FROM tally_voucher_lines l WHERE l.tally_item = i.name)
    OR EXISTS (SELECT 1 FROM tally_links k WHERE k.kind = 'item' AND k.tally_name = i.name))`;
const PRODUCTS = `SELECT i.id, i.name, s.label AS size_label, i.pieces_per_box, i.grade, i.unit_of_measure, i.brand_id, i.division_id
  FROM stock_items i LEFT JOIN stock_sizes s ON s.id = i.size_id WHERE i.is_active`;
const CATEGORY_UOM = { tile: 'box', bag: 'bag', stone: 'sqft' };
const GRADES = ['Premium', 'Commercial', 'Standard'];

/**
 * Every active Tally item with its confirmed link or a proposal. A match that
 * another Tally item shares (proposed or linked) is marked shared: Tally keeps
 * some designs twice (with and without "GVT"), so a person decides those.
 */
async function itemRows(fixes) {
  const [items, products, links] = await Promise.all([
    sql(ACTIVE_ITEMS),
    sql(PRODUCTS),
    sql(`SELECT l.tally_name, l.target_id, l.confirmed_at, u.name AS confirmed_by FROM tally_links l
           LEFT JOIN stock_app_users u ON u.id = l.confirmed_by_user_id WHERE l.kind = 'item'`),
  ]);
  const index = indexProducts(products, fixes);
  const link = new Map(links.map((l) => [l.tally_name, l]));
  const rows = items.map((i) => {
    const l = link.get(i.name);
    const unit = itemUnit(i.unit ?? '', i.name);
    return {
      name: i.name, group: i.stock_group ?? '', unit, closing: Number(i.closing_qty ?? 0), moved: Boolean(i.moved),
      link: l ? { targetId: Number(l.target_id), by: l.confirmed_by, at: l.confirmed_at } : null,
      proposal: l ? null : proposeProduct({ ...i, unit }, index, fixes),
    };
  });
  const uses = new Map();
  const count = (id) => uses.set(id, (uses.get(id) || 0) + 1);
  for (const l of links) count(Number(l.target_id));
  for (const r of rows) if (r.proposal?.kind === 'match') count(r.proposal.id);
  for (const r of rows) if (r.proposal?.kind === 'match' && uses.get(r.proposal.id) > 1) r.proposal.shared = true;
  return { rows, index, products };
}

// Where a row stands: linked, or the kind of proposal (a checked or shared match counts as 'check').
const stateOf = (r) => (r.link ? 'linked' : r.proposal.kind === 'match' && (r.proposal.check || r.proposal.shared) ? 'check' : r.proposal.kind);

async function fixesMap() {
  const rows = await sql('SELECT word, fix FROM tally_word_fixes');
  return new Map(rows.filter((r) => r.fix).map((r) => [r.word, r.fix]));
}

async function lists() {
  const [brands, types, divisions] = await Promise.all([
    sql('SELECT id, name FROM stock_brands WHERE is_active ORDER BY name'),
    sql('SELECT id, name, category, unit_label, uqc FROM stock_types WHERE is_active ORDER BY name'),
    sql('SELECT id, name FROM stock_divisions WHERE is_active ORDER BY name'),
  ]);
  const ids = (rows) => rows.map((r) => ({ ...r, id: Number(r.id) }));
  return { brands: ids(brands), types: ids(types), divisions: ids(divisions) };
}

async function productsView() {
  const fixes = await fixesMap();
  const [tallyNames, decided, items, links, named, gaps] = await Promise.all([
    sql('SELECT name FROM tally_items WHERE in_tally'),
    sql(`SELECT f.word, f.fix, f.confirmed_at, u.name AS confirmed_by FROM tally_word_fixes f
           LEFT JOIN stock_app_users u ON u.id = f.confirmed_by_user_id ORDER BY f.confirmed_at DESC`),
    itemRows(fixes),
    sql(`SELECT l.tally_name, l.target_id, l.meta, l.confirmed_at, u.name AS confirmed_by FROM tally_links l
           LEFT JOIN stock_app_users u ON u.id = l.confirmed_by_user_id WHERE l.kind = 'group'`),
    lists(),
    divisionGaps(),
  ]);
  const appItems = items.products;

  // Spelling: Tally's words against themselves and the app's own (correct) names.
  // App products linked to a Tally item are left out: one made from Tally keeps its slips until fixed.
  const linked = new Set(items.rows.map((r) => r.link?.targetId).filter(Boolean));
  const names = [...tallyNames, ...appItems.filter((p) => !linked.has(Number(p.id)))].map((r) => r.name);
  const candidates = fixCandidates(wordCounts(names), new Set(decided.map((d) => d.word))).slice(0, 400);
  const want = new Set(candidates.map((c) => c.word));
  const example = new Map();
  for (const { name } of tallyNames) {
    for (const w of name.toUpperCase().match(/[A-Z]+/g) || []) if (want.has(w) && !example.has(w)) example.set(w, name);
  }

  // Groups: each stock group × unit of the active items, with what the app already holds for them.
  const appDivision = new Map();
  for (const a of appItems) if (a.division_id) appDivision.set(`${nameKey(a.name, fixes)}|${sizeOf(a.size_label) ?? ''}`, Number(a.division_id));
  const groups = new Map();
  for (const i of items.rows) {
    const k = groupKey(i.group, i.unit);
    if (!groups.has(k)) groups.set(k, { group: i.group, unit: i.unit, names: [], matched: new Map(), states: {} });
    const g = groups.get(k);
    g.names.push(i.name);
    g.states[stateOf(i)] = (g.states[stateOf(i)] || 0) + 1;
    const d = appDivision.get(`${nameKey(i.name, fixes)}|${sizeOf(i.name) ?? ''}`);
    if (d) g.matched.set(d, (g.matched.get(d) || 0) + 1);
  }
  const link = new Map(links.map((l) => [l.tally_name, l]));
  return {
    words: candidates.map((c) => ({ ...c, example: example.get(c.word) ?? null })),
    decided,
    groups: [...groups.values()].sort((a, b) => b.names.length - a.names.length).map((g) => {
      const l = link.get(groupKey(g.group, g.unit));
      return {
        group: g.group, unit: g.unit, items: g.names.length, examples: g.names.slice(0, 3), products: g.states,
        proposal: proposeGroup(g, { ...named, matchedDivisions: g.matched }),
        link: l ? { typeId: Number(l.target_id), brandId: l.meta?.brandId ?? null, divisionId: l.meta?.divisionId ?? null, by: l.confirmed_by, at: l.confirmed_at } : null,
      };
    }),
    gaps,
    ...named,
  };
}

/**
 * One group's items for the Products section: link or proposal, what "create"
 * would make, and the app products the rows name (plus all of that kind, to link by hand).
 */
async function groupItems(key) {
  const fixes = await fixesMap();
  const [{ rows, index, products }, [groupLink]] = await Promise.all([
    itemRows(fixes),
    sql(`SELECT l.meta, t.name AS type FROM tally_links l LEFT JOIN stock_types t ON t.id = l.target_id
          WHERE l.kind = 'group' AND l.tally_name = $1`, [key]),
  ]);
  const mine = rows.filter((r) => groupKey(r.group, r.unit) === key);
  if (!mine.length) return null;
  const category = unitKind(mine[0].unit).category;
  const brandId = groupLink?.meta?.brandId ?? null;
  const sharedBy = new Map();
  for (const r of rows) {
    const id = r.link?.targetId ?? (r.proposal?.kind === 'match' ? r.proposal.id : null);
    if (id) sharedBy.set(id, [...(sharedBy.get(id) || []), r.name]);
  }
  return {
    groupLinked: Boolean(groupLink),
    rows: mine.map((r) => {
      const size = category === 'tile' ? sizeOf(r.name) : null;
      const pieces = category === 'tile' ? piecesOf(r.name) : null;
      const guess = category === 'tile' && !pieces ? piecesGuess(index, size, brandId) : null;
      const id = r.link?.targetId ?? (r.proposal?.kind === 'match' ? r.proposal.id : null);
      return {
        ...r,
        state: stateOf(r),
        others: id ? sharedBy.get(id).filter((n) => n !== r.name) : [],
        create: {
          name: cleanName(r.name, fixes, { tile: category === 'tile' }), size, pieces: pieces ?? guess, piecesGuessed: !pieces && guess != null,
          grade: category === 'tile' ? gradeOf(r.name) : null,
          type: groupLink?.type && category !== 'tile' ? itemType(r.name, groupLink.type) : null,
          // Negative in Tally and never on a stored sale or purchase: left unticked (decided 2026-12-10).
          doubtful: r.closing < 0 && !r.moved,
        },
      };
    }),
    products: products.filter((p) => p.unit_of_measure === CATEGORY_UOM[category]).map((p) => ({
      id: Number(p.id), name: p.name, size: p.size_label, pieces: p.pieces_per_box, grade: p.grade,
    })),
  };
}

// Salespeople whose Tally sales this year include products of a division they don't have:
// dispatches for them would be refused on the division rule (Phase 4 drafts too).
async function divisionGaps() {
  return sql(`SELECT u.id AS user_id, u.name, d.id AS division_id, d.name AS division, COUNT(*)::int AS lines
    FROM tally_voucher_lines l
    JOIN tally_vouchers v ON v.id = l.voucher_id AND v.kind = 'sale' AND v.voucher_date >= CURRENT_DATE - 365
    JOIN tally_links s ON s.kind = 'salesman' AND s.tally_name = v.salesman_raw
    JOIN tally_links k ON k.kind = 'item' AND k.tally_name = l.tally_item
    JOIN stock_items i ON i.id = k.target_id
    JOIN stock_divisions d ON d.id = i.division_id
    JOIN stock_app_users u ON u.id = s.target_id
   WHERE NOT EXISTS (SELECT 1 FROM stock_user_divisions ud WHERE ud.user_id = u.id AND ud.division_id = d.id)
   GROUP BY u.id, u.name, d.id, d.name ORDER BY lines DESC`);
}

export const GET = stockRoute(async function GET(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const group = new URL(request.url).searchParams.get('group');
  if (group != null) {
    const view = await groupItems(group);
    return view ? json(view) : json({ error: 'No Tally items in that group.' }, 404);
  }
  return json(await productsView());
});

/** Words a person decided: { word, fix } (fix null = the word is right as it is). */
async function fixWords(body, user, request) {
  const rows = Array.isArray(body.words) ? body.words : [];
  if (!rows.length || rows.length > 500) return json({ error: 'Send the words (at most 500 at a time).' }, 400);
  const clean = [];
  for (const r of rows) {
    const word = String(r.word ?? '').trim().toUpperCase();
    const fix = r.fix == null ? null : normalizeText(r.fix).toUpperCase();
    if (!WORD.test(word)) return json({ error: `"${r.word}" is not a word from Tally's names.` }, 400);
    if (fix !== null && (!/^[A-Z][A-Z ]{0,39}$/.test(fix) || fix === word)) return json({ error: `Check the correction for "${word}".` }, 400);
    clean.push({ word, fix });
  }
  await sql(
    `INSERT INTO tally_word_fixes (word, fix, confirmed_by_user_id)
     SELECT x.word, x.fix, $3 FROM unnest($1::text[], $2::text[]) AS x(word, fix)
     ON CONFLICT (tenant_id, word) DO UPDATE SET fix = EXCLUDED.fix, confirmed_by_user_id = EXCLUDED.confirmed_by_user_id, confirmed_at = NOW()`,
    [clean.map((c) => c.word), clean.map((c) => c.fix), user.id]
  );
  await logAudit({ action: 'tally_fix_words', entityType: 'tally_word_fixes', entityId: null, userId: user.id, userEmail: user.email,
    changes: { words: clean }, details: `${clean.length} Tally word${clean.length === 1 ? '' : 's'} decided`, request });
  return json({ ok: true, decided: clean.length });
}

async function undoWord(body, user, request) {
  const word = String(body.word ?? '').toUpperCase();
  const [gone] = await sql('DELETE FROM tally_word_fixes WHERE word = $1 RETURNING word, fix', [word]);
  if (!gone) return json({ error: `"${word}" was not decided.` }, 404);
  await logAudit({ action: 'tally_undo_word', entityType: 'tally_word_fixes', entityId: null, userId: user.id, userEmail: user.email,
    changes: gone, details: word, request });
  return json({ ok: true });
}

// An existing row by name (any case), else a new one. Never renames what exists.
async function named(table, choice, extra = {}) {
  if (choice?.id) {
    const [row] = await sql(`SELECT * FROM ${table} WHERE id = $1 AND is_active`, [Number(choice.id)]);
    return row ?? null;
  }
  const name = normalizeText(choice?.create).slice(0, 60);
  if (name.length < 2) return null;
  const [row] = await sql(`SELECT * FROM ${table} WHERE lower(name) = lower($1)`, [name]);
  return row ?? upsertNamedRecord({ table, value: name, extra });
}

/**
 * Confirms what Tally stock groups are: { groups: [{ group, unit, brand, type, division }] },
 * each choice { id } or { create: name }. Stored as tally_links kind 'group',
 * tally_name "group<TAB>unit", target = the type, meta = { brandId, divisionId }.
 */
async function linkGroups(body, user, request) {
  const rows = Array.isArray(body.groups) ? body.groups : [];
  if (!rows.length || rows.length > 200) return json({ error: 'Send the groups (at most 200 at a time).' }, 400);
  const seen = new Set((await sql('SELECT stock_group, unit, name FROM tally_items WHERE in_tally')).map((r) => groupKey(r.stock_group, itemUnit(r.unit, r.name))));
  const done = [];
  for (const r of rows) {
    const name = groupKey(r.group, r.unit);
    const label = `${normalizeText(r.group) || 'no group'} (${r.unit || 'no unit'})`;
    if (!seen.has(name)) return json({ error: `${label} is not a Tally stock group the app has seen.` }, 400);
    const kind = unitKind(r.unit);
    const brand = await named('stock_brands', r.brand);
    const type = await named('stock_types', r.type, { category: kind.category, unit_label: kind.unitLabel, uqc: kind.uqc });
    const division = await named('stock_divisions', r.division);
    if (!brand || !type || !division) return json({ error: `Pick the brand, type and division for ${label}.` }, 400);
    if (type.category !== kind.category) return json({ error: `"${type.name}" is a ${type.category} type; ${label} needs a ${kind.category} type.` }, 400);
    const meta = { brandId: Number(brand.id), divisionId: Number(division.id) };
    await sql(
      `INSERT INTO tally_links (kind, tally_name, target_id, meta, confirmed_by_user_id) VALUES ('group', $1, $2, $3, $4)
       ON CONFLICT (tenant_id, kind, tally_name) DO UPDATE SET target_id = EXCLUDED.target_id, meta = EXCLUDED.meta,
         confirmed_by_user_id = EXCLUDED.confirmed_by_user_id, confirmed_at = NOW()`,
      [name, Number(type.id), JSON.stringify(meta), user.id]
    );
    done.push({ group: r.group, unit: r.unit, brand: brand.name, type: type.name, division: division.name });
  }
  await logAudit({ action: 'tally_link_groups', entityType: 'tally_links', entityId: null, userId: user.id, userEmail: user.email,
    changes: { groups: done }, details: `${done.length} Tally stock group${done.length === 1 ? '' : 's'} linked`, request });
  return json({ ok: true, linked: done.length });
}

// The Tally items named in a request, with their unit (as itemUnit counts it), its kind and their group's link.
async function tallyItemsNamed(names) {
  const [rows, groups] = await Promise.all([
    sql(
      `SELECT i.name, i.stock_group, i.unit, k.target_id AS linked_to
         FROM tally_items i LEFT JOIN tally_links k ON k.kind = 'item' AND k.tally_name = i.name
        WHERE i.in_tally AND i.name = ANY($1::text[])`,
      [names]
    ),
    sql(`SELECT tally_name, target_id, meta FROM tally_links WHERE kind = 'group'`),
  ]);
  const group = new Map(groups.map((g) => [g.tally_name, g]));
  return new Map(rows.map((r) => {
    const unit = itemUnit(r.unit, r.name);
    const g = group.get(groupKey(r.stock_group, unit));
    return [r.name, { ...r, unit, type_id: g?.target_id ?? null, meta: g?.meta ?? null, category: unitKind(unit).category }];
  }));
}

/** Confirms which app product each Tally item is: { items: [{ tallyName, targetId }] }. Re-linking changes the link. */
async function linkItems(body, user, request) {
  const rows = Array.isArray(body.items) ? body.items : [];
  if (!rows.length || rows.length > 1000) return json({ error: 'Send the items to link (at most 1,000 at a time).' }, 400);
  const tally = await tallyItemsNamed(rows.map((r) => String(r.tallyName ?? '')));
  const targets = new Map((await sql(`${PRODUCTS} AND i.id = ANY($1::bigint[])`, [rows.map((r) => Number(r.targetId) || 0)])).map((p) => [Number(p.id), p]));
  for (const r of rows) {
    const t = tally.get(String(r.tallyName ?? ''));
    const p = targets.get(Number(r.targetId));
    if (!t) return json({ error: `"${r.tallyName}" is not in Tally's item list.` }, 400);
    if (!p) return json({ error: `Pick the app product for "${t.name}".` }, 400);
    if (p.unit_of_measure !== CATEGORY_UOM[t.category]) return json({ error: `"${p.name}" is not counted the way Tally counts "${normalizeText(t.name)}" (${t.unit}).` }, 400);
  }
  await sql(
    `INSERT INTO tally_links (kind, tally_name, target_id, confirmed_by_user_id)
     SELECT 'item', x.name, x.target, $3 FROM unnest($1::text[], $2::bigint[]) AS x(name, target)
     ON CONFLICT (tenant_id, kind, tally_name) DO UPDATE SET target_id = EXCLUDED.target_id,
       confirmed_by_user_id = EXCLUDED.confirmed_by_user_id, confirmed_at = NOW()`,
    [rows.map((r) => String(r.tallyName)), rows.map((r) => Number(r.targetId)), user.id]
  );
  await logAudit({ action: 'tally_link_items', entityType: 'tally_links', entityId: null, userId: user.id, userEmail: user.email,
    changes: { items: rows.map((r) => ({ tallyName: r.tallyName, targetId: Number(r.targetId) })) },
    details: `${rows.length} Tally item${rows.length === 1 ? '' : 's'} linked`, request });
  return json({ ok: true, linked: rows.length });
}

/**
 * Makes app products from Tally items and links them: { items: [{ tallyName, name, size?, pieces?, grade? }] }.
 * Brand, type and division come from the confirmed group map. A name the app
 * already has (same size and grade for tiles) is refused: link that product instead.
 */
async function createItems(body, user, request) {
  const rows = Array.isArray(body.items) ? body.items : [];
  // About 10 queries a product: 50 stays well inside the function's time limit (the screen sends 20).
  if (!rows.length || rows.length > 50) return json({ error: 'Send the items to create (at most 50 at a time).' }, 400);
  const tally = await tallyItemsNamed(rows.map((r) => String(r.tallyName ?? '')));
  const named = await lists();
  const made = [];
  const madeNow = new Map(); // same product twice in one batch: made once, both linked
  for (const r of rows) {
    const t = tally.get(String(r.tallyName ?? ''));
    if (!t) return json({ error: `"${r.tallyName}" is not in Tally's item list.` }, 400);
    const label = normalizeText(t.name);
    if (t.linked_to) return json({ error: `"${label}" is already linked to an app product.` }, 409);
    if (!t.type_id) return json({ error: `Confirm the stock group of "${label}" first (${normalizeText(t.stock_group) || 'no group'}, ${t.unit}).` }, 400);
    const name = normalizeText(r.name).slice(0, 80);
    if (name.length < 2) return json({ error: `Name the product for "${label}".` }, 400);
    const tile = t.category === 'tile';
    const size = tile ? sizeOf(r.size) : null;
    const pieces = tile ? Number(r.pieces) : null;
    const grade = tile && r.grade ? String(r.grade) : null;
    if (tile && !size) return json({ error: `Give the size of "${label}" (e.g. 600x1200).` }, 400);
    if (tile && !(Number.isInteger(pieces) && pieces >= 1 && pieces <= 50)) return json({ error: `Give the pieces per box of "${label}".` }, 400);
    if (grade && !GRADES.includes(grade)) return json({ error: `"${grade}" is not a grade.` }, 400);
    const same = `${sameProductKey({ name, size, grade })}|${t.category}`;
    if (madeNow.has(same)) {
      await sql(`INSERT INTO tally_links (kind, tally_name, target_id, confirmed_by_user_id) VALUES ('item', $1, $2, $3)`, [t.name, madeNow.get(same), user.id]);
      made.push({ tallyName: t.name, itemId: madeNow.get(same), name, size, pieces, grade, sameAsAbove: true });
      continue;
    }

    const [clash] = await sql(
      `SELECT i.name FROM stock_items i LEFT JOIN stock_sizes s ON s.id = i.size_id
        WHERE i.is_active AND regexp_replace(lower(i.name), '[^a-z0-9]', '', 'g') = regexp_replace(lower($1), '[^a-z0-9]', '', 'g') AND i.unit_of_measure = $2
          AND ($3::text IS NULL OR replace(lower(s.label), ' ', '') IN ($3, $4)) AND ($5::text IS NULL OR i.grade IS NOT DISTINCT FROM $5)`,
      [name, CATEGORY_UOM[t.category], size, size && size.split('x').reverse().join('x'), grade]
    );
    if (clash) return json({ error: `The app already has "${clash.name}"${size ? ` ${size}` : ''}: link "${label}" to it instead.` }, 409);

    const byId = (list, id) => named[list].find((x) => x.id === Number(id))?.name;
    const brandName = byId('brands', t.meta?.brandId);
    const groupType = byId('types', t.type_id);
    const typeName = tile ? groupType : itemType(t.name, groupType);
    // Same code (SKU) as a product made earlier: never overwrite it from here (the purchase upsert would).
    const [sameSku] = await sql('SELECT name FROM stock_items WHERE sku = $1', [generateSku({ brandName, typeName, sizeLabel: size, itemName: name, grade })]);
    if (sameSku) return json({ error: `"${sameSku.name}" already has the code "${name}" would get: link "${label}" to it instead.` }, 409);
    const [w, l] = size ? size.split('x').map(Number) : [null, null];
    const [sizeRow] = size ? await sql('SELECT width_mm, length_mm, thickness_mm FROM stock_sizes WHERE label = $1', [size]) : [];
    const item = await upsertItemMaster({
      itemName: name,
      itemCategory: t.category,
      brandName,
      typeName,
      divisionName: byId('divisions', t.meta?.divisionId),
      sizeLabel: size,
      widthMm: sizeRow?.width_mm ?? w,
      lengthMm: sizeRow?.length_mm ?? l,
      thicknessMm: sizeRow?.thickness_mm ?? null,
      piecesPerBox: pieces,
      grade,
      finish: tile ? finishFromName(t.name) : null,
    });
    await sql(
      `INSERT INTO tally_links (kind, tally_name, target_id, confirmed_by_user_id) VALUES ('item', $1, $2, $3)`,
      [t.name, item.id, user.id]
    );
    made.push({ tallyName: t.name, itemId: Number(item.id), name, size, pieces, grade, type: typeName });
    madeNow.set(same, Number(item.id));
  }
  await logAudit({ action: 'tally_create_items', entityType: 'stock_items', entityId: made[0].itemId, userId: user.id, userEmail: user.email,
    changes: { items: made }, details: `${made.length} product${made.length === 1 ? '' : 's'} made from Tally`, request });
  return json({ ok: true, created: made.filter((m) => !m.sameAsAbove).length, linkedToSame: made.filter((m) => m.sameAsAbove).length });
}

/** Gives a salesperson a division their Tally sales need: { userId, divisionId }. */
async function giveDivision(body, user, request) {
  const caps = await getStockSchemaCapabilities();
  const [seller] = await sql(`SELECT u.id, u.name FROM stock_app_users u WHERE u.id = $1 AND u.status = 'active' AND ${sellerFilter(caps, 'u')}`, [Number(body.userId) || 0]);
  const [division] = await sql('SELECT id, name FROM stock_divisions WHERE id = $1 AND is_active', [Number(body.divisionId) || 0]);
  if (!seller || !division) return json({ error: 'Pick an active salesperson and division.' }, 400);
  await sql('INSERT INTO stock_user_divisions (user_id, division_id) VALUES ($1, $2) ON CONFLICT (user_id, division_id) DO NOTHING', [seller.id, division.id]);
  await logAudit({ action: 'tally_give_division', entityType: 'stock_app_users', entityId: seller.id, userId: user.id, userEmail: user.email,
    changes: { division: division.name }, details: `${seller.name}: ${division.name}`, request });
  return json({ ok: true });
}

const ACTIONS = { fix_words: fixWords, undo_word: undoWord, link_groups: linkGroups, link_items: linkItems, create_items: createItems, give_division: giveDivision };

export const PATCH = stockRoute(async function PATCH(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const body = await request.json().catch(() => ({}));
  const run = ACTIONS[body.action];
  if (!run) return json({ error: `Unknown action "${body.action}".` }, 400);
  const response = await run(body, gate.appUser, request);
  // Sales that waited on these items can now become To load items.
  if (response.ok && ['link_items', 'create_items'].includes(body.action)) {
    await syncTallyDraftsSince('2000-01-01', { items: body.items.map((r) => String(r.tallyName ?? '')) });
  }
  return response;
});
