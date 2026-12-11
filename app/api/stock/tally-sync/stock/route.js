import { NextResponse } from 'next/server';
import { normalizeText, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { logAudit } from '@/lib/audit-logger';
import { tallyAdminGuard } from '@/lib/tally-sync';
import { godownsView, makeOpeningSheet } from '@/lib/tally-stock-read';

// Settings → Tally → Count later: ask the Tally PC for a stock read, and the
// list of Tally's negative balances to count (lib/tally-stock-read.js).
const json = (body, status = 200) => NextResponse.json(body, { status });

export const GET = stockRoute(async function GET(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  if (new URL(request.url).searchParams.get('view') === 'godowns') return json(await godownsView());
  const [reads, rows] = await Promise.all([
    sql(`SELECT r.id, r.status, r.requested_at, r.started_at, r.finished_at, r.items_read, cardinality(r.skipped) AS skipped, r.note,
                r.alt_vch_before IS DISTINCT FROM r.alt_vch_after AS changed_during, u.name AS requested_by
           FROM tally_stock_reads r LEFT JOIN stock_app_users u ON u.id = r.requested_by_user_id ORDER BY r.id DESC LIMIT 5`),
    // Open rows; one whose count sheet was approved reads as counted.
    sql(`SELECT c.id, c.tally_item, c.godown, c.tally_qty::float AS qty, c.unit, c.hint, c.item_id, i.name AS item_name,
                c.location_id, l.name AS location_name, l.location_type IN ('warehouse', 'yard') AS countable,
                s.sheet_number, s.status AS sheet_status
           FROM tally_count_later c
           LEFT JOIN stock_items i ON i.id = c.item_id
           LEFT JOIN stock_locations l ON l.id = c.location_id
           LEFT JOIN stock_count_sheets s ON s.id = c.count_sheet_id
          WHERE c.status = 'open' AND COALESCE(s.status, '') <> 'approved'
          ORDER BY l.name NULLS LAST, c.tally_qty, c.tally_item`),
  ]);
  return json({ reads, rows });
});

async function requestRead(body, user, request) {
  const [read] = await sql(
    `INSERT INTO tally_stock_reads (requested_by_user_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id`,
    [user.id]
  );
  if (!read) return json({ error: 'A stock read is already waiting or running.' }, 409);
  await logAudit({ action: 'tally_stock_read_requested', entityType: 'tally_stock_reads', entityId: read.id, userId: user.id, userEmail: user.email, details: 'Tally stock read asked for', request });
  return json({ ok: true, id: Number(read.id) });
}

async function cancelRead(body, user, request) {
  const [gone] = await sql(`DELETE FROM tally_stock_reads WHERE status = 'requested' RETURNING id`);
  if (!gone) return json({ error: 'No stock read is waiting (one that started finishes on its own).' }, 409);
  await logAudit({ action: 'tally_stock_read_cancelled', entityType: 'tally_stock_reads', entityId: gone.id, userId: user.id, userEmail: user.email, details: 'Tally stock read cancelled', request });
  return json({ ok: true });
}

/** { ids, note }: off the list, with the reason. */
async function dismiss(body, user, request) {
  const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((n) => n > 0) : [];
  const note = normalizeText(body.note).slice(0, 300);
  if (!ids.length || ids.length > 500) return json({ error: 'Pick the rows to take off the list (at most 500).' }, 400);
  if (note.length < 3) return json({ error: 'Say why they need no count.' }, 400);
  const done = await sql(
    `UPDATE tally_count_later SET status = 'dismissed', note = $2, decided_by_user_id = $3, decided_at = NOW(), updated_at = NOW()
      WHERE id = ANY($1::bigint[]) AND status = 'open' RETURNING id, tally_item, godown, tally_qty`,
    [ids, note, user.id]
  );
  await logAudit({ action: 'tally_count_later_dismissed', entityType: 'tally_count_later', entityId: null, userId: user.id, userEmail: user.email,
    changes: { note, rows: done }, details: `${done.length} Tally negative${done.length === 1 ? '' : 's'} taken off the count list`, request });
  return json({ ok: true, dismissed: done.length });
}

/** { locationId }: Opening from Tally, a count sheet of the last read's figures (Settings → Tally → Godowns). */
async function opening(body, user, request) {
  try {
    const made = await makeOpeningSheet(Number(body.locationId), user);
    await logAudit({ action: 'tally_opening_sheet', entityType: 'stock_count_sheets', entityId: made.sheet.id, userId: user.id, userEmail: user.email,
      changes: made, details: `Opening for ${made.location} from Tally read ${made.readId}: count sheet ${made.sheet.sheet_number}, ${made.listed} products`, request });
    return json({ ok: true, ...made });
  } catch (error) {
    if (!error.statusCode) throw error;
    return json({ error: error.message }, error.statusCode);
  }
}

const ACTIONS = { request_read: requestRead, cancel_read: cancelRead, dismiss, opening };

export const PATCH = stockRoute(async function PATCH(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const body = await request.json().catch(() => ({}));
  const run = ACTIONS[body.action];
  if (!run) return json({ error: `Unknown action "${body.action}".` }, 400);
  return run(body, gate.appUser, request);
});
