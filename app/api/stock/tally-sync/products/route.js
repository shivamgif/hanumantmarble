import { NextResponse } from 'next/server';
import { normalizeText, stockRoute, upsertNamedRecord } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { logAudit } from '@/lib/audit-logger';
import { tallyAdminGuard } from '@/lib/tally-sync';
import { fixCandidates, nameKey, proposeGroup, sizeOf, unitKind, wordCounts } from '@/lib/tally-products.mjs';

// Settings → Tally → Products, part 1 (Phase 2B): spelling fixes for Tally's
// words, and what each Tally stock group is in the app (brand, type, division).
// Proposals are computed here; only what a person confirms is stored.
const json = (body, status = 200) => NextResponse.json(body, { status });
const WORD = /^[A-Z]{3,30}$/;
const groupKey = (group, unit) => `${group ?? ''}\t${unit ?? ''}`;

// Items worth a product: in Tally's latest list with stock, or sold/bought this year.
const ACTIVE_ITEMS = `SELECT i.name, i.stock_group, i.unit FROM tally_items i
  WHERE i.in_tally AND (COALESCE(i.closing_qty, 0) <> 0 OR EXISTS (SELECT 1 FROM tally_voucher_lines l WHERE l.tally_item = i.name))`;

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
  const [tallyNames, appNames, decided, active, appItems, links, fixes, named] = await Promise.all([
    sql('SELECT name FROM tally_items WHERE in_tally'),
    sql('SELECT name FROM stock_items WHERE is_active'),
    sql(`SELECT f.word, f.fix, f.confirmed_at, u.name AS confirmed_by FROM tally_word_fixes f
           LEFT JOIN stock_app_users u ON u.id = f.confirmed_by_user_id ORDER BY f.confirmed_at DESC`),
    sql(ACTIVE_ITEMS),
    sql(`SELECT i.name, s.label AS size, i.division_id FROM stock_items i LEFT JOIN stock_sizes s ON s.id = i.size_id
          WHERE i.is_active AND i.division_id IS NOT NULL`),
    sql(`SELECT l.tally_name, l.target_id, l.meta, l.confirmed_at, u.name AS confirmed_by FROM tally_links l
           LEFT JOIN stock_app_users u ON u.id = l.confirmed_by_user_id WHERE l.kind = 'group'`),
    fixesMap(),
    lists(),
  ]);

  // Spelling: Tally's words against themselves and the app's own (correct) names.
  const names = [...tallyNames, ...appNames].map((r) => r.name);
  const candidates = fixCandidates(wordCounts(names), new Set(decided.map((d) => d.word))).slice(0, 400);
  const want = new Set(candidates.map((c) => c.word));
  const example = new Map();
  for (const { name } of tallyNames) {
    for (const w of name.toUpperCase().match(/[A-Z]+/g) || []) if (want.has(w) && !example.has(w)) example.set(w, name);
  }

  // Groups: each stock group × unit of the active items, with what the app already holds for them.
  const appDivision = new Map();
  for (const a of appItems) appDivision.set(`${nameKey(a.name, fixes)}|${a.size ?? ''}`, Number(a.division_id));
  const groups = new Map();
  for (const i of active) {
    const k = groupKey(i.stock_group, i.unit);
    if (!groups.has(k)) groups.set(k, { group: i.stock_group ?? '', unit: i.unit ?? '', names: [], matched: new Map() });
    const g = groups.get(k);
    g.names.push(i.name);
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
        group: g.group, unit: g.unit, items: g.names.length, examples: g.names.slice(0, 3),
        proposal: proposeGroup(g, { ...named, matchedDivisions: g.matched }),
        link: l ? { typeId: Number(l.target_id), brandId: l.meta?.brandId ?? null, divisionId: l.meta?.divisionId ?? null, by: l.confirmed_by, at: l.confirmed_at } : null,
      };
    }),
    ...named,
  };
}

export const GET = stockRoute(async function GET(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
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
  const seen = new Set((await sql('SELECT DISTINCT stock_group, unit FROM tally_items WHERE in_tally')).map((r) => groupKey(r.stock_group, r.unit)));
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

const ACTIONS = { fix_words: fixWords, undo_word: undoWord, link_groups: linkGroups };

export const PATCH = stockRoute(async function PATCH(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const body = await request.json().catch(() => ({}));
  const run = ACTIONS[body.action];
  if (!run) return json({ error: `Unknown action "${body.action}".` }, 400);
  return run(body, gate.appUser, request);
});
