#!/usr/bin/env node
/**
 * Loads Tally's item list from a saved reply (a StockItem collection with
 * Parent, BaseUnits, MasterID, ClosingBalance), so items can be linked to app
 * products before the Tally PC's script sends the list itself. Same storage
 * as the script's "items" push (lib/tally-items.js). Dry run unless --apply.
 *
 *   node --env-file=.env.local scripts/import-tally-items.mjs --tenant 1 items.out
 *   node --env-file=.env.local scripts/import-tally-items.mjs --tenant 1 items.out --apply
 *
 * The items go to the tenant's newest confirmed Tally company. Runs as the app
 * login (DATABASE_URL, row level security on), one transaction.
 */
import { readFile } from 'node:fs/promises';
import { sql, withTenant } from '../lib/db.js';
import { parseItems } from '../lib/tally-parse.mjs';
import { storeItems } from '../lib/tally-items.js';

const args = process.argv.slice(2);
const tenantId = Number(args[args.indexOf('--tenant') + 1]);
const file = args.find((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--tenant');
const apply = args.includes('--apply');
if (!(tenantId > 0) || !file) {
  console.error('Usage: import-tally-items.mjs --tenant <id> <tally reply file> [--apply]');
  process.exit(1);
}

const { items, error } = parseItems(await readFile(file, 'utf8'));
if (error || !items.length) {
  console.error(`Not a readable Tally item list: ${error || 'no items'}`);
  process.exit(1);
}

const response = await withTenant(tenantId, async () => {
  const [company] = await sql('SELECT id, name FROM tally_companies WHERE confirmed_at IS NOT NULL ORDER BY fy_start DESC NULLS LAST, id DESC LIMIT 1');
  if (!company) return { status: 409, body: 'No confirmed Tally company for this tenant: let the sync script say hello first.' };
  const [{ stored }] = await sql('SELECT COUNT(*)::int AS stored FROM tally_items');
  const groups = new Map();
  for (const i of items) groups.set(`${i.group} | ${i.unit}`, (groups.get(`${i.group} | ${i.unit}`) || 0) + 1);
  const summary = {
    company: company.name,
    items: items.length,
    withStock: items.filter((i) => i.closing !== 0).length,
    alreadyStored: stored,
    groups: [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30),
  };
  if (!apply) return { status: 400, body: summary }; // 4xx: nothing is committed
  return { status: 200, body: { ...summary, ...(await storeItems(company.id, items)) } };
});
console.log(JSON.stringify(response.body, null, 2));
console.log(apply && response.status === 200 ? 'Stored.' : apply ? 'Nothing stored.' : 'Dry run: nothing stored. Add --apply to store.');
process.exit(response.status === 200 || (!apply && response.status === 400) ? 0 : 1);
