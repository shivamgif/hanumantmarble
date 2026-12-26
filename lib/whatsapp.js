import { createHash } from 'node:crypto';
import { companyProfile } from '@/lib/company';
import { sql } from '@/lib/db';
import { bufferToDataUrl, recordTimelineEvent } from '@/lib/stock-workflow';
import { invoiceTemplate, LINK_TOKEN, showPhone } from '@/lib/whatsapp.mjs';

export const NOT_SENDABLE = 'Only an open estimate or proforma, or an issued tax invoice (with its IRN, for a GST customer), can be sent.';

export const hashLinkToken = (token) => createHash('sha256').update(token).digest('hex');

/**
 * Which company a live link belongs to, or null (malformed, unknown, expired,
 * revoked). Runs before any tenant is set: invoice_link_tenant() is the one
 * lookup allowed across companies, and it returns only the id.
 */
export async function linkTenant(token) {
  if (!LINK_TOKEN.test(String(token || ''))) return null;
  const [row] = await sql('SELECT invoice_link_tenant($1) AS tenant_id', [hashLinkToken(token)]);
  return row?.tenant_id ? Number(row.tenant_id) : null;
}

// What the printed invoice shows, and nothing else: no ids of staff, no cost,
// no internal notes beyond the remarks already printed on the paper.
const INVOICE_FIELDS = [
  'ack_date', 'ack_no', 'advance_amount', 'advance_date_text', 'advance_id_proof', 'advance_mode', 'bill_to_address', 'bill_to_city',
  'bill_to_gstin', 'bill_to_name', 'bill_to_phone', 'bill_to_pincode', 'bill_to_state_code', 'created_at', 'day_text',
  'dispatch_number', 'dispatch_vehicle_number', 'einvoice_status', 'ewb_no', 'grand_total', 'id', 'invoice_date_text', 'invoice_number',
  'irn', 'location_type', 'notes', 'reference', 'proforma_date_text', 'proforma_number', 'proforma_rev', 'proforma_valid_until_text',
  'salesperson_name', 'salesperson_phone', 'ship_to_address', 'ship_to_pincode', 'signed_qr', 'status',
];
const BUSINESS_FIELDS = ['legalName', 'tradeName', 'gstin', 'stateCode', 'address', 'phone', 'email', 'bankName', 'bankAccount', 'bankIfsc', 'upiId'];
const pick = (source, keys) => Object.fromEntries(keys.filter((key) => source?.[key] !== undefined).map((key) => [key, source[key]]));

/** The invoice as the customer gets it: what their PDF is drawn from, and what an older link shows. */
export async function customerCopy({ invoice, seller, fromTally = false }) {
  const [company, [logo]] = await Promise.all([
    companyProfile(),
    sql('SELECT logo, logo_mime FROM tenants WHERE id = app_tenant() AND logo IS NOT NULL'),
  ]);
  const uploaded = logo ? bufferToDataUrl(logo.logo, logo.logo_mime) : null;
  return {
    // Godowns are the business's own: a Tally line's godown stays off the customer's copy.
    invoice: { ...pick(invoice, INVOICE_FIELDS), items: (invoice.items || []).map(({ itemId, divisionId, godown, ...printed }) => printed) },
    fromTally,
    seller: { business: pick(seller?.business, BUSINESS_FIELDS), location: { name: seller?.location?.name } },
    // Inlined: the logo route needs a signed-in session. markLogo heads the
    // link page: the uploaded logo, else the company's built-in one (a public file).
    company: { name: company?.name || '', invoiceTerms: company?.invoiceTerms || '', deliveryTerms: company?.deliveryTerms || '', hasUploadedLogo: Boolean(logo), logo: uploaded, markLogo: uploaded || company?.logo || null },
  };
}

/** The site an invoice link was opened on: each company's links live on its own domain. */
export function linkOrigin(headers) {
  const host = headers.get('x-forwarded-host') || headers.get('host');
  const proto = headers.get('x-forwarded-proto') || (/^(localhost|127\.)/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

/**
 * What a send is about: an app invoice or a Tally voucher. The column and
 * timeline entity come from here, never from a request.
 */
export const whatsappTarget = (kind, id) => (kind === 'tally'
  ? { column: 'tally_voucher_id', id: Number(id), entityType: 'tally_voucher' }
  : { column: 'sales_invoice_id', id: Number(id), entityType: 'sales_invoice' });

/** Every send of one invoice, newest first; one sent as a link has the link's state. */
// ponytail: newest 50 sends; an invoice sent more often than that is not a real case.
export function listSends(target) {
  return sql(
    `SELECT m.id, m.to_phone, m.channel, m.status, m.created_at, u.name AS sent_by,
            l.id AS link_id, l.expires_at, l.revoked_at, l.view_count, l.last_viewed_at,
            (l.revoked_at IS NULL AND l.expires_at > NOW()) AS link_live
     FROM stock_whatsapp_messages m
     LEFT JOIN stock_invoice_links l ON l.id = m.link_id
     LEFT JOIN stock_app_users u ON u.id = m.created_by_user_id
     WHERE m.${target.column} = $1
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT 50`,
    [target.id]
  );
}

/** Turns one of the invoice's live links off at once; false when it is already closed. */
export async function revokeLink(target, linkId, userId) {
  const [revoked] = await sql(
    `UPDATE stock_invoice_links l SET revoked_at = NOW()
     FROM stock_whatsapp_messages m
     WHERE l.id = $1 AND l.${target.column} = $2 AND l.revoked_at IS NULL AND m.link_id = l.id
     RETURNING m.to_phone`,
    [linkId, target.id]
  );
  if (!revoked) return false;
  await recordTimelineEvent({
    eventType: 'other',
    entityType: target.entityType,
    entityId: target.id,
    summary: `WhatsApp link to ${showPhone(revoked.to_phone)} turned off`,
    details: { action: 'whatsapp_revoke', linkId },
    userId,
  });
  return true;
}

/**
 * The one place a customer message is logged, as its template + values. The
 * sender's own WhatsApp carries the PDF (channel 'manual', free), so this runs
 * after the share and cannot know which chat was picked.
 * ponytail: cloud_api lands with the Meta account (memory: whatsapp-plan): POST
 * the same template and values to Meta here, keep the returned message id, and
 * let a webhook move status to delivered/read.
 * `target`: whatsappTarget() of the invoice; an app invoice when left out.
 * Returns { messageId } or { error }.
 */
export async function sendCustomerMessage({ invoice, target = whatsappTarget('app', invoice.id), sellerName, toPhone, language, userId }) {
  const template = invoiceTemplate(invoice, sellerName);
  if (!template) return { error: NOT_SENDABLE };

  const [message] = await sql(
    `INSERT INTO stock_whatsapp_messages
       (${target.column}, to_phone, template_name, language, params, channel, status, created_by_user_id)
     VALUES ($1, $2, $3, $4, $5, 'manual', 'opened_in_whatsapp', $6) RETURNING id`,
    [target.id, toPhone, template.name, language === 'hi' ? 'hi' : 'en', JSON.stringify(template.params), userId]
  );
  await recordTimelineEvent({
    eventType: 'other',
    entityType: target.entityType,
    entityId: target.id,
    summary: `PDF shared on WhatsApp for ${showPhone(toPhone)}`,
    details: { action: 'whatsapp', messageId: Number(message.id) },
    userId,
  });
  return { messageId: Number(message.id) };
}
