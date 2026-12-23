import { NextResponse } from 'next/server';
import { ensureDatabaseAvailable, getStockContext, hasAnyStockRole, requestTenant, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import {
  availableQtyExpr,
  dispatchTotals,
  freightRepeatFlagExpr,
  freightRepeatedAmountExpr,
  goalProgressSql,
  godownNameExpr,
  idleStockWhere,
  lastTallySaleCte,
  marginColumns,
  QUIET_DAYS,
  quietCustomersSql,
  salesDocsCte,
  salesFilterFromParams,
  salesLinesCte,
  salesMarginAggregates,
  salesStillLoadingSql,
  unitCostCte,
} from '@/lib/stock-analytics-sql.mjs';
import { parseAnalyticsRange } from '@/lib/analytics-range.mjs';
import { findDuplicateItemPairs, summarizeDuplicateItems } from '@/lib/stock-duplicate-items.mjs';
import PIN_POSITIONS from '@/lib/pincodes-up.json';

// Below this many dispatches an item's median rate is an anecdote, not a price.
const MIN_PRICED_SALES = 5;

const CACHE_TTL_MS = 5 * 60 * 1000;
const analyticsCache = new Map();

function cacheGet(key) {
  const entry = analyticsCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) {
    analyticsCache.delete(key);
    return null;
  }
  return entry.payload;
}

