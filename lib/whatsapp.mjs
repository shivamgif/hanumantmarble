/**
 * Customer WhatsApp messages, written as Meta message templates from day one.
 * Today (channel 'manual') staff share the invoice PDF themselves and this text
 * opens the chat, before the PDF is in it. With the Cloud API the same template name and values go to
 * Meta. Submit these bodies as they are: category UTILITY, a DOCUMENT header
 * that carries the PDF.
 * Meta's rules kept here: values numbered in order, never at the very start or
 * end of the body.
 */
export const TEMPLATES = {
  estimate_ready: {
    en: 'Hello {{1}}, your Estimate No. {{2}} dated {{3}} for ₹{{4}} from {{5}} is ready. I am sending the PDF here.',
    hi: 'नमस्ते {{1}}, आपका एस्टिमेट नं. {{2}} (दिनांक {{3}}, राशि ₹{{4}}) {{5}} की ओर से तैयार है। PDF इसी चैट में भेजा जा रहा है।',
  },
  invoice_ready: {
    en: 'Hello {{1}}, your Tax Invoice {{2}} dated {{3}} for ₹{{4}} from {{5}} is ready. I am sending the PDF here.',
    hi: 'नमस्ते {{1}}, आपका टैक्स इनवॉइस {{2}} (दिनांक {{3}}, राशि ₹{{4}}) {{5}} की ओर से तैयार है। PDF इसी चैट में भेजा जा रहा है।',
  },
  proforma_ready: {
    en: 'Hello {{1}}, your Proforma Invoice {{2}} dated {{3}} for ₹{{4}} from {{5}} is ready. I am sending the PDF here.',
    hi: 'नमस्ते {{1}}, आपका प्रोफॉर्मा इनवॉइस {{2}} (दिनांक {{3}}, राशि ₹{{4}}) {{5}} की ओर से तैयार है। PDF इसी चैट में भेजा जा रहा है।',
  },
};

/** The secret of a link sent before invoices went as PDFs: 32 random bytes, base64url. Anything else is never looked up. */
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
 * be sent: a cancelled one, or a GST customer's invoice without its IRN, which
 * is not valid. An estimate goes by its own number until a proforma is issued.
 */
export function invoiceTemplate(invoice, sellerName) {
  const common = [invoice.bill_to_name || 'Customer'];
  const tail = [rupees(invoice.grand_total), sellerName || ''];
  if (invoice.status === 'approved' && invoice.invoice_number && invoice.einvoice_status !== 'pending') {
    return { name: 'invoice_ready', params: [...common, invoice.invoice_number, printDate(invoice.invoice_date_text), ...tail] };
  }
  if (invoice.status === 'pending' && !invoice.proforma_number) {
    return { name: 'estimate_ready', params: [...common, String(invoice.id), printDate(invoice.day_text), ...tail] };
  }
  if (invoice.status === 'pending') {
    return { name: 'proforma_ready', params: [...common, invoice.proforma_number, printDate(invoice.proforma_date_text), ...tail] };
  }
  return null;
}

/** The text a person sends by hand: the template body filled in. */
export function renderTemplate(name, language, params) {
  const body = TEMPLATES[name][language] || TEMPLATES[name].en;
  return body.replace(/\{\{(\d+)\}\}/g, (_, n) => params[n - 1] ?? '');
}

export const waMeUrl = (phone, text) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
