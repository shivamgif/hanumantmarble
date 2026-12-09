import { NextResponse } from 'next/server';
import { stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { customerDiffers, tallyGuard } from '@/lib/tally-invoices';

const json = (body, status = 200) => NextResponse.json(body, { status });

export const GET = stockRoute(async function GET(request) {
  const denied = await tallyGuard(request);
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const kind = ['sale', 'credit_note'].includes(params.get('kind')) ? params.get('kind') : '';
  const search = String(params.get('search') || '').trim().replace(/[%_\\]/g, (c) => `\\${c}`);
  const pageSize = Math.min(Math.max(Number(params.get('pageSize')) || 50, 1), 200);
  const page = Math.max(Number(params.get('page')) || 1, 1);
  const differs = await customerDiffers();
  const only = params.get('differs') === '1' ? [...differs] : null;

  const where = `v.kind IN ('sale', 'credit_note') AND ($1 = '' OR v.kind = $1)
    AND ($2 = '' OR v.voucher_number ILIKE '%' || $2 || '%' OR v.party_ledger ILIKE '%' || $2 || '%')
    AND ($3::bigint[] IS NULL OR v.id = ANY($3::bigint[]))`;
  const [rows, [{ total }]] = await Promise.all([
    sql(
      `SELECT v.id, v.kind, v.voucher_type, v.voucher_number, v.voucher_date::text AS date, v.party_ledger,
              v.grand_total, v.state, v.lines_loaded, v.deleted_in_tally_at IS NOT NULL AS deleted,
              (SELECT COUNT(*)::int FROM stock_outbound_shipments o WHERE o.tally_voucher_id = v.id) AS dispatches
         FROM tally_vouchers v WHERE ${where}
        ORDER BY v.voucher_date DESC NULLS LAST, v.id DESC LIMIT $4 OFFSET $5`,
      [kind, search, only, pageSize, (page - 1) * pageSize]
    ),
    sql(`SELECT COUNT(*)::int AS total FROM tally_vouchers v WHERE ${where}`, [kind, search, only]),
  ]);
  return json({
    invoices: rows.map((r) => ({ ...r, customerDiffers: differs.has(Number(r.id)) })),
    total,
    differsCount: differs.size,
  });
});
