import { NextResponse } from 'next/server';
import { normalizeStockRole, stockRoute } from '@/lib/stock-workflow';
import { loadTallyInvoice, tallyGuard, tallyShareProblem } from '@/lib/tally-invoices';
import { customerCopy, listSends, revokeLink, sendCustomerMessage, whatsappTarget } from '@/lib/whatsapp';
import { waPhone } from '@/lib/whatsapp.mjs';

/**
 * A Tally invoice sent to customers on WhatsApp, as an app invoice is
 * (app/api/stock/sales-invoices/[id]/whatsapp): GET lists the sends, GET
 * ?copy=1 gives the customer's copy, POST logs a send, DELETE ?link=<id> turns
 * an older link off. Whoever can open the Tally invoice
 * can send it, except a read-only admin; only a sale whose items have arrived,
 * and a GST customer's only with its IRN.
 */
async function gate(request, context, { write = false } = {}) {
  const guard = await tallyGuard(request);
  if (guard.error) return guard;
  if (write && normalizeStockRole(guard.appUser.role) === 'read_only_admin') {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  const id = Number((await context.params).id);
  const loaded = Number.isInteger(id) && id > 0 ? await loadTallyInvoice(id, guard.ownerUserId) : null;
  if (!loaded) return { error: NextResponse.json({ error: 'Invoice not found' }, { status: 404 }) };
  return { ...guard, loaded, target: whatsappTarget('tally', id) };
}

export const GET = stockRoute(async function GET(request, context) {
  const copy = new URL(request.url).searchParams.has('copy');
  const access = await gate(request, context, { write: copy });
  if (access.error) return access.error;
  if (copy) {
    const problem = tallyShareProblem(access.loaded);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    return NextResponse.json(await customerCopy({ ...access.loaded, fromTally: true }));
  }
  return NextResponse.json({ sends: await listSends(access.target) });
});

export const POST = stockRoute(async function POST(request, context) {
  const access = await gate(request, context, { write: true });
  if (access.error) return access.error;
  const problem = tallyShareProblem(access.loaded);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const body = await request.json().catch(() => ({}));
  const toPhone = waPhone(body.phone);
  if (!toPhone) return NextResponse.json({ error: 'Enter a 10-digit Indian mobile number.' }, { status: 400 });

  const result = await sendCustomerMessage({
    invoice: access.loaded.invoice,
    target: access.target,
    sellerName: access.loaded.seller?.business?.legalName,
    toPhone,
    language: body.language,
    userId: access.appUser.id,
  });
  if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json(result, { status: 201 });
});

export const DELETE = stockRoute(async function DELETE(request, context) {
  const access = await gate(request, context, { write: true });
  if (access.error) return access.error;
  const linkId = Number(new URL(request.url).searchParams.get('link'));
  if (!(await revokeLink(access.target, linkId, access.appUser.id))) {
    return NextResponse.json({ error: 'That link is already closed.' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
});
