import { NextResponse } from 'next/server';
import { stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { serializeBusiness } from '@/lib/gst-invoice.mjs';
import { namesAgree } from '@/lib/tally-match.mjs';
import { asInvoiceDocument } from '@/lib/tally-display.mjs';
import { tallyGuard } from '@/lib/tally-invoices';

const json = (body, status = 200) => NextResponse.json(body, { status });

/**
 * One Tally invoice or credit note as the app prints invoices (InvoiceDocument),
 * with the app dispatches linked to it and the app invoice it was raised as, if any.
 */
export const GET = stockRoute(async function GET(request, context) {
  const denied = await tallyGuard(request);
  if (denied) return denied;
  const id = Number((await context.params).id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: 'Invalid id' }, 400);

  const [voucher] = await sql(
    `SELECT v.id, v.kind, v.voucher_type, v.voucher_number, v.voucher_date::text AS date, v.party_ledger, v.party_gstin,
            v.place_of_supply, v.vehicle, v.salesman_raw, v.reference, v.grand_total, v.state, v.lines_loaded,
            v.deleted_in_tally_at, v.data, s.business_id
       FROM tally_vouchers v
       JOIN tally_companies c ON c.id = v.company_id
       JOIN tally_sync_sources s ON s.id = c.source_id
      WHERE v.id = $1 AND v.kind IN ('sale', 'credit_note')`,
    [id]
  );
  if (!voucher) return json({ error: 'Not found' }, 404);

  const [lines, dispatches, [business]] = await Promise.all([
    sql(
      `SELECT line_no, batch_no, tally_item, qty, unit, rate, amount, hsn, gst_rate, godown
         FROM tally_voucher_lines WHERE voucher_id = $1 ORDER BY line_no, batch_no`,
      [id]
    ),
    sql(
      `SELECT o.id, o.shipment_number, o.dispatch_date::date::text AS date, o.status, o.approval_status,
              o.customer_id, c.name AS customer, si.id AS app_invoice_id, si.invoice_number AS app_ref
         FROM stock_outbound_shipments o
         LEFT JOIN stock_customers c ON c.id = o.customer_id
         LEFT JOIN stock_sales_invoices si ON si.id = o.sales_invoice_id
        WHERE o.tally_voucher_id = $1 ORDER BY o.dispatch_date, o.id`,
      [id]
    ),
    sql('SELECT * FROM stock_businesses WHERE id = $1', [voucher.business_id]),
  ]);

  const seller = { business: business ? serializeBusiness(business) : null, location: {} };
  const first = dispatches[0];
  const app = dispatches.find((d) => d.app_invoice_id);
  return json({
    invoice: asInvoiceDocument({
      voucher,
      lines,
      dispatches,
      customer: first?.customer,
      customerId: first?.customer_id,
      homeState: seller.business?.stateCode || '',
    }),
    seller,
    linesLoaded: voucher.lines_loaded,
    held: voucher.state === 'held',
    appInvoice: app ? { id: Number(app.app_invoice_id), number: app.app_ref } : null,
    dispatches: dispatches.map((d) => ({
      id: d.id, shipment_number: d.shipment_number, date: d.date, status: d.status, approval_status: d.approval_status,
      customer: d.customer, customerDiffers: !namesAgree(d.customer, voucher.party_ledger),
    })),
  });
});
