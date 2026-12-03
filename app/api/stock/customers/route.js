import { NextResponse } from 'next/server';
import { getStockContext, hasAnyStockRole, normalizeStockRole, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { ownershipFilter } from '@/lib/stock-analytics-sql.mjs';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';

/** ?search=: the topbar's customer lookup, by name or phone. A salesperson finds only those they sold to. */
export const GET = stockRoute(async function GET(request) {
  const { appUser } = await getStockContext(request);
  if (!hasAnyStockRole(appUser, ['admin', 'manager', 'read_only_admin', 'salesperson'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const search = new URL(request.url).searchParams.get('search')?.trim().slice(0, 100) || '';
  if (search.length < 2) return NextResponse.json({ customers: [] });
  const values = [`%${search}%`];
  let own = '';
  if (normalizeStockRole(appUser.role) === 'salesperson') {
    values.push(Number(appUser.id));
    own = `AND (EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.customer_id = c.id AND ${ownershipFilter(await getStockSchemaCapabilities(), 'o', '$2')})
      OR EXISTS (SELECT 1 FROM stock_sales_invoices si WHERE si.customer_id = c.id AND $2 IN (si.salesperson_user_id, si.created_by_user_id)))`;
  }
  const customers = await sql(
    `SELECT c.id, c.name, c.phone FROM stock_customers c
     WHERE (c.name ILIKE $1 OR c.phone ILIKE $1) ${own} ORDER BY c.name LIMIT 5`,
    values
  );
  return NextResponse.json({ customers });
});
