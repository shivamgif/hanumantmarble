#!/usr/bin/env node
/**
 * The opening split. Right after per-godown stock went live, all stock sat at
 * the default godown (Adhar Khera). This moves what was counted at each other
 * godown out of the default one and into it, with a movement for each
 * ('opening_split'). It never creates stock: a godown gets at most what is
 * left at the default godown, and any shortfall is listed. Dry run unless --apply.
 *
 *   npm run db:split-opening-stock -- --tenant 1 counts.csv            what would move
 *   npm run db:split-opening-stock -- --tenant 1 counts.csv --apply    move it
 *   on prod: DATABASE_URL=$(netlify env:get DATABASE_URL --context production) node scripts/split-opening-stock.mjs ...
 *
 * counts.csv, one row per item per godown (a header row, columns in any order):
 *   godown,item,boxes,pieces,broken,sqft
 *   Vrindavan,TILE-SKU-1,40,2,1,
 *   Vrindavan,Kota Stone Brown,,,,350.5
 * item = the app's SKU or its exact name. Blank = 0. Rows for the default
 * godown itself are ignored: what is not moved stays there.
 *
 * Runs as the app login (DATABASE_URL, row level security on), one transaction:
 * any failure moves nothing.
 */
import { readFile } from 'node:fs/promises';
import { sql, withTenant } from '../lib/db.js';
import { lockItems, moveStock } from '../lib/location-stock.js';
import { describeQty, splitPlan } from '../lib/location-stock.mjs';
import { typedAmount } from '../lib/stock-count.mjs';

const args = process.argv.slice(2);
const tenantId = Number(args[args.indexOf('--tenant') + 1]);
const file = args.find((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--tenant');
const apply = args.includes('--apply');
if (!(tenantId > 0) || !file) {
  console.error('Usage: split-opening-stock.mjs --tenant <id> <counts.csv> [--apply] [--again]');
  process.exit(1);
}

/** Minimal CSV: commas, double quotes around fields that hold commas or quotes. */
function parseCsv(text) {
  const rows = [];
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted && ch === '"' && line[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = !quoted;
      else if (ch === ',' && !quoted) { cells.push(cell); cell = ''; } else cell += ch;
    }
    cells.push(cell);
    rows.push(cells.map((value) => value.trim()));
  }
  return rows;
}

const key = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
const [header, ...body] = parseCsv(await readFile(file, 'utf8'));
const col = Object.fromEntries(header.map((name, i) => [key(name), i]));
for (const name of ['godown', 'item']) {
  if (col[name] == null) throw new Error(`The CSV needs a "${name}" column. Found: ${header.join(', ')}`);
}
const cell = (row, name) => (col[name] == null ? '' : row[col[name]] ?? '');

const response = await withTenant(tenantId, async () => {
  const godowns = await sql(`SELECT id, name, is_stock_default FROM stock_locations WHERE is_active AND location_type IN ('warehouse', 'yard')`);
  const main = godowns.find((g) => g.is_stock_default);
  if (!main) throw new Error(`Tenant ${tenantId} has no default godown.`);
  const godownByName = new Map(godowns.map((g) => [key(g.name), g]));
  const allItems = await sql('SELECT id, sku, name, unit_of_measure, pieces_per_box FROM stock_items');
  const bySku = new Map(allItems.map((item) => [key(item.sku), item]));
  const byName = new Map();
  for (const item of allItems) byName.set(key(item.name), byName.has(key(item.name)) ? 'ambiguous' : item);

  const problems = [];
  const targets = [];
  body.forEach((row, index) => {
    const where = `row ${index + 2}`;
    const godown = godownByName.get(key(cell(row, 'godown')));
    const item = bySku.get(key(cell(row, 'item'))) || byName.get(key(cell(row, 'item')));
    if (!godown) return problems.push(`${where}: no godown called "${cell(row, 'godown')}"`);
    if (!item) return problems.push(`${where}: no item "${cell(row, 'item')}"`);
    if (item === 'ambiguous') return problems.push(`${where}: several items are called "${cell(row, 'item')}": use the SKU`);
    try {
      const amount = typedAmount(item, { whole: cell(row, 'boxes'), pieces: cell(row, 'pieces'), broken: cell(row, 'broken'), sqft: cell(row, 'sqft') });
      if (amount) targets.push({ itemId: Number(item.id), locationId: Number(godown.id), ...amount });
    } catch (error) {
      problems.push(`${where}: ${error.message}`);
    }
  });

  const ids = [...new Set(targets.map((t) => t.itemId))];
  const balances = await sql('SELECT * FROM stock_location_stock WHERE location_id = $1 AND item_id = ANY($2::bigint[])', [main.id, ids]);
  const itemById = new Map(allItems.map((item) => [Number(item.id), { ...item, id: Number(item.id) }]));
  const entries = new Map(ids.map((id) => [id, { item: itemById.get(id), balance: balances.find((b) => Number(b.item_id) === id) }]));
  const { moves, short } = splitPlan(entries, targets, main.id);

  const name = new Map(godowns.map((g) => [Number(g.id), g.name]));
  const show = (item, { main: qty, broken }) => `${describeQty(item, qty, { pieces: true })}${broken ? ` + ${broken} broken` : ''}`;
  for (const [id, godownName] of name) {
    const here = moves.filter((m) => m.locationId === id);
    if (here.length) console.log(`${godownName}: ${here.length} items move in from ${main.name}`);
  }
  for (const s of short) {
    const item = itemById.get(s.itemId);
    console.log(`  short: ${item.sku} at ${name.get(s.locationId)}: counted ${show(item, s.wanted)}, only ${show(item, s.got)} left at ${main.name}`);
  }
  for (const p of problems) console.log(`  skipped ${p}`);
  console.log(`${moves.length} moves, ${short.length} short, ${problems.length} rows skipped.`);

  if (!apply) {
    console.log('Dry run: nothing moved. Add --apply to move it.');
    return new Response(null, { status: 200 });
  }
  const [{ done }] = await sql(`SELECT COUNT(*)::int AS done FROM stock_movements WHERE source_type = 'opening_split'`);
  if (done && !args.includes('--again')) {
    console.error(`An opening split was already applied (${done} movements). Add --again to run another on top of it.`);
    return new Response(null, { status: 409 });
  }

  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  await lockItems(moves.map((m) => m.itemId));
  for (const move of moves) {
    const item = itemById.get(move.itemId);
    const to = { id: move.locationId, name: name.get(move.locationId) };
    for (const [qty, broken] of [[move.main, false], [move.broken, true]]) {
      for (const [location, sign, type] of [[main, -1, 'transfer_out'], [to, 1, 'transfer_in']]) {
        await moveStock({
          item, location, qty: sign * qty, pieces: !broken, broken,
          movement: {
            number: `MOV-SPLIT-${stamp}-${item.id}-${to.id}-${broken ? 'B' : 'W'}-${sign < 0 ? 'OUT' : 'IN'}`,
            type, sourceType: 'opening_split', reference: `Opening split ${stamp}`,
            notes: `${main.name} → ${to.name}: opening stock as counted`, createdBy: 'split-opening-stock',
          },
        });
      }
    }
  }
  console.log(`Applied: ${moves.length} items moved out of ${main.name}.`);
  return new Response(null, { status: 200 });
});

if (response.status >= 400) process.exitCode = 1;