function cacheSet(key, payload) {
  analyticsCache.set(key, { ts: Date.now(), payload });
  if (analyticsCache.size > 64) {
    const oldest = [...analyticsCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
    if (oldest) analyticsCache.delete(oldest[0]);
  }
}

// The admin page's review tabs: freight per truck and products typed twice.
async function loadReview(schemaCaps, startDate, endDate) {
  const [freightTripRows, freightSummaryRow, duplicateItemRows] = await Promise.all([
    // Freight per truck. Freight lives on stock_inbound_trips, charged once
    // per lorry however many invoices it carried (scripts/migrate-inbound-trips.mjs).
    //
    // Rows are one plate + arrival date with more than one invoice. Normally
    // that is a single trip whose invoices share one charge. When it is two or
    // more trips, someone chose "separate trip" for the same truck on the same
    // day; has_repeat marks a truck-day where one figure appears on more than
    // one of those trips, which is what a charge keyed twice looks like, and
    // repeated_amount is everything booked less one of each distinct figure.
    //
    // The driver is aggregated, not grouped on: one lorry logged as "Amir" and
    // "Unknown" is one delivery, and grouping by the name hid a sixth copy of
    // a charge behind a row of its own.
    //
    // Before the migration there are no trips to read, so the tab is empty
    // rather than wrong.
    schemaCaps.hasInboundTrips
      ? sql(
          `WITH member AS (
             SELECT
               ins.id,
               ins.trip_id,
               ins.shipment_number,
               ins.invoice_number,
               sup.name AS supplier,
               (SELECT COALESCE(SUM(isi.total_cost), 0)
                  FROM stock_inbound_shipment_items isi
                 WHERE isi.inbound_shipment_id = ins.id) AS goods,
               (SELECT COALESCE(SUM(isi.received_whole_qty + isi.received_broken_qty), 0)
                  FROM stock_inbound_shipment_items isi
                 WHERE isi.inbound_shipment_id = ins.id) AS units
             FROM stock_inbound_shipments ins
             JOIN stock_inbound_trips t ON t.id = ins.trip_id
             LEFT JOIN stock_suppliers sup ON sup.id = ins.supplier_id
             WHERE t.arrival_date BETWEEN $1::date AND $2::date
               AND ins.status <> 'cancelled'
           ), per_trip AS (
             SELECT
               t.id AS trip_id,
               COALESCE(NULLIF(TRIM(t.truck_license_plate), ''), '-') AS plate,
               t.plate_key,
               COALESCE(NULLIF(TRIM(t.driver_name), ''), '-') AS driver,
               t.arrival_date,
               (t.delivery_cost + t.unloading_labour_cost) AS freight,
               COUNT(m.id) AS shipments,
               SUM(m.goods) AS goods,
               SUM(m.units) AS units
             FROM stock_inbound_trips t
             JOIN member m ON m.trip_id = t.id
             GROUP BY t.id
           ), grouped AS (
             SELECT
               MIN(plate) AS plate,
               -- Every spelling of the driver on this truck-day, not one row
               -- per spelling: the same lorry logged as "Amir" on five trips
               -- and "Unknown" on the sixth is one delivery, and splitting it
               -- by driver hid the sixth copy of the charge.
               STRING_AGG(DISTINCT driver, ' / ') AS driver,
               -- As text, not a date: the driver would hand back a JS Date at
               -- local midnight, which serialises to the previous day for any
               -- timezone behind UTC. The UI only ever prints this.
               arrival_date::text AS arrival_date,
               COUNT(*)::int AS trip_count,
               SUM(shipments)::int AS shipments,
               -- One of each distinct charge: what this truck-day comes to
               -- once the repeats are taken out.
               SUM(DISTINCT freight)::numeric(14,2) AS freight_expected,
               SUM(freight)::numeric(14,2) AS freight_booked,
               SUM(goods)::numeric(14,2) AS goods_value,
               SUM(units)::int AS units,
               ${freightRepeatFlagExpr()} AS has_repeat,
               ${freightRepeatedAmountExpr()}::numeric(14,2) AS repeated_amount,
               ARRAY_AGG(trip_id) AS trip_ids
             FROM per_trip
             GROUP BY plate_key, arrival_date
             HAVING SUM(shipments) > 1 OR COUNT(*) > 1
           )
           SELECT
             g.plate,
             g.driver,
             g.arrival_date,
             g.trip_count,
             g.shipments,
             g.freight_expected,
             g.freight_booked,
             g.goods_value,
             g.units,
             g.has_repeat,
             g.repeated_amount,
             -- The invoices themselves, so expanding a row costs no round trip.
             -- Freight is shown once per trip, on its first invoice, because
             -- that is how often it was paid.
             (SELECT JSONB_AGG(
                       JSONB_BUILD_OBJECT(
                         'id', m.id,
                         'trip_id', m.trip_id,
                         'shipment_number', m.shipment_number,
                         'invoice_number', m.invoice_number,
                         'supplier', m.supplier,
                         'freight', CASE WHEN m.id = (SELECT MIN(m2.id) FROM member m2 WHERE m2.trip_id = m.trip_id)
                                         THEN p.freight END,
                         'goods', m.goods,
                         'units', m.units
                       ) ORDER BY m.trip_id, m.id)
                FROM member m
                JOIN per_trip p ON p.trip_id = m.trip_id
               WHERE m.trip_id = ANY(g.trip_ids)) AS shipments_detail,
             -- Across every group in the range, not only the rows shown.
             COALESCE(SUM(g.repeated_amount) OVER (), 0)::numeric(14,2) AS all_repeated_amount,
             COUNT(*) OVER ()::int AS all_trip_count
           FROM grouped g
           ORDER BY g.repeated_amount DESC NULLS LAST, g.freight_booked DESC
           LIMIT 15`,
          [startDate, endDate]
        )
      : Promise.resolve([]),
    // Range-wide freight, so the tab can say what share of what the business
    // bought was spent moving it. Freight comes from trips with at least one
    // live invoice; goods from the invoices themselves.
    schemaCaps.hasInboundTrips
      ? sql(
          `SELECT
             (SELECT COALESCE(SUM(t.delivery_cost + t.unloading_labour_cost), 0)
                FROM stock_inbound_trips t
               WHERE t.arrival_date BETWEEN $1::date AND $2::date
                 AND EXISTS (SELECT 1 FROM stock_inbound_shipments s
                              WHERE s.trip_id = t.id AND s.status <> 'cancelled'))::numeric(14,2) AS freight_total,
             (SELECT COALESCE(SUM(isi.total_cost), 0)
                FROM stock_inbound_shipment_items isi
                JOIN stock_inbound_shipments ins ON ins.id = isi.inbound_shipment_id
               WHERE ins.arrival_date::date BETWEEN $1::date AND $2::date
                 AND ins.status <> 'cancelled')::numeric(14,2) AS goods_total`,
          [startDate, endDate]
        )
      : Promise.resolve([]),

    // Products that share a brand + type + size + grade with another product,
    // which is the only place two rows can be the same tile typed twice. The
    // pairing itself is findDuplicateItemPairs() below - this query just gets
    // the candidates and the evidence, about 40 rows rather than all 629.
    //
    // Grade is in the bucket key deliberately: "Analya Marfil" Commercial and
    // Premium are different products bought at Rs 612 and Rs 1,062, and a rule
    // that called them one duplicate would be wrong about nearly every row.
    //
    // COALESCE in the key because a NULL size_id must still group with another
    // NULL - a plain row-value IN () drops those, and that is how the Gresbond
    // "Adhesive" pair went missing from an earlier count.
    //
    // Not date-ranged, unlike every other query here: a duplicate product is a
    // fact about the catalogue, not about the months on screen, and a stray row
    // last bought in April is exactly the one worth finding in September.
    sql(
      `WITH bucket AS (
         SELECT i.id,
                COALESCE(i.brand_id, -1) AS brand_id,
                COALESCE(i.type_id, -1) AS type_id,
                COALESCE(i.size_id, -1) AS size_id,
                lower(COALESCE(NULLIF(TRIM(i.grade), ''), '-')) AS grade_key
           FROM stock_items i
       ), shared AS (
         SELECT brand_id, type_id, size_id, grade_key
           FROM bucket
          GROUP BY 1, 2, 3, 4
         HAVING COUNT(*) > 1
       )
       SELECT
         i.id,
         i.sku,
         i.name,
         i.grade,
         i.finish,
         i.is_active,
         b.brand_id,
         b.type_id,
         b.size_id,
         COALESCE(br.name, '-') AS brand,
         COALESCE(ty.name, '-') AS type,
         COALESCE(sz.label, '-') AS size,
         i.current_whole_qty AS qty,
         (SELECT COUNT(*) FROM stock_outbound_shipment_items so WHERE so.item_id = i.id)::int AS sells,
         (SELECT MAX(s.arrival_date)::date::text
            FROM stock_inbound_shipment_items si
            JOIN stock_inbound_shipments s ON s.id = si.inbound_shipment_id
           WHERE si.item_id = i.id) AS last_buy,
         -- Average of what was actually paid per unit, which is the evidence
         -- that two rows are one tile: a real duplicate was bought at the same
         -- price on both rows.
         (SELECT ROUND(AVG(si.total_cost / NULLIF(si.received_whole_qty, 0))::numeric, 2)
            FROM stock_inbound_shipment_items si
           WHERE si.item_id = i.id AND si.received_whole_qty > 0)::numeric(12,2) AS unit_cost,
         COALESCE((SELECT ARRAY_AGG(DISTINCT si.inbound_shipment_id)
                     FROM stock_inbound_shipment_items si
                    WHERE si.item_id = i.id), '{}') AS shipment_ids,
         -- The purchases behind each side, so expanding a row costs no round trip.
         (SELECT JSONB_AGG(x ORDER BY x->>'arrival_date' DESC)
            FROM (SELECT JSONB_BUILD_OBJECT(
                           'shipment_number', s.shipment_number,
                           'invoice_number', s.invoice_number,
                           'arrival_date', s.arrival_date::date::text,
                           'supplier', COALESCE(sup.name, '-'),
                           'qty', si.received_whole_qty,
                           'unit_cost', ROUND((si.total_cost / NULLIF(si.received_whole_qty, 0))::numeric, 2)
                         ) AS x
                    FROM stock_inbound_shipment_items si
                    JOIN stock_inbound_shipments s ON s.id = si.inbound_shipment_id
                    LEFT JOIN stock_suppliers sup ON sup.id = s.supplier_id
                   WHERE si.item_id = i.id AND s.status <> 'cancelled') q) AS purchases
       FROM stock_items i
       JOIN bucket b ON b.id = i.id
       JOIN shared sh ON sh.brand_id = b.brand_id
                     AND sh.type_id = b.type_id
                     AND sh.size_id = b.size_id
                     AND sh.grade_key = b.grade_key
       LEFT JOIN stock_brands br ON br.id = i.brand_id
       LEFT JOIN stock_types ty ON ty.id = i.type_id
       LEFT JOIN stock_sizes sz ON sz.id = i.size_id
       ORDER BY i.id`,
      []
    ),
  ]);
  const duplicateItemPairs = findDuplicateItemPairs(duplicateItemRows);
  return {
    freight: {
      trips: freightTripRows,
      summary: freightSummaryRow[0] || {},
    },
    duplicateItems: {
      pairs: duplicateItemPairs,
      summary: summarizeDuplicateItems(duplicateItemPairs),
    },
  };
}

// The side sheet behind every clickable chart mark. One slice of the range
// (narrowed by any of division / salesperson / customer / item / branch /
// pincode / area, and by the clicked bucket's own from/to), broken down by one
// dimension, plus the invoices and dispatches that make it up. Every figure
// comes from the same sales lines and costing as the charts it was opened from.
const DRILL_BY = {
  division: { key: 'sl.division', label: 'sl.division', sub: 'NULL::text' },
  item: { key: 'sl.item_key', label: 'sl.item_name', sub: 'sl.sku' },
  customer: { key: 'sl.customer_key', label: 'sl.customer', sub: 'sl.area' },
  salesperson: { key: 'sl.seller', label: 'sl.seller', sub: 'NULL::text' },
  branch: { key: 'sl.branch', label: 'sl.branch', sub: 'NULL::text' },
  pincode: { key: "COALESCE(sl.pincode, '-')", label: "COALESCE(sl.pincode, '—')", sub: 'sl.area' },
  area: { key: 'sl.area', label: "COALESCE(sl.area, '—')", sub: 'NULL::text' },
};

async function loadDrill(schemaCaps, searchParams, startDate, endDate) {
  const by = DRILL_BY[searchParams.get('by')] ? searchParams.get('by') : 'division';
  const dim = DRILL_BY[by];
  const text = (k) => (searchParams.get(k) || '').trim() || null;
  const params = [startDate, endDate, text('division'), text('salesperson'), text('customer'), text('item'), text('branch'), text('pincode'), text('area')];
  const from = `FROM sales_lines sl
           LEFT JOIN unit_cost uc ON uc.item_id = sl.item_id
           WHERE ($3::text IS NULL OR sl.division = $3::text)
             AND ($4::text IS NULL OR sl.seller = $4::text)
             AND ($5::text IS NULL OR sl.customer_key = $5::text)
             AND ($6::text IS NULL OR sl.item_key = $6::text)
             AND ($7::text IS NULL OR sl.branch = $7::text)
             AND ($8::text IS NULL OR sl.pincode = $8::text)
             AND ($9::text IS NULL OR sl.area = $9::text)`;
  const ctes = `${unitCostCte(schemaCaps)}, ${salesLinesCte(schemaCaps)}`;

  const [breakdown, dispatches] = await Promise.all([
    sql(
      `WITH ${ctes}, g AS (
         SELECT
           ${dim.key} AS key,
           MAX(${dim.label}) AS label,
           MAX(${dim.sub}) AS sub,
           COUNT(DISTINCT sl.src || sl.doc_id) FILTER (WHERE NOT sl.is_return)::int AS dispatches,
           COALESCE(SUM(sl.cost_units), 0)::numeric(14,2) AS units,
           COALESCE(SUM(sl.revenue), 0)::numeric(14,2) AS revenue,
           ${salesMarginAggregates()}
         ${from}
         GROUP BY 1
       )
       SELECT
         g.*,
         ${marginColumns('g.revenue', 'g.uncosted_revenue', 'g.cost')},
         SUM(g.revenue) OVER ()::numeric(14,2) AS all_revenue,
         SUM(g.uncosted_revenue) OVER ()::numeric(14,2) AS all_uncosted,
         SUM(g.cost) OVER ()::numeric(14,2) AS all_cost,
         SUM(g.dispatches) OVER ()::int AS all_docs,
         COUNT(*) OVER ()::int AS all_groups
       FROM g
       WHERE g.revenue <> 0
       ORDER BY g.revenue DESC
       LIMIT 100`,
      params
    ),
    // Only the lines inside the slice count toward a sale's value here, so a
    // mixed invoice opened from "Tiles" shows its tile value, not the whole bill.
    sql(
      `WITH ${ctes}
       SELECT
         sl.src,
         sl.doc_id AS id,
         MAX(sl.doc_no) AS shipment_number,
         MAX(sl.day)::text AS dispatch_date,
         MAX(sl.customer) AS customer,
         MAX(sl.seller) AS salesperson,
         COALESCE(SUM(sl.revenue), 0)::numeric(14,2) AS value,
         COUNT(*) OVER ()::int AS all_dispatches
       ${from}
       GROUP BY sl.src, sl.doc_id
       ORDER BY ABS(COALESCE(SUM(sl.revenue), 0)) DESC
       LIMIT 50`,
      params
    ),
  ]);

  const first = breakdown[0] || {};
  const revenue = Number(first.all_revenue || 0);
  const uncosted = Number(first.all_uncosted || 0);
  const cost = Number(first.all_cost || 0);
  const costed = revenue - uncosted;
  return {
    by,
    totals: {
      revenue,
      profit: costed - cost,
      marginPct: costed > 0 ? ((costed - cost) / costed) * 100 : null,
      uncostedRevenue: uncosted,
      dispatches: Number(dispatches[0]?.all_dispatches || 0),
      groups: Number(first.all_groups || 0),
    },
    breakdown,
    dispatches,
  };
}

// Customers tab: where sales come from (PIN bubbles on the map, areas from the
// party's address), new vs repeat customers per month, B2B share, and regular
// customers who have stopped buying. Range figures come from the same sales
// lines as every other chart; first and last purchase look at all history.
const QUIET_LIMIT = 100;

async function loadCustomers(schemaCaps, startDate, endDate, filter) {
  const sales = salesLinesCte(schemaCaps, { filter });
  const params = [startDate, endDate];
  const counts = `COALESCE(SUM(revenue), 0)::numeric(14,2) AS revenue,
           COUNT(DISTINCT customer_key) FILTER (WHERE customer <> '—')::int AS customers,
           COUNT(DISTINCT src || doc_id) FILTER (WHERE NOT is_return)::int AS invoices`;
  const rows = (name) => `(SELECT COALESCE(json_agg(${name}), '[]') FROM ${name})`;
  // One statement, so the range's sales lines are built once (a CTE read more
  // than once is materialized) instead of once per widget.
  const [[range], quiet] = await Promise.all([
    sql(
      `WITH ${sales}, ${salesDocsCte()},
       pin_counts AS (SELECT pincode, MODE() WITHIN GROUP (ORDER BY area) AS area, ${counts} FROM sales_lines GROUP BY pincode),
       -- The branch most of a PIN's sales go through: the bubble's colour.
       pin_branch AS (
         SELECT DISTINCT ON (pincode) pincode, branch, SUM(revenue) AS branch_revenue
           FROM sales_lines WHERE pincode IS NOT NULL GROUP BY pincode, branch
          ORDER BY pincode, SUM(revenue) DESC NULLS LAST, branch
       ),
       pins AS (SELECT c.*, b.branch, b.branch_revenue FROM pin_counts c LEFT JOIN pin_branch b USING (pincode)),
       areas AS (
         SELECT area, ${counts}, MAX(day)::text AS last_day
           FROM sales_lines GROUP BY area ORDER BY SUM(revenue) DESC NULLS LAST LIMIT 30
       ),
       b2b AS (SELECT is_b2b, ${counts} FROM sales_lines GROUP BY is_b2b),
       -- A customer is new in the month of their first purchase ever. History
       -- vouchers have no phone yet, so "NAME|" history also counts as theirs.
       first_sale AS (SELECT customer_key, MIN(day) AS first_day FROM sales_docs WHERE NOT is_return GROUP BY 1),
       m AS (
         SELECT date_trunc('month', day)::date AS month, customer_key, SUM(revenue) AS revenue
           FROM sales_lines WHERE customer <> '—' GROUP BY 1, 2
       ),
       f AS (
         SELECT m.*, LEAST(f1.first_day, f2.first_day) >= m.month OR LEAST(f1.first_day, f2.first_day) IS NULL AS is_new
           FROM m
           LEFT JOIN first_sale f1 ON f1.customer_key = m.customer_key
           LEFT JOIN first_sale f2 ON f2.customer_key = SPLIT_PART(m.customer_key, '|', 1) || '|'
       ),
       new_repeat AS (
         SELECT month::text,
                COUNT(*) FILTER (WHERE is_new)::int AS new_customers,
                COUNT(*) FILTER (WHERE NOT is_new)::int AS repeat_customers,
                COALESCE(SUM(revenue) FILTER (WHERE is_new), 0)::numeric(14,2) AS new_revenue,
                COALESCE(SUM(revenue) FILTER (WHERE NOT is_new), 0)::numeric(14,2) AS repeat_revenue
           FROM f GROUP BY month ORDER BY month
       )
       SELECT ${rows('pins')} AS pins, ${rows('areas')} AS areas, ${rows('b2b')} AS b2b, ${rows('new_repeat')} AS new_repeat,
              (SELECT MIN(day)::text FROM sales_docs) AS history_from`,
      params
    ),
    sql(quietCustomersSql(schemaCaps, QUIET_LIMIT)),
  ]);
  const { pins: pinRows, areas, b2b: b2bRows, new_repeat: newRepeat, history_from: historyFrom } = range;

  // PIN to map position. PINs outside the UP file are grouped, not dropped.
  const pins = [];
  const unplaced = { outside: { revenue: 0, customers: 0, invoices: 0 }, none: { revenue: 0, customers: 0, invoices: 0 } };
  let total = 0;
  for (const r of pinRows) {
    const row = { revenue: Number(r.revenue), customers: r.customers, invoices: r.invoices };
    total += row.revenue;
    const pos = r.pincode && PIN_POSITIONS[r.pincode];
    if (pos) {
      // Net of returns, so a return through another branch can push this past 1.
      const branchShare = row.revenue > 0 && r.branch_revenue != null ? Math.min(1, Number(r.branch_revenue) / row.revenue) : null;
      pins.push({ pincode: r.pincode, area: r.area, lat: pos[0], lng: pos[1], branch: r.branch, branchShare, ...row });
    } else {
      const bucket = unplaced[r.pincode ? 'outside' : 'none'];
      bucket.revenue += row.revenue;
      bucket.customers += row.customers;
      bucket.invoices += row.invoices;
    }
  }
  pins.sort((a, b) => b.revenue - a.revenue);
  const b2b = b2bRows.find((r) => r.is_b2b) || {};
  const walkIn = b2bRows.find((r) => !r.is_b2b) || {};
  const share = (r) => ({ revenue: Number(r.revenue || 0), customers: r.customers || 0, invoices: r.invoices || 0 });

  return {
    pins,
    unplaced,
    totalRevenue: total,
    pinCoverage: total > 0 ? (pins.reduce((s, p) => s + p.revenue, 0) + unplaced.outside.revenue) / total : null,
    areas,
    b2b: { b2b: share(b2b), walkIn: share(walkIn) },
    newRepeat,
    historyFrom,
    quiet: { rows: quiet, total: quiet[0]?.all_quiet || 0, days: QUIET_DAYS },
  };
}

export const GET = stockRoute(async function GET(request) {
  const { session, appUser } = await getStockContext(request);
  if (!session || !hasAnyStockRole(appUser, ['admin', 'manager', 'read_only_admin'])) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 503 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const range = parseAnalyticsRange(searchParams);
    const { from: startDate, to: endDate, prevFrom, bucket } = range;
    const fresh = searchParams.get('fresh');
    // ?section=review is the admin page's freight + duplicate-item tabs,
    // ?section=customers the analytics Customers tab and ?section=drill its side sheet. Each caller gets only its own queries.
    const section = ['review', 'drill', 'customers'].includes(searchParams.get('section')) ? searchParams.get('section') : 'analytics';
    // Tenant first: the Map is per server instance, shared by every company.
    // The filter bar (branch / division / salesperson) narrows every sales figure.
    const filter = salesFilterFromParams(searchParams);
    const cacheKey = `${requestTenant(request).tenant?.id}:${section}:${startDate}:${endDate}:${section === 'drill' ? searchParams.toString() : JSON.stringify(filter)}`;
    if (!fresh) {
      const cached = cacheGet(cacheKey);
      if (cached) {
        return NextResponse.json({ ...cached, _cache: 'hit' });
      }
    }

    const schemaCaps = await getStockSchemaCapabilities();

    const availableQty = availableQtyExpr(schemaCaps, 'i');
    // Every sale in the range ($1..$2): Tally's, and app dispatches Tally does not hold yet.
    const sales = salesLinesCte(schemaCaps, { filter });

    if (section === 'review') {
      const payload = await loadReview(schemaCaps, startDate, endDate);
      cacheSet(cacheKey, payload);
      return NextResponse.json({ ...payload, _cache: 'miss' });
    }

    if (section === 'customers') {
      const payload = await loadCustomers(schemaCaps, startDate, endDate, filter);
      cacheSet(cacheKey, payload);
      return NextResponse.json({ ...payload, _cache: 'miss' });
    }

    if (section === 'drill') {
      const payload = await loadDrill(schemaCaps, searchParams, startDate, endDate);
      cacheSet(cacheKey, payload);
      return NextResponse.json({ ...payload, _cache: 'miss' });
    }

    // Day or month, from a fixed pair - safe to inline into the SQL.
    const unit = bucket === 'day' ? 'day' : 'month';
    const periodsCte = `periods AS (
           SELECT generate_series(date_trunc('${unit}', $1::date), date_trunc('${unit}', $2::date), interval '1 ${unit}')::date AS bucket
         )`;

    const [
      dispatchTrend,
      inboundTrend,
      divisionRisk,
      salespersonTrend,
      salespersonRanking,
      divisionPerformance,
      approvalOps,
      stockRisk,
      reorderNowRows,
      deadStockRow,
      pendingQueueRows,
      salespersonGoalRows,
      customerConcentrationRows,
      activityFeedRows,
      abcItemRows,
      monthlyProfitRows,
      priceDispersionRows,
      periodTotalRows,
      stillLoadingRows,
      [mixRow],
    ] = await Promise.all([
      // Sales per bucket (every Tally sale, and app dispatches Tally does not
      // hold yet): invoices billed, returns (credit notes) and net value.
      sql(
        `WITH ${periodsCte}, ${sales}
         SELECT
           p.bucket::text AS bucket,
           COUNT(DISTINCT sl.src || sl.doc_id) FILTER (WHERE NOT sl.is_return)::int AS total,
           COALESCE(-SUM(sl.revenue) FILTER (WHERE sl.is_return), 0)::numeric(14,2) AS returns,
           COALESCE(SUM(sl.revenue), 0)::numeric(14,2) AS revenue
         FROM periods p
         LEFT JOIN sales_lines sl ON date_trunc('${unit}', sl.day)::date = p.bucket
         GROUP BY p.bucket
         ORDER BY p.bucket ASC`,
        [startDate, endDate]
      ),
      // Purchases per bucket, before GST, so they compare with sales (also
      // before GST) on one axis. Cancelled and rejected arrivals never came in.
      sql(
        `WITH ${periodsCte}, arrivals AS (
           SELECT
             date_trunc('${unit}', COALESCE(s.arrival_date, s.created_at))::date AS bucket,
             COALESCE(s.grand_total, 0) / (1 + COALESCE(s.gst_percent, 0) / 100.0) AS inbound_value
           FROM stock_inbound_shipments s
           WHERE COALESCE(s.arrival_date, s.created_at)::date BETWEEN $1::date AND $2::date
             AND s.approval_status <> 'rejected' AND s.status <> 'cancelled'
         )
         SELECT
           p.bucket::text AS bucket,
           COUNT(a.*)::int AS arrivals,
           COALESCE(SUM(a.inbound_value), 0)::numeric(14,2) AS inbound_value
         FROM periods p
         LEFT JOIN arrivals a ON a.bucket = p.bucket
         GROUP BY p.bucket
         ORDER BY p.bucket ASC`,
        [startDate, endDate]
      ),
      // Stock health per division. current_stock is in the unit that division
      // sells in (square feet for stone, boxes or pieces elsewhere), which is
      // consistent within a row even though rows are not comparable.
      sql(
        `SELECT
           COALESCE(d.name, 'Uncategorized') AS division,
           COUNT(*) FILTER (WHERE ${availableQty} <= 0)::int AS out_of_stock,
           COUNT(*) FILTER (WHERE ${availableQty} > 0 AND ${availableQty} <= COALESCE(i.reorder_level, 0))::int AS low_stock,
           COUNT(*) FILTER (WHERE ${availableQty} <= COALESCE(i.reorder_level, 0))::int AS at_risk,
           COUNT(*)::int AS total_items,
           COALESCE(SUM(${availableQty}), 0)::numeric(14,2) AS current_stock,
           (
             SELECT string_agg(sub.name, ', ')
             FROM (
               SELECT i2.name
               FROM stock_items i2
               WHERE i2.is_active = TRUE
                 AND COALESCE(i2.division_id, -1) = COALESCE(d.id, -1)
                 AND ${availableQtyExpr(schemaCaps, 'i2')} <= COALESCE(i2.reorder_level, 0)
               ORDER BY ${availableQtyExpr(schemaCaps, 'i2')} ASC
               LIMIT 2
             ) sub
           ) AS critical_items_list
         FROM stock_items i
         LEFT JOIN stock_divisions d ON d.id = i.division_id
         WHERE i.is_active = TRUE
         GROUP BY d.id, d.name
         ORDER BY at_risk DESC, division ASC`,
        []
      ),
      // Every salesperson x month row, no LIMIT - the Team tab slices this down
      // client-side for the spotlight without a second fetch.
      sql(
        `WITH ${sales}
         SELECT
           date_trunc('${unit}', sl.day)::date::text AS bucket,
           sl.seller AS salesperson,
           COUNT(DISTINCT sl.src || sl.doc_id) FILTER (WHERE NOT sl.is_return)::int AS shipment_count,
           COALESCE(SUM(sl.cost_units), 0)::numeric(14,2) AS total_qty,
           COALESCE(SUM(sl.revenue), 0)::numeric(14,2) AS total_revenue
         FROM sales_lines sl
         GROUP BY bucket, salesperson
         ORDER BY bucket ASC, total_revenue DESC`,
        [startDate, endDate]
      ),
      // Leaderboard. Ordered by revenue, the only figure comparable across
      // stone and tile, and the same order the CSV export uses.
      //
      // growth_ratio compares the range against the same number of days just
      // before it ($3 .. $1 - 1), so a window always meets a like-for-like one
      // and a month in progress never reads as a collapse.
      //
      // consistency_score is the share of the range's buckets (days or months,
      // $4 of them) with any sales.
      sql(
        `WITH ${unitCostCte(schemaCaps)}, ${sales}, ${salesLinesCte(schemaCaps, { from: '$3', to: '($1::date - 1)', name: 'prev_lines', filter })}, monthly AS (
           SELECT
             date_trunc('${unit}', sl.day)::date AS bucket,
             sl.seller AS salesperson,
             COUNT(DISTINCT sl.src || sl.doc_id) FILTER (WHERE NOT sl.is_return)::int AS shipment_count,
             COALESCE(SUM(sl.cost_units), 0)::numeric(14,2) AS total_qty,
             COALESCE(SUM(sl.revenue), 0)::numeric(14,2) AS total_revenue,
             ${salesMarginAggregates()}
           FROM sales_lines sl
           LEFT JOIN unit_cost uc ON uc.item_id = sl.item_id
           GROUP BY bucket, salesperson
         ), previous AS (
           SELECT sl.seller AS salesperson, COALESCE(SUM(sl.revenue), 0)::numeric(14,2) AS revenue
           FROM prev_lines sl
           GROUP BY 1
         ), ranked AS (
           SELECT
             salesperson,
             SUM(shipment_count)::int AS shipments,
             COALESCE(SUM(total_qty), 0)::numeric(14,2) AS quantity,
             COALESCE(SUM(total_revenue), 0)::numeric(14,2) AS revenue,
             COALESCE(SUM(uncosted_revenue), 0)::numeric(14,2) AS uncosted_revenue,
             COALESCE(SUM(cost), 0)::numeric(14,2) AS cost,
             COUNT(*) FILTER (WHERE total_revenue > 0)::int AS active_buckets
           FROM monthly
           GROUP BY salesperson
         )
         SELECT
           r.salesperson,
           r.shipments,
           r.quantity,
           r.revenue,
           r.uncosted_revenue,
           r.cost,
           ${marginColumns('r.revenue', 'r.uncosted_revenue', 'r.cost')},
           r.revenue AS current_period_revenue,
           COALESCE(p.revenue, 0)::numeric(14,2) AS previous_period_revenue,
           CASE
             WHEN COALESCE(p.revenue, 0) = 0 THEN NULL
             ELSE ((r.revenue - p.revenue) / p.revenue)::numeric(10,4)
           END AS growth_ratio,
           LEAST(100, GREATEST(0, (r.active_buckets::numeric / $4::numeric) * 100))::numeric(10,2) AS consistency_score
         FROM ranked r
         LEFT JOIN previous p ON p.salesperson = r.salesperson
         ORDER BY r.revenue DESC
         LIMIT 50`,
        [startDate, endDate, prevFrom, range.bucketCount]
      ),
      sql(
        `WITH ${sales}, item_sales AS (
           SELECT sl.division, MAX(sl.item_name) AS item_name, COALESCE(SUM(sl.revenue), 0) AS revenue
           FROM sales_lines sl
           GROUP BY sl.division, sl.item_key
         ), ranked_items AS (
           SELECT
             division,
             item_name,
             revenue,
             ROW_NUMBER() OVER(PARTITION BY division ORDER BY revenue DESC) as rn_desc,
             ROW_NUMBER() OVER(PARTITION BY division ORDER BY revenue ASC) as rn_asc
           FROM item_sales
           WHERE revenue > 0
         ), division_totals AS (
           SELECT
             sl.division,
             COUNT(DISTINCT sl.src || sl.doc_id) FILTER (WHERE NOT sl.is_return)::int AS shipment_count,
             COALESCE(SUM(sl.cost_units), 0)::numeric(14,2) AS total_qty,
             COALESCE(SUM(sl.revenue), 0)::numeric(14,2) AS total_revenue
           FROM sales_lines sl
           GROUP BY sl.division
         )
         SELECT
           dt.division,
           dt.shipment_count,
           dt.total_qty,
           dt.total_revenue,
           top.item_name AS top_item,
           top.revenue::numeric(14,2) AS top_item_revenue,
           worst.item_name AS worst_item,
           worst.revenue::numeric(14,2) AS worst_item_revenue
         FROM division_totals dt
         LEFT JOIN ranked_items top ON top.division = dt.division AND top.rn_desc = 1
         LEFT JOIN ranked_items worst ON worst.division = dt.division AND worst.rn_asc = 1
         ORDER BY dt.total_revenue DESC`,
        [startDate, endDate]
      ),
      // Approval speed over the selected range, plus the live pending backlog.
      // The lag is scoped to the range because the page offers a range picker;
      // the backlog is deliberately "right now", which is what a queue means.
      sql(
        `WITH approved AS (
           SELECT EXTRACT(EPOCH FROM (approved_at - submitted_at)) / 3600.0 AS lag_hours
           FROM stock_outbound_shipments
           WHERE approved_at IS NOT NULL
             AND submitted_at IS NOT NULL
             AND approved_at::date BETWEEN $1::date AND $2::date
         ), pending AS (
           SELECT EXTRACT(EPOCH FROM (NOW() - submitted_at)) / 3600.0 AS pending_age_hours
           FROM stock_outbound_shipments
           WHERE approval_status = 'pending' AND submitted_at IS NOT NULL
         )
         SELECT
           COALESCE((SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY lag_hours) FROM approved), 0)::numeric(10,2) AS median_lag_hours,
           COALESCE((SELECT AVG(lag_hours) FROM approved), 0)::numeric(10,2) AS avg_lag_hours,
           (SELECT COUNT(*) FROM pending)::int AS pending_count,
           COALESCE((SELECT MAX(pending_age_hours) FROM pending), 0)::numeric(10,2) AS oldest_pending_hours`,
        [startDate, endDate]
      ),
      sql(
        `SELECT
           COUNT(*) FILTER (WHERE ${availableQty} <= 0)::int AS zero_stock,
           COUNT(*) FILTER (
             WHERE ${availableQty} > 0
               AND ${availableQty} <= COALESCE(i.reorder_level, 0)
           )::int AS low_stock,
           COUNT(*)::int AS total_items
         FROM stock_items i
         WHERE i.is_active = TRUE`,
        []
      ),
      // Reorder Now: items at or below reorder level that sold in the range.
      // days_cover is stock on hand over the range's average daily sales.
      sql(
        `WITH ${salesLinesCte(schemaCaps)}, velocity AS (
           -- Only sales out of godowns the app holds stock for: a branch's
           -- sales would make the app's own stock look short. Not narrowed by
           -- the filter bar: reordering is about the whole yard's stock.
           SELECT sl.item_id, SUM(sl.cost_units)::numeric AS sold_in_range
           FROM sales_lines sl
           WHERE sl.app_stock AND sl.item_id IS NOT NULL
           GROUP BY sl.item_id
         )
         SELECT
           i.id,
           i.sku,
           i.name,
           COALESCE(d.name, 'Uncategorized') AS division,
           ${availableQty}::numeric(14,2) AS available_qty,
           v.sold_in_range::numeric(14,2) AS sold_in_range,
           ROUND(GREATEST(${availableQty}, 0) / (v.sold_in_range / $3::numeric), 1) AS days_cover
         FROM stock_items i
         JOIN velocity v ON v.item_id = i.id
         LEFT JOIN stock_divisions d ON d.id = i.division_id
         WHERE i.is_active = TRUE
           AND v.sold_in_range > 0
           AND ${availableQty} <= COALESCE(i.reorder_level, 0)
         ORDER BY days_cover ASC, v.sold_in_range DESC
         LIMIT 8`,
        [startDate, endDate, range.days]
      ),
      // Dead Stock: on hand, nothing shipped since the range began. Capital idle is valued
      // at what the stock actually cost to buy; items with no priced receipt
      // are counted but contribute no value rather than a made-up zero-cost one.
      sql(
        `WITH ${unitCostCte(schemaCaps)}, ${lastTallySaleCte()}
         SELECT
           COUNT(*)::int AS item_count,
           COALESCE(SUM(${availableQty}), 0)::numeric(14,2) AS units_idle,
           COALESCE(SUM(${availableQty} * uc.cost_per_unit) FILTER (WHERE uc.cost_per_unit IS NOT NULL), 0)::numeric(14,2) AS estimated_value,
           COUNT(*) FILTER (WHERE uc.cost_per_unit IS NULL)::int AS uncosted_items
         FROM stock_items i
         LEFT JOIN unit_cost uc ON uc.item_id = i.id
         LEFT JOIN last_tally_sale lts ON lts.item_id = i.id
         WHERE ${idleStockWhere(schemaCaps, 'i', '$1::date', 'lts')}`,
        [startDate]
      ),
      // Pending Queue: 5 oldest pending dispatches
      sql(
        `SELECT
           o.id,
           o.shipment_number,
           o.submitted_at,
           o.customer_id,
           ${schemaCaps.hasOutboundSalespersonUserId ? `COALESCE(spu.name, sp.name) AS salesperson_name,` : `sp.name AS salesperson_name,`}
           c.name AS customer_name,
           ${godownNameExpr('o.source_location_id')} AS godown_name,
           t.*,
           EXTRACT(EPOCH FROM (NOW() - o.submitted_at)) / 3600.0 AS hours_pending
         FROM stock_outbound_shipments o
         LEFT JOIN stock_customers c ON c.id = o.customer_id
         LEFT JOIN stock_sales_people sp ON sp.id = o.salesperson_id
         ${schemaCaps.hasOutboundSalespersonUserId ? `LEFT JOIN stock_app_users spu ON spu.id = o.salesperson_user_id` : ''}
         CROSS JOIN LATERAL (
           SELECT ${dispatchTotals(schemaCaps)}
           FROM stock_outbound_shipment_items soi
           LEFT JOIN stock_items i ON i.id = soi.item_id
           WHERE soi.outbound_shipment_id = o.id
         ) t
         WHERE o.approval_status = 'pending' AND o.submitted_at IS NOT NULL
         ORDER BY o.submitted_at ASC
         LIMIT 5`,
        []
      ),
      // Salesperson goal tracker for the current IST month. Month boundaries,
      // ownership and the excluded statuses all match
      // /api/stock/salesperson-analytics so the two pages report the same
      // number for the same person.
      sql(`${goalProgressSql(schemaCaps)}
         LIMIT 20`, []),
      // Customer concentration. share_pct is measured against every sale in the
      // range (sales with no customer included, as "—"), not just the eight
      // returned, so the shares do not sum to 100 and the widget renders the
      // remainder as its own slice. A customer is name + mobile, across Tally and the app.
      sql(
        `WITH ${unitCostCte(schemaCaps)}, ${sales}, totals AS (
           SELECT
             sl.customer_key AS id,
             MAX(sl.customer) AS name,
             COALESCE(SUM(sl.revenue), 0) AS revenue,
             COUNT(DISTINCT sl.src || sl.doc_id) FILTER (WHERE NOT sl.is_return)::int AS shipments,
             ${salesMarginAggregates()}
           FROM sales_lines sl
           LEFT JOIN unit_cost uc ON uc.item_id = sl.item_id
           GROUP BY sl.customer_key
         ), grand AS (SELECT SUM(revenue) AS total FROM totals)
         SELECT
           t.id,
           t.name,
           t.revenue::numeric(14,2) AS revenue,
           t.uncosted_revenue,
           t.cost,
           ${marginColumns('t.revenue', 't.uncosted_revenue', 't.cost')},
           t.shipments,
           g.total::numeric(14,2) AS all_customer_revenue,
           CASE WHEN g.total > 0 THEN ROUND((t.revenue / g.total) * 100, 1)::numeric(6,1) ELSE 0 END AS share_pct
         FROM totals t, grand g
         WHERE t.revenue > 0
         ORDER BY t.revenue DESC
         LIMIT 8`,
        [startDate, endDate]
      ),
      // Activity Feed: the latest 12 outbound/inbound events in the range
      sql(
        `SELECT
           e.id,
           e.event_type,
           e.entity_type,
           e.entity_id,
           e.occurred_at,
           e.summary,
           u.name AS actor_name
         FROM stock_timeline_events e
         LEFT JOIN stock_app_users u ON u.id = e.recorded_by_user_id
         WHERE e.entity_type IN ('outbound_shipment', 'inbound_shipment')
           AND e.event_type NOT IN ('other')
           AND e.occurred_at::date BETWEEN $1::date AND $2::date
         ORDER BY e.occurred_at DESC
         LIMIT 12`,
        [startDate, endDate]
      ),
      // Top sellers. Only 50 rows are returned, but rank_at_80 is computed
      // over every item with sales so the "N items make 80%" caption stays
      // true when the answer lies past rank 50.
      //
      // days_left is today's stock divided by the range's average daily sales:
      // a best seller with a small number here is the one to reorder first.
      // Units and stock are in the item's own unit, so compare within a row.
      sql(
        `WITH ${unitCostCte(schemaCaps)}, ${sales}, item_rev AS (
           -- units are in the item's own unit (boxes, bags, sq ft), so they
           -- compare with its stock; Tally items not linked yet have none.
           SELECT
             sl.item_key AS id,
             MAX(sl.item_id) AS item_id,
             MAX(sl.item_name) AS name,
             MAX(sl.sku) AS sku,
             MAX(sl.division) AS division,
             SUM(sl.revenue) AS revenue,
             COALESCE(SUM(sl.cost_units), 0) AS units,
             COALESCE(SUM(sl.cost_units) FILTER (WHERE sl.app_stock), 0) AS app_units,
             ${salesMarginAggregates()}
           FROM sales_lines sl
           LEFT JOIN unit_cost uc ON uc.item_id = sl.item_id
           GROUP BY sl.item_key
           HAVING SUM(sl.revenue) > 0
         ), ranked AS (
           SELECT
             *,
             ROW_NUMBER() OVER (ORDER BY revenue DESC) AS rank,
             SUM(revenue) OVER (ORDER BY revenue DESC ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cum_revenue,
             SUM(revenue) OVER () AS total_revenue,
             COUNT(*) OVER () AS total_items
           FROM item_rev
         ), pareto AS (
           SELECT COALESCE(MIN(rank), 0)::int AS rank_at_80
           FROM ranked
           WHERE cum_revenue >= total_revenue * 0.8
         )
         SELECT
           r.rank::int AS rank,
           r.id,
           r.name,
           r.sku,
           r.division,
           r.revenue::numeric(14,2) AS revenue,
           r.units::numeric(14,2) AS units,
           r.uncosted_revenue,
           r.cost,
           ${marginColumns('r.revenue', 'r.uncosted_revenue', 'r.cost')},
           ROUND((r.revenue / NULLIF(r.total_revenue, 0)) * 100, 1)::numeric(5,1) AS share_pct,
           ROUND((r.cum_revenue / NULLIF(r.total_revenue,0)) * 100, 2)::numeric(6,2) AS cumulative_pct,
           ${availableQty}::numeric(14,2) AS in_stock,
           CASE WHEN r.app_units > 0
             THEN ROUND(GREATEST(${availableQty}, 0) / (r.app_units / ($2::date - $1::date + 1)), 0)::int
           END AS days_left,
           r.total_items::int AS total_items_with_sales,
           p.rank_at_80
         FROM ranked r
         LEFT JOIN stock_items i ON i.id = r.item_id
         CROSS JOIN pareto p
         ORDER BY r.rank
         LIMIT 50`,
        [startDate, endDate]
      ),
      // Monthly profit. Cost comes from what each item actually cost to buy,
      // averaged over priced receipts and held in the same unit the item sells
      // in. Lines for items with no priced receipt cannot be costed, so their
      // revenue is reported separately as uncosted_revenue instead of being
      // silently treated as pure profit.
      sql(
        `WITH ${periodsCte}, ${unitCostCte(schemaCaps)}, ${sales}, sales AS (
           SELECT
             date_trunc('${unit}', sl.day)::date AS bucket,
             SUM(sl.revenue) AS revenue,
             ${salesMarginAggregates()}
           FROM sales_lines sl
           LEFT JOIN unit_cost uc ON uc.item_id = sl.item_id
           GROUP BY bucket
         )
         SELECT
           p.bucket::text AS bucket,
           COALESCE(s.revenue, 0)::numeric(14,2) AS revenue,
           COALESCE(s.uncosted_revenue, 0)::numeric(14,2) AS uncosted_revenue,
           (COALESCE(s.revenue, 0) - COALESCE(s.uncosted_revenue, 0))::numeric(14,2) AS costed_revenue,
           COALESCE(s.cost, 0)::numeric(14,2) AS cost,
           (COALESCE(s.revenue, 0) - COALESCE(s.uncosted_revenue, 0) - COALESCE(s.cost, 0))::numeric(14,2) AS profit
         FROM periods p
         LEFT JOIN sales s ON s.bucket = p.bucket
         ORDER BY p.bucket ASC`,
        [startDate, endDate]
      ),
      // Price dispersion. The same item leaves the yard at a different rate on
      // every dispatch, and the spread is money rather than noise: uplift is
      // what the range would have billed had the below-median sales been
      // charged the item's own median rate.
      //
      // The median is over lines, not units, because it stands in for "the rate
      // this item normally goes out at", which is a decision made once per
      // dispatch regardless of how many boxes it covered.
      //
      // ponytail: items with fewer than MIN_PRICED_SALES dispatches are dropped
      // rather than modelled - a median over three sales is an anecdote, and
      // acting on it would send someone to renegotiate noise.
      sql(
        `WITH ${sales}, sale_lines AS (
           -- One price per item and unit: a tile sold by the box and by the piece has two.
           -- Tally lines repeat per godown allocation, so they are summed back to one line.
           SELECT
             sl.item_key AS item_id,
             sl.unit,
             MAX(sl.sku) AS sku,
             MAX(sl.item_name) AS name,
             SUM(sl.units) AS units,
             MAX(COALESCE(sl.rate, 0)) AS rate
           FROM sales_lines sl
           WHERE NOT sl.is_return
           GROUP BY sl.src, sl.doc_id, sl.item_key, sl.unit, sl.rate
         ), typical AS (
           SELECT
             item_id,
             unit,
             COUNT(*)::int AS sale_count,
             PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY rate)::numeric(12,2) AS median_rate,
             MIN(rate)::numeric(12,2) AS min_rate,
             MAX(rate)::numeric(12,2) AS max_rate
           FROM sale_lines
           WHERE units > 0 AND rate > 0
           GROUP BY item_id, unit
           HAVING COUNT(*) >= $3::int
         ), by_item AS (
           SELECT
             l.item_id,
             l.unit,
             MAX(l.sku) AS sku,
             MAX(l.name) AS name,
             t.sale_count,
             t.median_rate,
             t.min_rate,
             t.max_rate,
             SUM(l.units * l.rate)::numeric(14,2) AS revenue,
             COUNT(*) FILTER (WHERE l.rate < t.median_rate)::int AS below_count,
             SUM(CASE WHEN l.rate < t.median_rate THEN l.units * (t.median_rate - l.rate) ELSE 0 END)::numeric(14,2) AS uplift
           FROM sale_lines l
           JOIN typical t ON t.item_id = l.item_id AND t.unit = l.unit
           WHERE l.units > 0 AND l.rate > 0
           GROUP BY l.item_id, l.unit, t.sale_count, t.median_rate, t.min_rate, t.max_rate
           HAVING SUM(CASE WHEN l.rate < t.median_rate THEN l.units * (t.median_rate - l.rate) ELSE 0 END) > 0
         )
         SELECT
           by_item.*,
           -- Uplift across every qualifying item, not just the twelve returned,
           -- so the card's headline figure does not shrink as the table is cut.
           SUM(uplift) OVER ()::numeric(14,2) AS all_item_uplift
         FROM by_item
         ORDER BY uplift DESC
         LIMIT 12`,
        [startDate, endDate, MIN_PRICED_SALES]
      ),
      // The headline: the range against the same number of days just before
      // it, with profit costed the same way as the monthly profit chart.
      sql(
        `WITH ${unitCostCte(schemaCaps)}, ${salesLinesCte(schemaCaps, { from: '$3', to: '$2', filter })}
         SELECT
           (sl.day >= $1::date) AS is_current,
           COALESCE(SUM(sl.revenue), 0)::numeric(14,2) AS revenue,
           ${salesMarginAggregates()},
           COUNT(DISTINCT sl.src || sl.doc_id) FILTER (WHERE NOT sl.is_return)::int AS dispatches,
           COALESCE(SUM(sl.revenue) FILTER (WHERE sl.src = 'tally'), 0)::numeric(14,2) AS tally_revenue
         FROM sales_lines sl
         LEFT JOIN unit_cost uc ON uc.item_id = sl.item_id
         GROUP BY 1`,
        [startDate, endDate, prevFrom]
      ),
      sql(salesStillLoadingSql(), [startDate, endDate]),
      // Branches, the sales calendar, product mix and returns: one statement,
      // so the range's sales lines are built once for all of them.
      sql(
        `WITH ${sales},
         branch_buckets AS (
           SELECT date_trunc('${unit}', day)::date::text AS bucket, branch,
                  COALESCE(SUM(revenue) FILTER (WHERE NOT is_return), 0)::numeric(14,2) AS sales,
                  COALESCE(-SUM(revenue) FILTER (WHERE is_return), 0)::numeric(14,2) AS returns,
                  COUNT(DISTINCT src || doc_id) FILTER (WHERE NOT is_return)::int AS invoices
             FROM sales_lines GROUP BY 1, 2
         ),
         days AS (
           SELECT day::text, COALESCE(SUM(revenue), 0)::numeric(14,2) AS revenue,
                  COUNT(DISTINCT src || doc_id) FILTER (WHERE NOT is_return)::int AS invoices
             FROM sales_lines GROUP BY day
         ),
         -- Collected at the counter (no vehicle, or SELF) vs sent out. App
         -- dispatches are deliveries.
         pickup AS (
           SELECT date_trunc('month', day)::date::text AS month,
                  COALESCE(SUM(revenue) FILTER (WHERE self_pickup), 0)::numeric(14,2) AS self,
                  COALESCE(SUM(revenue) FILTER (WHERE NOT self_pickup), 0)::numeric(14,2) AS delivered
             FROM sales_lines WHERE NOT is_return GROUP BY 1
         ),
         mix AS (
           SELECT division, COALESCE(brand, '—') AS brand, SUM(revenue)::numeric(14,2) AS revenue
             FROM sales_lines GROUP BY 1, 2 HAVING SUM(revenue) > 0
         ),
         sizes AS (
           SELECT size_label AS size, SUM(revenue)::numeric(14,2) AS revenue, COUNT(DISTINCT item_key)::int AS items
             FROM sales_lines WHERE size_label IS NOT NULL
            GROUP BY 1 HAVING SUM(revenue) > 0 ORDER BY 2 DESC LIMIT 12
         ),
         -- Credit notes over sales, per brand: what comes back.
         brand_returns AS (
           SELECT brand,
                  COALESCE(SUM(revenue) FILTER (WHERE NOT is_return), 0)::numeric(14,2) AS sales,
                  COALESCE(-SUM(revenue) FILTER (WHERE is_return), 0)::numeric(14,2) AS returns
             FROM sales_lines WHERE brand IS NOT NULL
            GROUP BY 1 HAVING SUM(revenue) FILTER (WHERE NOT is_return) > 0
            ORDER BY 2 DESC LIMIT 12
         ),
         -- The filter bar's choices: everything in the range, before any filter.
         options AS (
           SELECT ARRAY_AGG(DISTINCT branch ORDER BY branch) AS branches,
                  ARRAY_AGG(DISTINCT division ORDER BY division) AS divisions,
                  ARRAY_AGG(DISTINCT seller ORDER BY seller) AS salespeople
             FROM ${Object.keys(filter).length ? 'sales_lines_all' : 'sales_lines'}
         )
         SELECT
           (SELECT COALESCE(json_agg(b ORDER BY b.bucket, b.branch), '[]') FROM branch_buckets b) AS branch_buckets,
           (SELECT COALESCE(json_agg(d ORDER BY d.day), '[]') FROM days d) AS days,
           (SELECT COALESCE(json_agg(p ORDER BY p.month), '[]') FROM pickup p) AS pickup,
           (SELECT COALESCE(json_agg(m ORDER BY m.revenue DESC), '[]') FROM mix m) AS mix,
           (SELECT COALESCE(json_agg(z), '[]') FROM sizes z) AS sizes,
           (SELECT COALESCE(json_agg(r), '[]') FROM brand_returns r) AS brand_returns,
           (SELECT row_to_json(o) FROM options o) AS options`,
        [startDate, endDate]
      ),
    ]);

    const approvalOpsRow = approvalOps[0] || {};
    const stockRiskRow = stockRisk[0] || {};
    const deadStockData = deadStockRow[0] || {};

    const period = (current) => {
      const row = periodTotalRows.find((r) => r.is_current === current) || {};
      const revenue = Number(row.revenue || 0);
      const uncosted = Number(row.uncosted_revenue || 0);
      const cost = Number(row.cost || 0);
      return {
        revenue, uncostedRevenue: uncosted, cost, profit: revenue - uncosted - cost,
        dispatches: Number(row.dispatches || 0), tallyRevenue: Number(row.tally_revenue || 0),
      };
    };

    const payload = {
      // The UI labels the final bucket wherever a comparison would otherwise
      // pit part of a day or month against a whole one (partialLastBucket).
      range,
      periodTotals: { current: period(true), previous: period(false) },
      // Tally invoices in the range whose lines have not loaded yet: not in any figure.
      stillLoading: Number(stillLoadingRows[0]?.vouchers || 0),
      branchBuckets: mixRow.branch_buckets,
      salesDays: mixRow.days,
      pickup: mixRow.pickup,
      productMix: { tree: mixRow.mix, sizes: mixRow.sizes, brandReturns: mixRow.brand_returns },
      filter,
      filterOptions: mixRow.options || { branches: [], divisions: [], salespeople: [] },
      dispatchPerformance: {
        trend: dispatchTrend,
      },
      inboundFlow: {
        trend: inboundTrend,
      },
      inventoryHealth: {
        divisionRisk,
      },
      salespersonPerformance: {
        trend: salespersonTrend,
        ranking: salespersonRanking,
      },
      divisionPerformance: {
        ranking: divisionPerformance,
      },
      approvalOps: {
        medianLagHours: Number(approvalOpsRow.median_lag_hours || 0),
        avgLagHours: Number(approvalOpsRow.avg_lag_hours || 0),
        pendingCount: Number(approvalOpsRow.pending_count || 0),
        oldestPendingHours: Number(approvalOpsRow.oldest_pending_hours || 0),
      },
      stockRisk: {
        zeroStock: Number(stockRiskRow.zero_stock || 0),
        lowStock: Number(stockRiskRow.low_stock || 0),
        totalItems: Number(stockRiskRow.total_items || 0),
      },
      reorderNow: reorderNowRows,
      deadStock: {
        itemCount: Number(deadStockData.item_count || 0),
        unitsIdle: Number(deadStockData.units_idle || 0),
        estimatedValue: Number(deadStockData.estimated_value || 0),
        uncostedItems: Number(deadStockData.uncosted_items || 0),
      },
      pendingQueue: pendingQueueRows,
      salespersonGoals: salespersonGoalRows,
      customerConcentration: customerConcentrationRows,
      activityFeed: activityFeedRows,
      abcItems: abcItemRows,
      monthlyProfit: monthlyProfitRows,
      priceDispersion: priceDispersionRows,
    };

    cacheSet(cacheKey, payload);
    return NextResponse.json({ ...payload, _cache: 'miss' });
  } catch (error) {
    console.error('Failed to load admin analytics:', error);
    return NextResponse.json({ error: 'Failed to load admin analytics', detail: error.message }, { status: 500 });
  }
});
