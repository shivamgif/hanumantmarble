import { NextResponse } from 'next/server';
import { normalizeText, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { logAudit } from '@/lib/audit-logger';
import { tallyAdminGuard } from '@/lib/tally-sync';
import { godownsView, makeOpeningSheet } from '@/lib/tally-stock-read';
import { heldSales, syncTallyDraft } from '@/lib/tally-drafts';
import { FOLLOWS_BILL } from '@/lib/tally-issue';
import { describeQty } from '@/lib/location-stock.mjs';
import { istToday } from '@/lib/attendance.mjs';

// Settings → Tally → Count later: ask the Tally PC for a stock read, and the
// list of Tally's negative balances to count (lib/tally-stock-read.js).
const json = (body, status = 200) => NextResponse.json(body, { status });

export const GET = stockRoute(async function GET(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const view = new URL(request.url).searchParams.get('view');
  if (view === 'godowns') return json(await godownsView());
  if (view === 'held') return json({ rows: await heldView() });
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

const PIECES = /^(pcs?|pieces?|nos?)$/i;

/** Sales held at godowns that follow Tally, with what each line needs and what the godown has. */
async function heldView() {
  return (await heldSales()).map(({ lines, ...sale }) => ({
    ...sale,
    lines: lines.map(({ itemId, name, qty, unit, item }) => {
      const box = item.unit_of_measure === 'box' && Number(item.pieces_per_box) > 1 ? Number(item.pieces_per_box) : 1;
      // In the smallest unit: pieces, bags or sqft.
      const need = item.unit_of_measure === 'sqft' || item.unit_of_measure === 'bag' || PIECES.test(String(unit || '').trim()) ? qty : qty * box;
      const have = item.unit_of_measure === 'sqft' ? Number(item.sqft || 0) : Number(item.whole_qty || 0) * box + Number(item.piece_remainder || 0);
      return { itemId, name, need: `${qty} ${unit}`, have: describeQty(item, have, { pieces: box > 1 }), short: have < need };
    }),
  }));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Sales at a godown since a day that would leave its stock (not issued yet). */
/** Tally sales and purchases the godown takes once it follows (FOLLOWS_BILL), not yet taken in: → { ids, sales, purchases }. */
async function vouchersSince(locationId, from, openingAt) {
  const rows = await sql(
    `SELECT DISTINCT v.id, v.kind, v.voucher_date FROM tally_vouchers v
       JOIN tally_voucher_lines l ON l.voucher_id = v.id AND l.direction = ''
       JOIN tally_links gk ON gk.kind = 'godown' AND gk.tally_name = l.godown AND gk.meta->>'role' = 'stock' AND gk.target_id = $1
       JOIN (SELECT $2::date AS tally_start_date, $3::timestamptz AS tally_opening_at) loc ON true
      WHERE v.kind IN ('sale', 'purchase') AND ${FOLLOWS_BILL} AND v.state IN ('ok', 'accepted') AND NOT v.is_cancelled
        AND v.deleted_in_tally_at IS NULL AND v.lines_loaded
        AND NOT EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.tally_voucher_id = v.id AND o.source_location_id = $1
                          AND o.created_by = 'tally-issue' AND o.status <> 'cancelled')
        AND NOT EXISTS (SELECT 1 FROM stock_inbound_shipments a WHERE a.tally_voucher_id = v.id AND a.destination_location_id = $1
                          AND a.created_by = 'tally-issue' AND a.status <> 'cancelled')
      ORDER BY v.voucher_date, v.id`,
    [locationId, from, openingAt]
  );
  return { ids: rows.map((r) => Number(r.id)), sales: rows.filter((r) => r.kind === 'sale').length, purchases: rows.filter((r) => r.kind === 'purchase').length };
}

/** Purchase series not stored yet: a godown that follows Tally would miss their goods coming in. */
async function purchasesNotStored() {
  return (await sql(
    `SELECT DISTINCT t.name FROM tally_voucher_types t JOIN tally_companies c ON c.id = t.company_id
      WHERE c.confirmed_at IS NOT NULL AND lower(COALESCE(t.parent, t.name)) = 'purchase' AND t.kind = 'ignore' ORDER BY t.name`
  )).map((r) => r.name);
}

/**
 * { locationId, from, preview }: from that day, the godown's Tally sales leave
 * its stock on sync. preview → what would move; else sets the day and returns
 * the sales to issue now (the screen sends them in batches: retry).
 */
async function follow(body, user, request) {
  const [loc] = await sql(
    `SELECT l.id, l.name, l.loads_in_app, l.tally_start_date::text AS start, l.tally_opening_at AS opening_at,
            EXISTS (SELECT 1 FROM tally_links t WHERE t.kind = 'godown' AND t.meta->>'role' = 'stock' AND t.target_id = l.id) AS linked,
            (SELECT count(*) FROM stock_location_stock s WHERE s.location_id = l.id AND (s.whole_qty > 0 OR s.piece_remainder > 0 OR s.sqft > 0 OR s.broken_qty > 0))::int AS stocked
       FROM stock_locations l WHERE l.id = $1 FOR UPDATE`,
    [Number(body.locationId)]
  );
  if (!loc?.linked) return json({ error: 'That godown is not linked to a Tally stock godown.' }, 400);
  if (loc.loads_in_app) return json({ error: `Trucks load at ${loc.name} in the app: its Tally sales become To load items.` }, 409);
  // An opening from a Tally read fixes the start: the bills stored after that read. Otherwise the day picked.
  const from = loc.opening_at ? new Date(loc.opening_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : String(body.from || '');
  if (!DAY.test(from) || from > istToday()) return json({ error: 'Pick today or an earlier day.' }, 400);
  const unstored = await purchasesNotStored();
  if (unstored.length) {
    return json({ error: `Store purchases first (Settings → Tally → Names): ${unstored.join(', ')}. Otherwise goods bought for ${loc.name} would never enter its stock.` }, 409);
  }
  const { ids, sales, purchases } = await vouchersSince(loc.id, from, loc.opening_at);
  if (body.preview) return json({ sales, purchases, stocked: loc.stocked, from, fromRead: Boolean(loc.opening_at) });
  await sql('UPDATE stock_locations SET tally_start_date = $2, updated_at = NOW() WHERE id = $1', [loc.id, from]);
  await logAudit({ action: 'tally_follow', entityType: 'stock_locations', entityId: loc.id, userId: user.id, userEmail: user.email,
    changes: { from, openingAt: loc.opening_at, before: loc.start, sales, purchases }, details: `${loc.name} follows Tally from ${from}: ${sales} sales to take out, ${purchases} purchases to take in`, request });
  return json({ ok: true, ids });
}

async function unfollow(body, user, request) {
  const [loc] = await sql(`UPDATE stock_locations SET tally_start_date = NULL, tally_opening_at = NULL, updated_at = NOW() WHERE id = $1 AND tally_start_date IS NOT NULL RETURNING id, name`, [Number(body.locationId)]);
  if (!loc) return json({ error: 'That godown does not follow Tally.' }, 409);
  await logAudit({ action: 'tally_unfollow', entityType: 'stock_locations', entityId: loc.id, userId: user.id, userEmail: user.email,
    details: `${loc.name} stops following Tally: its sales are stored only from now`, request });
  return json({ ok: true });
}

/** { voucherIds } (≤ 25): plan and issue these sales again. → how many parts left their godown, and how many are still short. */
async function retry(body) {
  const ids = Array.isArray(body.voucherIds) ? [...new Set(body.voucherIds.map(Number).filter((n) => n > 0))] : [];
  if (!ids.length || ids.length > 25) return json({ error: 'Send 1 to 25 sales at a time.' }, 400);
  let issued = 0, short = 0;
  for (const id of ids) {
    for (const part of (await syncTallyDraft(id)).issued ?? []) {
      if (part.result === 'issued') issued += 1;
      if (part.result === 'short') short += 1;
    }
  }
  return json({ ok: true, issued, short });
}

const ACTIONS = { request_read: requestRead, cancel_read: cancelRead, dismiss, opening, follow, unfollow, retry };

export const PATCH = stockRoute(async function PATCH(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const body = await request.json().catch(() => ({}));
  const run = ACTIONS[body.action];
  if (!run) return json({ error: `Unknown action "${body.action}".` }, 400);
  return run(body, gate.appUser, request);
});
