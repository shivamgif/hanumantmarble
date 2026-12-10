import { sql, withTenant } from '@/lib/db';
import { companyProfile } from '@/lib/company';
import { loadSalesInvoice, sellerFor } from '@/lib/sales-invoices';
import { loadTallyInvoice, tallySendProblem } from '@/lib/tally-invoices';
import { bufferToDataUrl } from '@/lib/stock-workflow';
import { hashLinkToken, linkTenant } from '@/lib/whatsapp';

// What the printed invoice shows, and nothing else: no ids of staff, no cost,
// no internal notes beyond the remarks already printed on the paper.
const INVOICE_FIELDS = [
  'ack_date', 'ack_no', 'advance_amount', 'advance_date_text', 'advance_id_proof', 'advance_mode', 'bill_to_address', 'bill_to_city',
  'bill_to_gstin', 'bill_to_name', 'bill_to_phone', 'bill_to_pincode', 'bill_to_state_code', 'created_at',
  'dispatch_number', 'dispatch_vehicle_number', 'einvoice_status', 'grand_total', 'invoice_date_text', 'invoice_number',
  'irn', 'location_type', 'notes', 'reference', 'proforma_date_text', 'proforma_number', 'proforma_rev', 'proforma_valid_until_text',
  'salesperson_name', 'salesperson_phone', 'ship_to_address', 'ship_to_pincode', 'signed_qr', 'status',
];
const BUSINESS_FIELDS = ['legalName', 'tradeName', 'gstin', 'stateCode', 'address', 'phone', 'email', 'bankName', 'bankAccount', 'bankIfsc', 'upiId'];
const pick = (source, keys) => Object.fromEntries(keys.filter((key) => source?.[key] !== undefined).map((key) => [key, source[key]]));

// One answer for unknown, expired, revoked and withdrawn: a visitor learns nothing by guessing.
const gone = () => Response.json({ error: 'This link has expired or was turned off. Ask the sender for a new one.' }, { status: 404 });

/**
 * A customer opening a WhatsApp link, not signed in. The secret is hashed and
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

    const [seller, company, [logo]] = await Promise.all([
      tally ? tally.seller : sellerFor(invoice),
      companyProfile(),
      sql('SELECT logo, logo_mime FROM tenants WHERE id = app_tenant() AND logo IS NOT NULL'),
    ]);
    const uploaded = logo ? bufferToDataUrl(logo.logo, logo.logo_mime) : null;
    return Response.json({
      // Godowns are the business's own: a Tally line's godown stays off the customer's copy.
      invoice: { ...pick(invoice, INVOICE_FIELDS), items: (invoice.items || []).map(({ itemId, divisionId, godown, ...printed }) => printed) },
      fromTally: Boolean(tally),
      seller: { business: pick(seller?.business, BUSINESS_FIELDS), location: { name: seller?.location?.name } },
      // Inlined: the logo route needs a signed-in session. markLogo heads the
      // page: the uploaded logo, else the company's built-in one (a public file).
      company: { name: company?.name || '', invoiceTerms: company?.invoiceTerms || '', hasUploadedLogo: Boolean(logo), logo: uploaded, markLogo: uploaded || company?.logo || null },
      expiresAt: link.expires_at,
    });
  });
}
