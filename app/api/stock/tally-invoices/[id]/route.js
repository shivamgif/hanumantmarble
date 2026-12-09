import { NextResponse } from 'next/server';
import { stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { serializeBusiness } from '@/lib/gst-invoice.mjs';
import { namesAgree } from '@/lib/tally-match.mjs';
import { asInvoiceDocument } from '@/lib/tally-display.mjs';
import { tallyGuard, tallyOwnerSql } from '@/lib/tally-invoices';

const json = (body, status = 200) => NextResponse.json(body, { status });

/**
 * One Tally invoice or credit note as the app prints invoices (InvoiceDocument),
 * with the app dispatches linked to it and the app invoice it was raised as, if any.
 */
export const GET = stockRoute(async function GET(request, context) {
  const gate = await tallyGuard(request);
  if (gate.error) return gate.error;
  const id = Number((await context.params).id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: 'Invalid id' }, 400);

  // The branch and salesperson people linked to its series and salesman tag.
  const [voucher] = await sql(
    `SELECT v.id, v.kind, v.voucher_type, v.voucher_number, v.voucher_date::text AS date, v.party_ledger, v.party_gstin,
            v.place_of_supply, v.vehicle, v.salesman_raw, v.reference, v.grand_total, v.state, v.lines_loaded,
            v.deleted_in_tally_at, v.data, s.business_id,
            bl.name AS branch_name, bl.address AS branch_address, bl.location_type AS branch_type, su.name AS seller_name, su.phone AS seller_phone
       FROM tally_vouchers v
       JOIN tally_companies c ON c.id = v.company_id
       JOIN tally_sync_sources s ON s.id = c.source_id
       LEFT JOIN tally_links bk ON bk.kind = 'series' AND bk.tally_name = v.voucher_type
       LEFT JOIN stock_locations bl ON bl.id = bk.target_id
       LEFT JOIN tally_links sk ON sk.kind = 'salesman' AND sk.tally_name = v.salesman_raw
       LEFT JOIN stock_app_users su ON su.id = sk.target_id
      WHERE v.id = $1 AND v.kind IN ('sale', 'credit_note')
        ${gate.ownerUserId ? `AND ${await tallyOwnerSql('$2')}` : ''}`,
    gate.ownerUserId ? [id, gate.ownerUserId] : [id]
  );
  if (!voucher) return json({ error: 'Not found' }, 404);

  const [lines, dispatches, [business]] = await Promise.all([
    sql(
      // A linked godown prints as the app names it.
      `SELECT l.line_no, l.batch_no, l.tally_item, l.qty, l.unit, l.rate, l.amount, l.hsn, l.gst_rate, l.godown,
              CASE gk.meta->>'role' WHEN 'broken' THEN 'Breakage' WHEN 'display' THEN gl.name || ' display' ELSE gl.name END AS godown_name
         FROM tally_voucher_lines l
         LEFT JOIN tally_links gk ON gk.kind = 'godown' AND gk.tally_name = l.godown
         LEFT JOIN stock_locations gl ON gl.id = gk.target_id
        WHERE l.voucher_id = $1 ORDER BY l.line_no, l.batch_no`,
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

  const seller = {
    business: business ? serializeBusiness(business) : null,
    location: voucher.branch_name ? { name: voucher.branch_name, address: voucher.branch_address } : {},
  };
  const first = dispatches[0];
  const app = dispatches.find((d) => d.app_invoice_id);
  const invoice = asInvoiceDocument({
    voucher,
    lines,
    dispatches,
    customer: first?.customer,
    customerId: first?.customer_id,
    homeState: seller.business?.stateCode || '',
  });
  if (voucher.seller_name) Object.assign(invoice, { salesperson_name: voucher.seller_name, salesperson_phone: voucher.seller_phone || invoice.salesperson_phone });
  if (voucher.branch_type) invoice.location_type = voucher.branch_type;
  return json({
    invoice,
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
