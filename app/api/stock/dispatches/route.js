import { NextResponse } from 'next/server';
import { ensureDatabaseAvailable, getStockContext, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import { invoiceDayExpr, invoiceDayJoinedExpr, netRevenueExpr } from '@/lib/stock-analytics-sql.mjs';

// Lists date a dispatch by its bill: it is often logged days later.
const INVOICE_DAY = invoiceDayExpr('sos');

const SORT_COLS = {
  datetime: 'invoice_date',
  shipment: 'shipment_number',
  customer: 'customer_name',
  quantities: 'total_tile_qty',
  products: 'product_names',
  status: 'status',
};

// Sorts that need no line items: the page's ids are picked first, so only those
// 25 dispatches are joined and summed instead of every dispatch ever made.
const PAGE_FIRST = { datetime: invoiceDayJoinedExpr('sos', 'tv', 'si'), shipment: 'sos.shipment_number', customer: 'c.name', status: 'sos.status' };

export const GET = stockRoute(async function GET(request) {
  const { session, appUser } = await getStockContext(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json(
      { error: 'Database not configured', message: 'Enable Neon PostgreSQL integration first.' },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
  const pageSize = Math.min(200, Math.max(1, parseInt(searchParams.get('pageSize') || '25', 10)));
  const search = searchParams.get('search')?.trim() || '';
  const sortKey = searchParams.get('sortKey') || 'datetime';
  const sortDir = searchParams.get('sortDir') === 'asc' ? 'ASC' : 'DESC';
  const offset = (page - 1) * pageSize;

  const isSalesperson = appUser?.role === 'salesperson';
  const salespersonDivisionIds = isSalesperson
    ? (appUser?.division_ids?.length ? appUser.division_ids : [-1])
    : null;

  const sortCol = SORT_COLS[sortKey] || 'invoice_date';

  try {
    const params = [];
    let pIdx = 1;

    let salespersonFilter = '';
    if (salespersonDivisionIds) {
      params.push(salespersonDivisionIds);
      salespersonFilter = `AND sos.id IN (
        SELECT DISTINCT soi2.outbound_shipment_id
        FROM stock_outbound_shipment_items soi2
        JOIN stock_items i2 ON i2.id = soi2.item_id
        WHERE i2.division_id = ANY($${pIdx++}::bigint[])
      )`;
    }

    let searchFilter = '';
    if (search) {
      params.push(`%${search}%`);
      const sp = `$${pIdx++}`;
      searchFilter = `AND (
        sos.shipment_number ILIKE ${sp}
        OR sos.invoice_number ILIKE ${sp}
        OR si.invoice_number ILIKE ${sp}
        OR sos.status ILIKE ${sp}
        OR sos.approval_status ILIKE ${sp}
        OR sos.driver_name_snapshot ILIKE ${sp}
        OR sos.truck_license_plate_snapshot ILIKE ${sp}
        OR c.name ILIKE ${sp}
        OR c.phone ILIKE ${sp}
        OR sos.id IN (
          SELECT soi3.outbound_shipment_id
          FROM stock_outbound_shipment_items soi3
          JOIN stock_items i3 ON i3.id = soi3.item_id
          WHERE i3.name ILIKE ${sp} OR i3.sku ILIKE ${sp}
        )
      )`;
    }

    // Same billable-quantity rule the invoice and the analytics pages use, so a
    // shipment shows one value everywhere it appears.
    const netRevenue = netRevenueExpr(await getStockSchemaCapabilities(), 'soi', 'i');

    // ?days=7: from that many days back, in India's day; 0 is today.
    const days = searchParams.get('days');
    if (/^\d{1,4}$/.test(days ?? '')) {
      params.push(Number(days));
      searchFilter += ` AND ${INVOICE_DAY} >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - $${pIdx++}::int`;
    }
    // ?invoiceNumber=13421: exactly that bill, for the form's "already used" note.
    const invoiceNumber = searchParams.get('invoiceNumber')?.trim();
    if (invoiceNumber) {
      params.push(invoiceNumber);
      searchFilter += ` AND UPPER(sos.invoice_number) = UPPER($${pIdx++}) AND sos.status <> 'cancelled'`;
    }

    params.push(pageSize);
    const limitParam = `$${pIdx++}`;
    params.push(offset);
    const offsetParam = `$${pIdx++}`;

    // To load items have their own list (/api/stock/to-load) until they are sent for approval.
    const where = `WHERE sos.approval_status <> 'draft' ${salespersonFilter} ${searchFilter}`;
    const pageSort = PAGE_FIRST[sortKey];
    const pageIds = pageSort
      ? `WITH page AS MATERIALIZED (
           SELECT sos.id, COUNT(*) OVER() AS total_count
           FROM stock_outbound_shipments sos
           LEFT JOIN stock_customers c ON c.id = sos.customer_id
           LEFT JOIN stock_sales_invoices si ON si.id = sos.sales_invoice_id
           LEFT JOIN tally_vouchers tv ON tv.id = sos.tally_voucher_id
           ${where}
           ORDER BY ${pageSort} ${sortDir} NULLS LAST, sos.created_at ${sortDir}, sos.id DESC
           LIMIT ${limitParam} OFFSET ${offsetParam})`
      : '';

    const rows = await sql(
      `${pageIds}
       SELECT
         sos.id,
         sos.shipment_number,
         -- The number people quote: the one typed in from Tally.
         MAX(COALESCE(sos.invoice_number, si.invoice_number)) AS invoice_number,
         sos.truck_license_plate_snapshot AS truck_license_plate,
         sos.driver_name_snapshot AS driver_name,
         sos.created_at AS dispatch_date,
         (${INVOICE_DAY})::text AS invoice_date,
         sos.status,
         sos.approval_status,
         sos.payment_status,
         sos.sales_invoice_id,
         sos.tally_voucher_id,
         c.name AS customer_name,
         c.phone AS customer_phone_number,
         COALESCE(SUM(CASE WHEN i.unit_of_measure != 'bag' THEN soi.loaded_whole_qty ELSE 0 END), 0) AS total_whole_qty,
         COALESCE(SUM(CASE WHEN i.unit_of_measure != 'bag' THEN soi.loaded_broken_qty ELSE 0 END), 0) AS total_broken_qty,
         COALESCE(SUM(CASE WHEN i.unit_of_measure = 'bag' THEN soi.loaded_whole_qty ELSE 0 END), 0) AS total_bag_qty,
         COALESCE(SUM(CASE WHEN i.unit_of_measure = 'sqft' THEN soi.qty_sqft ELSE 0 END), 0) AS total_sqft_qty,
         COALESCE(SUM(CASE WHEN i.unit_of_measure = 'sqft' THEN soi.returned_qty_sqft ELSE 0 END), 0) AS total_return_sqft_qty,
         COALESCE(SUM(CASE WHEN i.unit_of_measure != 'bag' THEN soi.loaded_whole_qty ELSE 0 END), 0)
           + COALESCE(SUM(CASE WHEN i.unit_of_measure != 'bag' THEN soi.loaded_broken_qty ELSE 0 END), 0) AS total_tile_qty,
         COALESCE(SUM(soi.returned_whole_qty), 0) AS total_return_whole_qty,
         COALESCE(SUM(soi.returned_broken_qty), 0) AS total_return_broken_qty,
         COALESCE(SUM(${netRevenue}), 0) AS total_selling_price_excl,
         COALESCE(MAX(submitter.name), MAX(submitter.email), MAX(sos.created_by), '—') AS generated_by,
         COALESCE(MAX(submitter.role), 'stock_maintainer') AS generated_by_role,
         CASE
           WHEN sos.approval_status = 'approved' THEN COALESCE(MAX(approver.name), MAX(approver.email), '—')
           ELSE '—'
         END AS approved_by,
         STRING_AGG(DISTINCT i.name, ', ' ORDER BY i.name) AS product_names,
         STRING_AGG(DISTINCT i.sku, ', ' ORDER BY i.sku) AS product_skus,
         ${pageSort ? '(SELECT MAX(total_count) FROM page)' : 'COUNT(*) OVER()'} AS total_count
       FROM stock_outbound_shipments sos
       LEFT JOIN stock_outbound_shipment_items soi ON sos.id = soi.outbound_shipment_id
       LEFT JOIN stock_items i ON i.id = soi.item_id
       LEFT JOIN stock_app_users submitter ON submitter.id = sos.submitted_by_user_id
       LEFT JOIN stock_app_users approver ON approver.id = sos.approved_by_user_id
       LEFT JOIN stock_customers c ON c.id = sos.customer_id
       LEFT JOIN stock_sales_invoices si ON si.id = sos.sales_invoice_id
       ${pageSort ? 'WHERE sos.id IN (SELECT id FROM page)' : where}
       GROUP BY sos.id, sos.shipment_number, sos.truck_license_plate_snapshot, sos.driver_name_snapshot,
                sos.created_at, sos.status, sos.approval_status, sos.payment_status, sos.sales_invoice_id, sos.tally_voucher_id, c.name, c.phone
       ORDER BY ${sortCol} ${sortDir} NULLS LAST, sos.created_at ${sortDir}, sos.id DESC
       ${pageSort ? '' : `LIMIT ${limitParam} OFFSET ${offsetParam}`}`,
      params
    );

    const total = rows.length > 0 ? Number(rows[0].total_count) : 0;

    return NextResponse.json({
      dispatches: rows.map(({ total_count, total_tile_qty, ...rest }) => rest),
      total,
      page,
      pageSize,
    });
  } catch (error) {
    console.error('Failed to fetch dispatches:', error);
    return NextResponse.json({ error: 'Failed to fetch dispatches', detail: error.message }, { status: 500 });
  }
});
