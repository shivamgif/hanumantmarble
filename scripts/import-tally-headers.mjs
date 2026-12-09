#!/usr/bin/env node
/**
 * Loads a year of Tally sale and credit-note headers (no lines) as state
 * 'history', so app dispatches typed before the sync can be matched to their
 * Tally invoice (Settings → Tally → Dispatch links; a person confirms each).
 * History rows never hold, never notify and never move stock. Idempotent on
 * GUID: a voucher already stored (synced or imported) is left as it is.
 * Dry run unless --apply.
 *
 *   node --env-file=.env.local scripts/import-tally-headers.mjs --tenant 1 yr.out
 *   node --env-file=.env.local scripts/import-tally-headers.mjs --tenant 1 yr.out --apply
 *
 * yr.out is Tally's reply to a header collection (GUID, MasterID, AlterID,
 * Date, VoucherTypeName, VoucherNumber, PartyLedgerName, …), taken after hours.
 * Its Tally company and series must already be registered by the sync script's
 * hello: the import never creates them.
 *
 * Runs as the app login (DATABASE_URL, row level security on), one transaction.
 */
import { readFile } from 'node:fs/promises';
import { sql, withTenant } from '../lib/db.js';
import { parseVouchers } from '../lib/tally-parse.mjs';

const args = process.argv.slice(2);
const tenantId = Number(args[args.indexOf('--tenant') + 1]);
const file = args.find((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--tenant');
const apply = args.includes('--apply');
if (!(tenantId > 0) || !file) {
  console.error('Usage: import-tally-headers.mjs --tenant <id> <tally reply file> [--apply]');
  process.exit(1);
}

const parsed = parseVouchers(await readFile(file, 'utf8'));
if (parsed.error || parsed.status !== 1) {
  console.error(`Not a readable Tally reply: ${parsed.error || `STATUS ${parsed.status}`}`);
  process.exit(1);
}
const BATCH = 1000;
const COLS = [
  ['company_id', 'bigint'], ['guid', 'text'], ['master_id', 'bigint'], ['alter_id', 'bigint'], ['kind', 'text'],
  ['voucher_type', 'text'], ['voucher_number', 'text'], ['voucher_date', 'date'], ['party_ledger', 'text'],
  ['party_gstin', 'text'], ['place_of_supply', 'text'], ['vehicle', 'text'], ['is_cancelled', 'boolean'],
];

const response = await withTenant(tenantId, async () => {
  const companies = await sql('SELECT id, guid, name FROM tally_companies');
  const types = await sql('SELECT company_id, name, COALESCE(kind, proposed_kind) AS kind FROM tally_voucher_types');
  const kindOf = new Map(types.map((t) => [`${t.company_id}|${t.name}`, t.kind]));
  const skipped = { unknownCompany: 0, unknownSeries: new Map(), notSynced: 0, deletedOrOptional: 0, alreadyStored: 0 };
  const rows = [];
  for (const v of parsed.vouchers) {
    const company = companies.find((c) => v.guid.startsWith(`${c.guid}-`));
    if (!company) { skipped.unknownCompany += 1; continue; }
    const kind = kindOf.get(`${company.id}|${v.type}`);
    if (!kind) { skipped.unknownSeries.set(v.type, (skipped.unknownSeries.get(v.type) || 0) + 1); continue; }
    if (kind !== 'sale' && kind !== 'credit_note') { skipped.notSynced += 1; continue; }
    if (v.isDeleted || v.isOptional) { skipped.deletedOrOptional += 1; continue; }
    if (!v.guid || !v.date || !v.number) { skipped.unknownSeries.set('(no GUID, date or number)', 1); continue; }
    rows.push([company.id, v.guid, v.masterId, v.alterId, kind, v.type, v.number, v.date, v.party || null,
      v.partyGstin || null, v.placeOfSupply || null, v.vehicle || null, Boolean(v.isCancelled)]);
  }
  if (skipped.unknownCompany) {
    console.error(`${skipped.unknownCompany} vouchers belong to a Tally company this tenant does not know. Run the sync script once (hello) first.`);
    return new Response(null, { status: 409 });
  }
  const stored = new Set();
  for (let i = 0; i < rows.length; i += 5000) {
    for (const r of await sql('SELECT guid FROM tally_vouchers WHERE guid = ANY($1::text[])', [rows.slice(i, i + 5000).map((x) => x[1])])) stored.add(r.guid);
  }
  const fresh = rows.filter((r) => !stored.has(r[1]));
  skipped.alreadyStored = rows.length - fresh.length;

  const byType = {};
  for (const r of fresh) byType[r[5]] = (byType[r[5]] || 0) + 1;
  const dates = fresh.map((r) => r[7]).sort();
  console.log(`${parsed.vouchers.length} vouchers in the file; ${fresh.length} to import${dates.length ? ` (${dates[0]} to ${dates.at(-1)})` : ''}:`);
  for (const [type, n] of Object.entries(byType).sort()) console.log(`  ${type}: ${n}`);
  console.log(`Skipped: ${skipped.alreadyStored} already stored, ${skipped.notSynced} of series not synced, ${skipped.deletedOrOptional} deleted/optional.`);
  for (const [type, n] of skipped.unknownSeries) console.log(`  Not registered yet, skipped: ${type} (${n})`);

  if (!apply) {
    console.log('Dry run: nothing stored. Add --apply to import.');
    return new Response(null, { status: 200 });
  }
  for (let i = 0; i < fresh.length; i += BATCH) {
    const chunk = fresh.slice(i, i + BATCH);
    await sql(
      `INSERT INTO tally_vouchers (${COLS.map(([c]) => c).join(', ')}, state, lines_loaded)
       SELECT *, 'history', FALSE FROM unnest(${COLS.map(([, t], j) => `$${j + 1}::${t}[]`).join(', ')})
       ON CONFLICT (tenant_id, guid) DO NOTHING`,
      COLS.map((_, j) => chunk.map((r) => r[j]))
    );
  }
  console.log(`Imported ${fresh.length} headers.`);
  return new Response(null, { status: 200 });
}, { userEmail: 'import-tally-headers' });

if (response.status >= 400) process.exitCode = 1;
process.exit();
