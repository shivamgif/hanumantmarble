import { NextResponse } from 'next/server';
import { stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { namesAgree } from '@/lib/tally-match.mjs';
import { tallyGuard } from '@/lib/tally-invoices';

const json = (body, status = 200) => NextResponse.json(body, { status });

/** One Tally invoice or credit note: header, items per godown, other charges and taxes, and the app dispatches linked to it. */
export const GET = stockRoute(async function GET(request, context) {
  const denied = await tallyGuard(request);
  if (denied) return denied;
  const id = Number((await context.params).id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: 'Invalid id' }, 400);

  const [voucher] = await sql(
    `SELECT id, kind, voucher_type, voucher_number, voucher_date::text AS date, party_ledger, party_gstin, place_of_supply,
            vehicle, salesman_raw, reference, taxable, grand_total, state, problems, lines_loaded,
            deleted_in_tally_at, data
       FROM tally_vouchers WHERE id = $1 AND kind IN ('sale', 'credit_note')`,
    [id]
  );
  if (!voucher) return json({ error: 'Not found' }, 404);

  const [lines, dispatches] = await Promise.all([
    sql(
      `SELECT line_no, batch_no, tally_item, qty, unit, rate, amount, hsn, gst_rate, godown
         FROM tally_voucher_lines WHERE voucher_id = $1 ORDER BY line_no, batch_no`,
      [id]
    ),
    sql(
      `SELECT o.id, o.shipment_number, o.dispatch_date::date::text AS date, o.status, o.approval_status, c.name AS customer
         FROM stock_outbound_shipments o LEFT JOIN stock_customers c ON c.id = o.customer_id
        WHERE o.tally_voucher_id = $1 ORDER BY o.dispatch_date, o.id`,
      [id]
    ),
  ]);

  // Only what the screen shows; bill-wise allocations stay out (payments live only in Tally).
  const data = voucher.data || {};
  return json({
    invoice: {
      ...voucher,
      data: undefined,
      address: data.addressLines || [],
      narration: data.narration || '',
      charges: (data.ledgers || []).filter((l) => !l.isParty).map((l) => ({ name: l.name, amount: l.amount })),
    },
    lines,
    dispatches: dispatches.map((d) => ({ ...d, customerDiffers: !namesAgree(d.customer, voucher.party_ledger) })),
  });
});
