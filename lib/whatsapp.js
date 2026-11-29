import { createHash, randomBytes } from 'node:crypto';
import { sql } from '@/lib/db';
import { recordTimelineEvent } from '@/lib/stock-workflow';
import { invoiceTemplate, LINK_TOKEN, renderTemplate, showPhone, waMeUrl } from '@/lib/whatsapp.mjs';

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

/** The site a link points at: the host the sender is using, so each company's links open on its own domain. */
export function linkOrigin(headers) {
  const host = headers.get('x-forwarded-host') || headers.get('host');
  const proto = headers.get('x-forwarded-proto') || (/^(localhost|127\.)/.test(host) ? 'http' : 'https');
  return `${proto}://${host}`;
}

/**
 * The one way to message a customer. Makes a fresh 30-day link, logs the
 * message as its template + values, and delivers it the way the company is set
 * up (tenants.settings.whatsapp.mode):
 *   manual    → returns a wa.me URL; the sender's own WhatsApp sends it. Free.
 *   cloud_api → (later) POST the same template name and values to Meta, keep
 *               the returned message id; a webhook moves status to delivered/read.
 * Returns { messageId, waUrl } or { error }.
 */
export async function sendCustomerMessage({ invoice, sellerName, toPhone, language, userId, origin }) {
  const template = invoiceTemplate(invoice, sellerName);
  if (!template) return { error: 'Only an issued tax invoice or a live proforma can be sent.' };

  const [tenant] = await sql(`SELECT settings->'whatsapp'->>'mode' AS mode FROM tenants WHERE id = app_tenant()`);
  const mode = tenant?.mode || 'manual';
  // ponytail: cloud_api lands with the Meta account (memory: whatsapp-plan); until then every company is manual.
  if (mode !== 'manual') return { error: 'WhatsApp Business API sending is not set up yet.' };

  const token = randomBytes(32).toString('base64url');
  const [link] = await sql(
    `INSERT INTO stock_invoice_links (sales_invoice_id, token_hash, created_by_user_id) VALUES ($1, $2, $3) RETURNING id`,
    [invoice.id, hashLinkToken(token), userId]
  );
  const lang = language === 'hi' ? 'hi' : 'en';
  const [message] = await sql(
    `INSERT INTO stock_whatsapp_messages
       (sales_invoice_id, link_id, to_phone, template_name, language, params, channel, status, created_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'manual', 'opened_in_whatsapp', $7) RETURNING id`,
    [invoice.id, link.id, toPhone, template.name, lang, JSON.stringify(template.params), userId]
  );
  await recordTimelineEvent({
    eventType: 'other',
    entityType: 'sales_invoice',
    entityId: invoice.id,
    summary: `Sent on WhatsApp to ${showPhone(toPhone)}`,
    details: { action: 'whatsapp', messageId: Number(message.id), linkId: Number(link.id) },
    userId,
  });
  const text = renderTemplate(template.name, lang, template.params, `${origin}/i/${token}`);
  return { messageId: Number(message.id), waUrl: waMeUrl(toPhone, text) };
}
