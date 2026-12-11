// Tally's stock per godown, read by the Tally PC at start-up when a manager
// asks (Settings → Tally → Count later), and the "count later" list made from
// its negative balances. lib/tally-count-later.mjs works the list out.
import { sql } from './db.js';
import { countLaterRows } from './tally-count-later.mjs';

/** The read the Tally PC should do at its next start-up, if any. */
export async function requestedRead() {
  const [row] = await sql(`SELECT id FROM tally_stock_reads WHERE status = 'requested' ORDER BY id LIMIT 1`);
  return row ? Number(row.id) : null;
}

/**
 * After a read: its negative lines join the list, or update rows already there
 * (qty, hint, links). A row's status stays as people left it; one counted or
 * dismissed before is not opened again.
 */
export async function refreshCountLater(readId) {
  const [lines, godowns, items] = await Promise.all([
    sql('SELECT tally_item AS item, godown, qty::float AS qty, unit FROM tally_stock_lines WHERE read_id = $1', [readId]),
    sql(`SELECT tally_name, target_id, meta->>'role' AS role FROM tally_links WHERE kind = 'godown'`),
    sql(`SELECT l.tally_name, l.target_id FROM tally_links l JOIN stock_items i ON i.id = l.target_id AND i.is_active WHERE l.kind = 'item'`),
  ]);
  const rows = countLaterRows(lines, {
    godowns: new Map(godowns.map((g) => [g.tally_name, { locationId: g.target_id == null ? null : Number(g.target_id), role: g.role }])),
    items: new Map(items.map((i) => [i.tally_name, Number(i.target_id)])),
  });
  if (!rows.length) return 0;
  await sql(
    `INSERT INTO tally_count_later (tally_item, godown, item_id, location_id, tally_qty, unit, hint, first_read_id, last_read_id)
     SELECT r.item, r.godown, r.item_id, r.location_id, r.qty, r.unit, r.hint, $8, $8
       FROM unnest($1::text[], $2::text[], $3::bigint[], $4::bigint[], $5::numeric[], $6::text[], $7::text[])
            AS r(item, godown, item_id, location_id, qty, unit, hint)
     ON CONFLICT (tenant_id, tally_item, godown) DO UPDATE SET
       item_id = EXCLUDED.item_id, location_id = EXCLUDED.location_id, tally_qty = EXCLUDED.tally_qty,
       unit = EXCLUDED.unit, hint = EXCLUDED.hint, last_read_id = EXCLUDED.last_read_id, updated_at = NOW()`,
    [rows.map((r) => r.item), rows.map((r) => r.godown), rows.map((r) => r.itemId), rows.map((r) => r.locationId),
      rows.map((r) => r.qty), rows.map((r) => r.unit), rows.map((r) => r.hint), readId]
  );
  return rows.length;
}
