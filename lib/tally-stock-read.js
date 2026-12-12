// Tally's stock per godown, read by the Tally PC at start-up when a manager
// asks (Settings → Tally → Count later), and the "count later" list made from
// its negative balances. lib/tally-count-later.mjs works the list out.
import { sql } from './db.js';
import { countLaterRows } from './tally-count-later.mjs';
import { openingRows } from './tally-opening.mjs';
import { generateReference } from './stock-workflow.js';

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

// ---- Openings (Phase 4B): Settings → Tally → Godowns ----

const OPENING_BY = 'Tally read';
const fail = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode });

/** The latest finished read, with its lines by godown. Null when none finished. */
async function lastDoneRead() {
  const [read] = await sql(`SELECT id, started_at, finished_at, alt_vch_before IS DISTINCT FROM alt_vch_after AS changed_during
                              FROM tally_stock_reads WHERE status = 'done' ORDER BY id DESC LIMIT 1`);
  if (!read) return null;
  const lines = await sql('SELECT tally_item AS item, godown, qty::float AS qty, unit FROM tally_stock_lines WHERE read_id = $1', [read.id]);
  return { ...read, lines };
}

async function linkedItems() {
  const rows = await sql(`SELECT l.tally_name, i.id, i.unit_of_measure, i.pieces_per_box
                            FROM tally_links l JOIN stock_items i ON i.id = l.target_id AND i.is_active WHERE l.kind = 'item'`);
  return new Map(rows.map((r) => [r.tally_name, r]));
}

/**
 * Every app godown linked to a Tally stock godown: its mode, app stock, what
 * the last read says, and an opening sheet in progress. For the Godowns tab.
 */
export async function godownsView() {
  const [godowns, read, items] = await Promise.all([
    sql(`SELECT l.id, l.name, l.loads_in_app, l.tally_start_date::text AS tally_start_date, l.tally_opening_at,
                array_agg(t.tally_name ORDER BY t.tally_name) AS tally_names,
                (SELECT count(*) FROM stock_location_stock s WHERE s.location_id = l.id
                   AND (s.whole_qty > 0 OR s.piece_remainder > 0 OR s.broken_qty > 0 OR s.broken_piece_remainder > 0 OR s.sqft > 0))::int AS app_items,
                (SELECT s.id FROM stock_count_sheets s WHERE s.location_id = l.id AND s.status IN ('open', 'submitted')
                   AND EXISTS (SELECT 1 FROM stock_count_sheet_lines x WHERE x.sheet_id = s.id AND x.counted_by_name LIKE '${OPENING_BY}%')
                   ORDER BY s.id DESC LIMIT 1) AS opening_sheet_id
           FROM tally_links t JOIN stock_locations l ON l.id = t.target_id
          WHERE t.kind = 'godown' AND t.meta->>'role' = 'stock'
          GROUP BY l.id ORDER BY l.name`),
    lastDoneRead(),
    linkedItems(),
  ]);
  const sheets = await sql(`SELECT id, sheet_number, status FROM stock_count_sheets WHERE id = ANY($1::bigint[])`,
    [godowns.map((g) => g.opening_sheet_id).filter(Boolean)]);
  return {
    read: read && { id: Number(read.id), finishedAt: read.finished_at, changedDuring: read.changed_during },
    godowns: godowns.map((g) => {
      const lines = read ? read.lines.filter((l) => g.tally_names.includes(l.godown)) : [];
      const { rows, unlinked, odd } = openingRows(lines, items);
      return {
        id: Number(g.id), name: g.name, tallyNames: g.tally_names, loadsInApp: g.loads_in_app, startDate: g.tally_start_date, openingAt: g.tally_opening_at,
        appItems: g.app_items, openingSheet: sheets.find((s) => Number(s.id) === Number(g.opening_sheet_id)) || null,
        tally: read ? { items: rows.length, negatives: lines.filter((l) => l.qty < 0).length, unlinked: unlinked.length, odd: odd.length } : null,
      };
    }),
  };
}

/** Opening from Tally: a count sheet of the last read's figures for an empty godown. → the sheet. */
export async function makeOpeningSheet(locationId, user) {
  const [loc] = await sql(`SELECT id, name, loads_in_app, tally_start_date FROM stock_locations WHERE id = $1 FOR UPDATE`, [locationId]);
  if (!loc) throw fail('No such godown.', 404);
  if (loc.loads_in_app) throw fail(`Trucks load at ${loc.name} in the app: its stock is already the app's.`);
  if (loc.tally_start_date) throw fail(`${loc.name} already follows Tally.`);
  const view = await godownsView();
  const g = view.godowns.find((x) => x.id === Number(loc.id));
  if (!g) throw fail(`${loc.name} is not linked to a Tally stock godown (Settings → Tally → Names).`);
  if (g.appItems) throw fail(`${loc.name} already holds stock in the app: count it with ordinary count sheets.`);
  if (g.openingSheet) throw fail(`Count sheet ${g.openingSheet.sheet_number} is already the opening for ${loc.name}.`);
  if (!view.read) throw fail('No finished Tally stock read yet: ask for one (Read at the next start-up).');
  if (view.read.changedDuring) throw fail('Tally changed while the last read ran, so its figures may not agree: ask for another read.');
  const [read, items] = [await lastDoneRead(), await linkedItems()];
  const { rows } = openingRows(read.lines.filter((l) => g.tallyNames.includes(l.godown)), items);
  if (!rows.length) throw fail(`The last read has no stock at ${loc.name} for linked products.`);
  if (rows.length > 3000) throw fail(`That is ${rows.length} products, more than one sheet holds (3000).`, 400);
  const by = `${OPENING_BY} ${new Date(read.finished_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' })}`;
  const [sheet] = await sql(
    `INSERT INTO stock_count_sheets (sheet_number, location_id, item_ids, created_by_user_id) VALUES ($1, $2, $3::bigint[], $4) RETURNING id, sheet_number`,
    [generateReference('CS'), loc.id, rows.map((r) => r.itemId), user.id]
  );
  await sql(
    `INSERT INTO stock_count_sheet_lines (sheet_id, item_id, counted, counted_by_name)
     SELECT $1, u.item_id, u.counted, $2 FROM unnest($3::bigint[], $4::jsonb[]) AS u(item_id, counted)`,
    [sheet.id, by, rows.map((r) => r.itemId), rows.map((r) => JSON.stringify(r.counted))]
  );
  // Tally bills the app stores from now on move this godown's stock once it follows Tally; earlier ones are in these figures.
  await sql('UPDATE stock_locations SET tally_opening_at = $2, updated_at = NOW() WHERE id = $1', [loc.id, read.started_at]);
  return { sheet, listed: rows.length, location: loc.name, readId: view.read.id };
}
