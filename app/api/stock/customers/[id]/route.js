import { NextResponse } from 'next/server';
import { getRoleFlags, getStockContext, hasAnyStockRole, normalizeStockRole, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { netRevenueExpr, ownershipFilter } from '@/lib/stock-analytics-sql.mjs';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import { customerItems } from '@/lib/sales-invoices';
import { listInvoices } from '@/lib/tally-invoices';

/**
 * One customer: their invoices (the app's and Tally's, as on the Invoices page), dispatches and what they
 * last paid. A salesperson sees their own sales only.
 */
export const GET = stockRoute(async function GET(request, context) {
  const { appUser } = await getStockContext(request);
  if (!hasAnyStockRole(appUser, ['admin', 'manager', 'read_only_admin', 'salesperson'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const id = Number((await context.params).id) || 0;
  const owner = normalizeStockRole(appUser.role) === 'salesperson' ? Number(appUser.id) : null;
  const caps = await getStockSchemaCapabilities();

  const [[customer], { invoices }, dispatches, items] = await Promise.all([
    sql('SELECT id, name, phone FROM stock_customers WHERE id = $1', [id]),
    // Every role here sees Tally's invoices (TALLY_INVOICE_ROLES).
    listInvoices({ customerId: id, ownerUserId: owner, withTally: true, limit: 100 }),
    sql(
      `SELECT o.id, o.shipment_number, o.invoice_number, o.sales_invoice_id, o.tally_voucher_id, o.created_at, o.approval_status, SUM(${netRevenueExpr(caps, 'soi', 'i')}) AS value
       FROM stock_outbound_shipments o
       JOIN stock_outbound_shipment_items soi ON soi.outbound_shipment_id = o.id
       JOIN stock_items i ON i.id = soi.item_id
       WHERE o.customer_id = $1 AND o.approval_status NOT IN ('rejected', 'draft') ${owner ? `AND ${ownershipFilter(caps, 'o', '$2')}` : ''}
       GROUP BY o.id ORDER BY o.id DESC LIMIT 100`,
      owner ? [id, owner] : [id]
    ),
    customerItems(id, owner),
  ]);
  if (!customer || (owner && !invoices.length && !dispatches.length)) {
    return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
  }
  return NextResponse.json({
    customer: { id: Number(customer.id), name: customer.name, phone: customer.phone },
    invoices: invoices.map((row) => ({
      source: row.source, id: row.id, number: row.invoice_number || row.proforma_number, tallyNumber: row.dispatch_invoice_number,
      status: row.status, kind: row.kind, dispatches: row.dispatches, deleted: row.deleted,
      dispatch_id: row.dispatch_id, fully_sent: row.fully_sent, billed: row.billed, day_text: row.day_text, total: row.grand_total, date: row.invoice_date_text || row.created_at,
    })),
    // What a dispatch was worth shows to the people who see it on the dispatch list.
    dispatches: dispatches.map(({ value, ...row }) => (getRoleFlags(appUser.role).canViewAllAnalytics ? { ...row, value } : row)),
    items,
  });
});
