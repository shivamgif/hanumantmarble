import { NextResponse } from 'next/server';
import { normalizeStockRole, stockRoute } from '@/lib/stock-workflow';
import { canViewInvoice, loadSalesInvoice, salesInvoiceGuard, sellerFor } from '@/lib/sales-invoices';
import { linkOrigin, listSends, revokeLink, sendCustomerMessage, whatsappTarget } from '@/lib/whatsapp';
import { waPhone } from '@/lib/whatsapp.mjs';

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
  return NextResponse.json({ sends: await listSends(whatsappTarget('app', access.invoice.id)) });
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
  if (!(await revokeLink(whatsappTarget('app', access.invoice.id), linkId, access.appUser.id))) {
    return NextResponse.json({ error: 'That link is already closed.' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
});
