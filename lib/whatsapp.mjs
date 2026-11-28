/**
 * Customer WhatsApp messages, written as Meta message templates from day one.
 * Today (channel 'manual') the app fills the {{n}} values and opens WhatsApp
 * with the text and link; staff press send. With the Cloud API the same
 * template name and values go to Meta, and the button's {{1}} is the link
 * token, so the URL a customer taps never changes. Submit these bodies to Meta
 * as they are: category UTILITY, a URL button "<origin>/i/{{1}}".
 * Meta's rules kept here: values numbered in order, never at the very start or
 * end of the body.
 */
export const TEMPLATES = {
  invoice_ready: {
    en: {
      body: 'Hello {{1}}, your Tax Invoice {{2}} dated {{3}} for ₹{{4}} from {{5}} is ready. Tap below to view or download it. The link works for 30 days.',
      button: 'View invoice',
    },
    hi: {
      body: 'नमस्ते {{1}}, आपका टैक्स इनवॉइस {{2}} (दिनांक {{3}}, राशि ₹{{4}}) {{5}} की ओर से तैयार है। देखने या डाउनलोड करने के लिए नीचे टैप करें। यह लिंक 30 दिन तक चलेगा।',
      button: 'इनवॉइस देखें',
    },
  },
  proforma_ready: {
    en: {
      body: 'Hello {{1}}, your Proforma Invoice {{2}} dated {{3}} for ₹{{4}} from {{5}} is ready. Tap below to view or download it. The link works for 30 days.',
      button: 'View proforma',
    },
    hi: {
      body: 'नमस्ते {{1}}, आपका प्रोफॉर्मा इनवॉइस {{2}} (दिनांक {{3}}, राशि ₹{{4}}) {{5}} की ओर से तैयार है। देखने या डाउनलोड करने के लिए नीचे टैप करें। यह लिंक 30 दिन तक चलेगा।',
      button: 'प्रोफॉर्मा देखें',
    },
  },
};

/** A link's secret: 32 random bytes, base64url. Anything else is never looked up. */
export const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * A number as both wa.me and the Cloud API take it: country code, no "+".
 * ponytail: India only (91 + a 10-digit mobile); other countries when a customer needs one.
 */
export function waPhone(raw) {
  let digits = String(raw ?? '').replace(/\D/g, '').replace(/^00/, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return /^91[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** "919876543210" → "+91 98765 43210". */
export const showPhone = (phone) => `+${phone.slice(0, 2)} ${phone.slice(2, 7)} ${phone.slice(7)}`;

const printDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('-') : '');
const rupees = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Which template an invoice goes out with, and its values; null when it cannot
 * be sent: only an issued tax invoice or a live proforma is a document a
 * customer should hold.
 */
export function invoiceTemplate(invoice, sellerName) {
  const common = [invoice.bill_to_name || 'Customer'];
  const tail = [rupees(invoice.grand_total), sellerName || ''];
  if (invoice.status === 'approved' && invoice.invoice_number) {
    return { name: 'invoice_ready', params: [...common, invoice.invoice_number, printDate(invoice.invoice_date_text), ...tail] };
  }
  if (invoice.status === 'pending' && invoice.proforma_number) {
    return { name: 'proforma_ready', params: [...common, invoice.proforma_number, printDate(invoice.proforma_date_text), ...tail] };
  }
  return null;
}

/** The text a person sends by hand: the template body filled in, then the button as a link. */
export function renderTemplate(name, language, params, url) {
  const template = TEMPLATES[name][language] || TEMPLATES[name].en;
  const body = template.body.replace(/\{\{(\d+)\}\}/g, (_, n) => params[n - 1] ?? '');
  return `${body}\n\n${template.button}: ${url}`;
}

export const waMeUrl = (phone, text) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
