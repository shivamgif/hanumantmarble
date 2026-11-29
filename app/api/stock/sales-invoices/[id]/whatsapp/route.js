import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { normalizeStockRole, recordTimelineEvent, stockRoute } from '@/lib/stock-workflow';
import { canViewInvoice, loadSalesInvoice, salesInvoiceGuard, sellerFor } from '@/lib/sales-invoices';
import { linkOrigin, sendCustomerMessage } from '@/lib/whatsapp';
import { showPhone, waPhone } from '@/lib/whatsapp.mjs';

/**
 * An invoice sent to customers on WhatsApp: GET lists every send with its
 * link's state, POST sends (to whatever number the sender confirmed), DELETE
 * ?link=<id> revokes a link at once. Whoever can open the invoice can send it,
 * except a read-only admin.
 */
async function gate(request, context, { write = false } = {}) {
  const guard = await salesInvoiceGuard(request);
  if (guard.error) return guard;
  if (write && normalizeStockRole(guard.appUser.role) === 'read_only_admin') {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  const invoice = await loadSalesInvoice(Number((await context.params).id));
  if (!invoice || !canViewInvoice(guard.appUser, invoice)) {
    return { error: NextResponse.json({ error: 'Invoice not found' }, { status: 404 }) };
  }
  return { ...guard, invoice };
}

export const GET = stockRoute(async function GET(request, context) {
  const access = await gate(request, context);
  if (access.error) return access.error;
  // ponytail: newest 50 sends; an invoice sent more often than that is not a real case.
  const sends = await sql(
    `SELECT m.id, m.to_phone, m.channel, m.status, m.created_at, u.name AS sent_by,
            l.id AS link_id, l.expires_at, l.revoked_at, l.view_count, l.last_viewed_at,
            (l.revoked_at IS NULL AND l.expires_at > NOW()) AS link_live
     FROM stock_whatsapp_messages m
     LEFT JOIN stock_invoice_links l ON l.id = m.link_id
     LEFT JOIN stock_app_users u ON u.id = m.created_by_user_id
     WHERE m.sales_invoice_id = $1
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT 50`,
    [access.invoice.id]
  );
  return NextResponse.json({ sends });
});

export const POST = stockRoute(async function POST(request, context) {
  const access = await gate(request, context, { write: true });
  if (access.error) return access.error;
  const body = await request.json().catch(() => ({}));
  const toPhone = waPhone(body.phone);
  if (!toPhone) return NextResponse.json({ error: 'Enter a 10-digit Indian mobile number.' }, { status: 400 });

  const seller = await sellerFor(access.invoice);
  const result = await sendCustomerMessage({
    invoice: access.invoice,
    sellerName: seller?.business?.legalName,
    toPhone,
    language: body.language,
    userId: access.appUser.id,
    origin: linkOrigin(request.headers),
  });
  if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json(result, { status: 201 });
});

export const DELETE = stockRoute(async function DELETE(request, context) {
  const access = await gate(request, context, { write: true });
  if (access.error) return access.error;
  const linkId = Number(new URL(request.url).searchParams.get('link'));
  const [revoked] = await sql(
    `UPDATE stock_invoice_links l SET revoked_at = NOW()
     FROM stock_whatsapp_messages m
     WHERE l.id = $1 AND l.sales_invoice_id = $2 AND l.revoked_at IS NULL AND m.link_id = l.id
     RETURNING m.to_phone`,
    [linkId, access.invoice.id]
  );
  if (!revoked) return NextResponse.json({ error: 'That link is already closed.' }, { status: 404 });
  await recordTimelineEvent({
    eventType: 'other',
    entityType: 'sales_invoice',
    entityId: access.invoice.id,
    summary: `WhatsApp link to ${showPhone(revoked.to_phone)} turned off`,
    details: { action: 'whatsapp_revoke', linkId },
    userId: access.appUser.id,
  });
  return NextResponse.json({ ok: true });
});
