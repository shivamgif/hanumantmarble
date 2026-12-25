import { sql, withTenant } from '@/lib/db';
import { loadSalesInvoice, sellerFor } from '@/lib/sales-invoices';
import { loadTallyInvoice, tallySendProblem } from '@/lib/tally-invoices';
import { customerCopy, hashLinkToken, linkTenant } from '@/lib/whatsapp';

// One answer for unknown, expired, revoked and withdrawn: a visitor learns nothing by guessing.
const gone = () => Response.json({ error: 'This link has expired or was turned off. Ask the sender for a new one.' }, { status: 404 });

/**
 * A customer opening a WhatsApp link, not signed in. New sends carry a PDF
 * instead; this serves the links already out, until their 30 days end. The secret is hashed and
 * looked up once to find its company; everything after runs under that
 * company's RLS like a normal request, and counts the view.
 */
export async function GET(request, context) {
  const { token } = await context.params;
  const tenantId = await linkTenant(token);
  if (!tenantId) return gone();
  const hash = hashLinkToken(token);

  return withTenant(tenantId, async () => {
    const [link] = await sql(
      `UPDATE stock_invoice_links SET view_count = view_count + 1, last_viewed_at = NOW()
       WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW()
       RETURNING sales_invoice_id, tally_voucher_id, expires_at`,
      [hash]
    );
    // A Tally invoice: while it can still be sent (deleted or held in Tally since, it is withdrawn).
    const tally = link?.tally_voucher_id ? await loadTallyInvoice(Number(link.tally_voucher_id)) : null;
    if (link?.tally_voucher_id && (!tally || tallySendProblem(tally))) return gone();
    const invoice = tally ? tally.invoice : link && (await loadSalesInvoice(link.sales_invoice_id));
    // A cancelled invoice still opens, stamped CANCELLED; a rejected proforma is withdrawn.
    if (!invoice || !(invoice.invoice_number || (invoice.proforma_number && invoice.status === 'pending'))) return gone();

    const copy = await customerCopy({ invoice, seller: tally ? tally.seller : await sellerFor(invoice), fromTally: Boolean(tally) });
    return Response.json({ ...copy, expiresAt: link.expires_at });
  });
}
