import { NextResponse } from 'next/server';
import { generateReference, getStockContext, hasAnyStockRole, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { stockLocation } from '@/lib/location-stock.js';

// Count sheets (Stock → Count sheets). Who counts: as for a single count.
// Who starts or cancels a sheet: an approver.
const COUNTERS = ['admin', 'manager', 'stock_maintainer'];
const MAX_ITEMS = 3000;

/** Open and recent sheets, with how far each has got; and what a new sheet can be made of. */
export const GET = stockRoute(async function GET(request) {
  const { appUser } = await getStockContext(request);
  if (!hasAnyStockRole(appUser, COUNTERS)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const [sheets, godowns, brands, types] = await Promise.all([
    sql(
      `SELECT s.id, s.sheet_number, s.status, s.created_at, s.submitted_at, l.name AS location_name, b.name AS brand_name, t.name AS type_name,
              r.request_number, cardinality(s.item_ids) AS listed,
              (SELECT count(*) FROM stock_count_sheet_lines x WHERE x.sheet_id = s.id)::int AS counted
         FROM stock_count_sheets s
         JOIN stock_locations l ON l.id = s.location_id
         LEFT JOIN stock_brands b ON b.id = s.brand_id
         LEFT JOIN stock_types t ON t.id = s.type_id
         LEFT JOIN stock_change_requests r ON r.id = s.change_request_id
        WHERE s.status IN ('open', 'submitted') OR s.updated_at > NOW() - INTERVAL '30 days'
        ORDER BY (s.status = 'open') DESC, s.created_at DESC LIMIT 100`
    ),
    sql(`SELECT id, name FROM stock_locations WHERE is_active AND location_type IN ('warehouse', 'yard') ORDER BY name`),
    sql(`SELECT b.id, b.name FROM stock_brands b WHERE EXISTS (SELECT 1 FROM stock_items i WHERE i.brand_id = b.id AND i.is_active) ORDER BY b.name`),
    sql(`SELECT t.id, t.name FROM stock_types t WHERE EXISTS (SELECT 1 FROM stock_items i WHERE i.type_id = t.id AND i.is_active) ORDER BY t.name`),
  ]);
  return NextResponse.json({ sheets, godowns, brands, types, canStart: hasAnyStockRole(appUser, ['admin', 'manager']) });
});

/**
 * { locationId, brandId?, typeId?, tallyOnly } → a new open sheet listing the
 * active products of that brand and type; tallyOnly keeps those Tally shows
 * stock for (any godown). { locationId, countLaterIds } → a sheet of those
 * "count later" rows' products (Settings → Tally), linked to them.
 */
export const POST = stockRoute(async function POST(request) {
  const { appUser } = await getStockContext(request);
  if (!hasAnyStockRole(appUser, ['admin', 'manager'])) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  if (!(Number(body.locationId) > 0)) return NextResponse.json({ error: 'Pick the godown to count.' }, { status: 400 });
  let location;
  try {
    location = await stockLocation(body.locationId);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: error.statusCode || 400 });
  }
  const brandId = Number(body.brandId) > 0 ? Number(body.brandId) : null;
  const typeId = Number(body.typeId) > 0 ? Number(body.typeId) : null;
  // Settings → Tally → Count later: just those rows' products, at their godown.
  const later = Array.isArray(body.countLaterIds) ? body.countLaterIds.map(Number).filter((n) => n > 0) : null;
  if (later) {
    const found = await sql(
      `SELECT id, item_id FROM tally_count_later
        WHERE id = ANY($1::bigint[]) AND location_id = $2 AND status = 'open' AND item_id IS NOT NULL FOR UPDATE`,
      [later, location.id]
    );
    if (found.length !== new Set(later).size) return NextResponse.json({ error: 'Some of those rows are gone, counted, or not at this godown: reload the list.' }, { status: 409 });
    const itemIds = [...new Set(found.map((r) => Number(r.item_id)))];
    if (itemIds.length > MAX_ITEMS) return NextResponse.json({ error: `That is ${itemIds.length} products: pick fewer, so one sheet stays under ${MAX_ITEMS}.` }, { status: 400 });
    const [sheet] = await sql(
      `INSERT INTO stock_count_sheets (sheet_number, location_id, item_ids, created_by_user_id)
       VALUES ($1, $2, $3::bigint[], $4) RETURNING id, sheet_number`,
      [generateReference('CS'), location.id, itemIds, appUser.id]
    );
    await sql('UPDATE tally_count_later SET count_sheet_id = $1, updated_at = NOW() WHERE id = ANY($2::bigint[])', [sheet.id, later]);
    return NextResponse.json({ sheet, listed: itemIds.length }, { status: 201 });
  }
  if (!brandId && !typeId) return NextResponse.json({ error: 'Pick a brand or a type, so the sheet stays a size people can count.' }, { status: 400 });
  const rows = await sql(
    `SELECT i.id FROM stock_items i
      WHERE i.is_active AND ($1::bigint IS NULL OR i.brand_id = $1) AND ($2::bigint IS NULL OR i.type_id = $2)
        AND (NOT $3 OR EXISTS (SELECT 1 FROM tally_links l JOIN tally_items t ON t.name = l.tally_name AND t.in_tally
                                WHERE l.kind = 'item' AND l.target_id = i.id AND t.closing_qty > 0))
      ORDER BY i.name, i.id`,
    [brandId, typeId, body.tallyOnly !== false]
  );
  if (!rows.length) return NextResponse.json({ error: body.tallyOnly !== false ? 'No product of that brand has stock in Tally. Untick "Only what Tally shows in stock" to list them all.' : 'No active product matches.' }, { status: 400 });
  if (rows.length > MAX_ITEMS) return NextResponse.json({ error: `That is ${rows.length} products: pick a type too, so one sheet stays under ${MAX_ITEMS}.` }, { status: 400 });
  const [sheet] = await sql(
    `INSERT INTO stock_count_sheets (sheet_number, location_id, brand_id, type_id, item_ids, created_by_user_id)
     VALUES ($1, $2, $3, $4, $5::bigint[], $6) RETURNING id, sheet_number`,
    [generateReference('CS'), location.id, brandId, typeId, rows.map((row) => row.id), appUser.id]
  );
  return NextResponse.json({ sheet, listed: rows.length }, { status: 201 });
});
