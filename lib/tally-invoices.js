import { NextResponse } from 'next/server';
import { ensureDatabaseAvailable, getStockContext, hasAnyStockRole } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { namesAgree } from '@/lib/tally-match.mjs';
import { TALLY_INVOICE_ROLES } from '@/lib/tally-invoice-roles.mjs';

// Invoices → From Tally: Tally sales and credit notes as the sync stored them.
// Admin, manager and read-only admin until Phase 2 links Tally's salespeople to
// app users. Never shows payment status: payments live only in Tally.
export { TALLY_INVOICE_ROLES };
const json = (body, status = 200) => NextResponse.json(body, { status });

export async function tallyGuard(request) {
  const { session, appUser } = await getStockContext(request);
  if (!session) return json({ error: 'Unauthorized' }, 401);
  if (!(await ensureDatabaseAvailable())) return json({ error: 'Database not configured' }, 503);
  if (!hasAnyStockRole(appUser, TALLY_INVOICE_ROLES)) return json({ error: 'Forbidden' }, 403);
  return null;
}

/** Tally vouchers whose linked dispatch's customer does not look like the Tally party. */
// ponytail: compares every linked pair per request (~7k rows a year); store a flag at link time if it gets slow.
export async function customerDiffers() {
  const rows = await sql(
    `SELECT o.tally_voucher_id AS id, c.name AS customer, v.party_ledger
       FROM stock_outbound_shipments o
       JOIN tally_vouchers v ON v.id = o.tally_voucher_id
       LEFT JOIN stock_customers c ON c.id = o.customer_id`
  );
  return new Set(rows.filter((r) => !namesAgree(r.customer, r.party_ledger)).map((r) => Number(r.id)));
}
