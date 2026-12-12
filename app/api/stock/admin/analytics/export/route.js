import { NextResponse } from 'next/server';
import { ensureDatabaseAvailable, getStockContext, hasAnyStockRole, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import {
  availableQtyExpr,
  idleSinceExpr,
  idleStockWhere,
  lastTallySaleCte,
  marginColumns,
  quietCustomersSql,
  salesFilterFromParams,
  salesLinesCte,
  salesMarginAggregates,
  shippedFilter,
  unitCostCte,
} from '@/lib/stock-analytics-sql.mjs';
import { parseAnalyticsRange } from '@/lib/analytics-range.mjs';

function csvEscape(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (s.includes('"') || s.includes(',') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function rowsToCsv(headers, rows) {
  const head = headers.map((h) => csvEscape(h.label)).join(',');
  const body = rows
    .map((row) => headers.map((h) => csvEscape(typeof h.accessor === 'function' ? h.accessor(row) : row[h.accessor])).join(','))
    .join('\n');
  return `${head}\n${body}\n`;
}

function csvResponse(filename, body) {
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}

export const GET = stockRoute(async function GET(request) {
  const { session, appUser } = await getStockContext(request);
  if (!session || !hasAnyStockRole(appUser, ['admin', 'manager', 'read_only_admin'])) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const type = (searchParams.get('type') || 'leaderboard').toLowerCase();

  try {
    // Same window as the page the CSV was downloaded from.
    const { from: startDate, to: endDate, bucket, days } = parseAnalyticsRange(searchParams);
    const range = { startDate, endDate };
    const unit = bucket === 'day' ? 'day' : 'month';
    const stamp = new Date().toISOString().slice(0, 10);
    const schemaCaps = await getStockSchemaCapabilities();
    // Same expressions the dashboard uses, so a CSV and the screen it was
    // exported from can never disagree.
    const availableQty = availableQtyExpr(schemaCaps, 'i');
    const sales = salesLinesCte(schemaCaps, { filter: salesFilterFromParams(searchParams) });

    if (type === 'leaderboard') {
      const rows = await sql(
        `WITH ${unitCostCte(schemaCaps)}, ${sales}, totals AS (
           SELECT
             sl.seller AS salesperson,
             COUNT(DISTINCT sl.src || sl.doc_id) FILTER (WHERE NOT sl.is_return)::int AS shipments,
             COALESCE(SUM(sl.cost_units), 0)::numeric(14,2) AS quantity,
             COALESCE(SUM(sl.revenue), 0)::numeric(14,2) AS revenue,
             ${salesMarginAggregates()}
           FROM sales_lines sl
           LEFT JOIN unit_cost uc ON uc.item_id = sl.item_id
           GROUP BY salesperson
         )
         SELECT salesperson, shipments, quantity, revenue, uncosted_revenue, cost, ${marginColumns()}
         FROM totals
         ORDER BY revenue DESC`,
        [range.startDate, range.endDate]
      );

      const headers = [
        { label: 'Salesperson', accessor: 'salesperson' },
        { label: 'Invoices', accessor: 'shipments' },
        { label: 'Units (boxes, bags, sqft; linked products)', accessor: 'quantity' },
        { label: 'Revenue (INR)', accessor: 'revenue' },
        { label: 'Cost (INR)', accessor: 'cost' },
        { label: 'Gross Profit (INR)', accessor: 'gross_profit' },
        { label: 'Margin %', accessor: 'margin_pct' },
        { label: 'Uncosted Revenue (INR)', accessor: 'uncosted_revenue' },
      ];
      return csvResponse(`leaderboard_${range.startDate}_to_${range.endDate}_${stamp}.csv`, rowsToCsv(headers, rows));
    }

    if (type === 'quiet') {
      const rows = await sql(quietCustomersSql(schemaCaps, 5000));
      const headers = [
        { label: 'Customer', accessor: 'customer' },
        { label: 'Area', accessor: 'area' },
        { label: 'Phone', accessor: 'phone' },
        { label: 'Invoices', accessor: 'invoices' },
        { label: 'Lifetime Value (INR, since Apr 2026)', accessor: 'lifetime_value' },
        { label: 'First Purchase', accessor: 'first_day' },
        { label: 'Last Purchase', accessor: 'last_day' },
      ];
      return csvResponse(`quiet_customers_${stamp}.csv`, rowsToCsv(headers, rows));
    }

    if (type === 'risk') {
      const rows = await sql(
        `SELECT
           i.sku,
           i.name,
           COALESCE(d.name, 'Uncategorized') AS division,
           ${availableQty}::numeric(14,2) AS available_qty,
           i.unit_of_measure,
           COALESCE(i.reorder_level, 0) AS reorder_level,
           CASE
             WHEN ${availableQty} <= 0 THEN 'ZERO_STOCK'
             WHEN ${availableQty} <= COALESCE(i.reorder_level, 0) THEN 'LOW_STOCK'
             ELSE 'OK'
           END AS status
         FROM stock_items i
         LEFT JOIN stock_divisions d ON d.id = i.division_id
         WHERE i.is_active = TRUE
           AND ${availableQty} <= COALESCE(i.reorder_level, 0)
         ORDER BY available_qty ASC`,
        []
      );
      const headers = [
        { label: 'SKU', accessor: 'sku' },
        { label: 'Item', accessor: 'name' },
        { label: 'Division', accessor: 'division' },
        { label: 'Available Qty', accessor: 'available_qty' },
        { label: 'Unit', accessor: 'unit_of_measure' },
        { label: 'Reorder Level', accessor: 'reorder_level' },
        { label: 'Status', accessor: 'status' },
      ];
      return csvResponse(`stock_risk_${stamp}.csv`, rowsToCsv(headers, rows));
    }

    if (type === 'trends') {
      const rows = await sql(
        `WITH periods AS (
           SELECT generate_series(date_trunc('${unit}', $1::date), date_trunc('${unit}', $2::date), interval '1 ${unit}')::date AS bucket
         ), inbound AS (
           SELECT
             date_trunc('${unit}', COALESCE(s.arrival_date, s.created_at))::date AS bucket,
             COUNT(*)::int AS arrivals,
             COALESCE(SUM(s.grand_total / (1 + COALESCE(s.gst_percent, 0) / 100.0)), 0)::numeric(14,2) AS inbound_value
           FROM stock_inbound_shipments s
           WHERE COALESCE(s.arrival_date, s.created_at)::date BETWEEN $1::date AND $2::date
             AND s.approval_status <> 'rejected' AND s.status <> 'cancelled'
           GROUP BY bucket
         ), ${sales}, outbound AS (
           SELECT
             date_trunc('${unit}', sl.day)::date AS bucket,
             COUNT(DISTINCT sl.src || sl.doc_id) FILTER (WHERE NOT sl.is_return)::int AS dispatches,
             COALESCE(SUM(sl.cost_units), 0)::numeric(14,2) AS dispatched_units,
             COALESCE(SUM(sl.revenue), 0)::numeric(14,2) AS dispatched_value
           FROM sales_lines sl
           GROUP BY bucket
         )
         SELECT
           to_char(p.bucket, '${unit === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM'}') AS month,
           COALESCE(i.arrivals, 0) AS arrivals,
           COALESCE(i.inbound_value, 0) AS inbound_value,
           COALESCE(o.dispatches, 0) AS dispatches,
           COALESCE(o.dispatched_units, 0) AS dispatched_units,
           COALESCE(o.dispatched_value, 0) AS dispatched_value
         FROM periods p
         LEFT JOIN inbound i ON i.bucket = p.bucket
         LEFT JOIN outbound o ON o.bucket = p.bucket
         ORDER BY p.bucket ASC`,
        [range.startDate, range.endDate]
      );
      const headers = [
        { label: unit === 'day' ? 'Date' : 'Month', accessor: 'month' },
        { label: 'Arrivals', accessor: 'arrivals' },
        { label: 'Purchases before GST (INR)', accessor: 'inbound_value' },
        { label: 'Invoices', accessor: 'dispatches' },
        { label: 'Units sold (linked products)', accessor: 'dispatched_units' },
        { label: 'Sales before GST, less returns (INR)', accessor: 'dispatched_value' },
      ];
      return csvResponse(`monthly_trends_${range.startDate}_to_${range.endDate}.csv`, rowsToCsv(headers, rows));
    }

    if (type === 'reorder') {
      const rows = await sql(
        `WITH ${salesLinesCte(schemaCaps)}, velocity AS (
           SELECT sl.item_id, SUM(sl.cost_units)::numeric AS sold_in_range
           FROM sales_lines sl
           WHERE sl.app_stock AND sl.item_id IS NOT NULL
           GROUP BY sl.item_id
         )
         SELECT
           i.sku,
           i.name,
           COALESCE(d.name, 'Uncategorized') AS division,
           ${availableQty}::numeric(14,2) AS available_qty,
           i.unit_of_measure,
           COALESCE(i.reorder_level, 0) AS reorder_level,
           v.sold_in_range,
           ROUND(GREATEST(${availableQty}, 0) / (v.sold_in_range / $3::numeric), 1) AS days_cover
         FROM stock_items i
         JOIN velocity v ON v.item_id = i.id
         LEFT JOIN stock_divisions d ON d.id = i.division_id
         WHERE i.is_active = TRUE
           AND v.sold_in_range > 0
           AND ${availableQty} <= COALESCE(i.reorder_level, 0)
         ORDER BY days_cover ASC, v.sold_in_range DESC`,
        [startDate, endDate, days]
      );
      const headers = [
        { label: 'SKU', accessor: 'sku' },
        { label: 'Item', accessor: 'name' },
        { label: 'Division', accessor: 'division' },
        { label: 'Available Qty', accessor: 'available_qty' },
        { label: 'Unit', accessor: 'unit_of_measure' },
        { label: 'Reorder Level', accessor: 'reorder_level' },
        { label: `Sold ${startDate} to ${endDate}`, accessor: 'sold_in_range' },
        { label: 'Days Cover', accessor: 'days_cover' },
      ];
      return csvResponse(`reorder_now_${startDate}_to_${endDate}.csv`, rowsToCsv(headers, rows));
    }

    if (type === 'deadstock') {
      const rows = await sql(
        `WITH ${unitCostCte(schemaCaps)}, ${lastTallySaleCte()}
         SELECT
           i.sku,
           i.name,
           COALESCE(d.name, 'Uncategorized') AS division,
           ${availableQty}::numeric(14,2) AS units_idle,
           i.unit_of_measure,
           uc.cost_per_unit::numeric(14,2) AS unit_cost,
           (${availableQty} * uc.cost_per_unit)::numeric(14,2) AS estimated_value,
           GREATEST((SELECT MAX(o2.dispatch_date) FROM stock_outbound_shipment_items osi2
              JOIN stock_outbound_shipments o2 ON o2.id = osi2.outbound_shipment_id
              WHERE osi2.item_id = i.id AND ${shippedFilter('o2')}), lts.last_day) AS last_dispatch_date,
           (CURRENT_DATE - (${idleSinceExpr(schemaCaps, 'i', 'lts')})::date)::int AS days_idle
         FROM stock_items i
         LEFT JOIN stock_divisions d ON d.id = i.division_id
         LEFT JOIN unit_cost uc ON uc.item_id = i.id
         LEFT JOIN last_tally_sale lts ON lts.item_id = i.id
         WHERE ${idleStockWhere(schemaCaps, 'i', '$1::date', 'lts')}
         ORDER BY estimated_value DESC NULLS LAST, units_idle DESC`,
        [startDate]
      );
      const headers = [
        { label: 'SKU', accessor: 'sku' },
        { label: 'Item', accessor: 'name' },
        { label: 'Division', accessor: 'division' },
        { label: 'Units Idle', accessor: 'units_idle' },
        { label: 'Unit', accessor: 'unit_of_measure' },
        { label: 'Unit Cost (INR)', accessor: (row) => row.unit_cost ?? 'unknown' },
        { label: 'Estimated Value (INR)', accessor: (row) => row.estimated_value ?? 'unknown' },
        { label: 'Last Sale', accessor: (row) => row.last_dispatch_date ? new Date(row.last_dispatch_date).toISOString().slice(0, 10) : 'never' },
        { label: 'Days Idle', accessor: 'days_idle' },
      ];
      return csvResponse(`dead_stock_since_${startDate}.csv`, rowsToCsv(headers, rows));
    }

    return NextResponse.json({ error: 'Unknown export type' }, { status: 400 });
  } catch (error) {
    console.error('Analytics CSV export failed:', error);
    return NextResponse.json({ error: 'Export failed', detail: error.message }, { status: 500 });
  }
});
