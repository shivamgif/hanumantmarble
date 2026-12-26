// Run: node lib/whatsapp.test.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { invoiceTemplate, LINK_TOKEN, renderTemplate, showPhone, TEMPLATES, waMeUrl, waPhone } from './whatsapp.mjs';

// Phone numbers as staff type them.
for (const raw of ['9876543210', '09876543210', '+91 98765 43210', '0091-98765-43210', '919876543210']) {
  assert.equal(waPhone(raw), '919876543210', raw);
}
for (const raw of ['', null, '12345', '5876543210', '98765432101', '+1 415 555 0100', 'Not provided']) {
  assert.equal(waPhone(raw), null, String(raw));
}
assert.equal(showPhone('919876543210'), '+91 98765 43210');

// The token format matches what the server generates, and nothing looser.
assert.match(randomBytes(32).toString('base64url'), LINK_TOKEN);
assert.doesNotMatch('../../etc/passwd', LINK_TOKEN);
assert.doesNotMatch(`${randomBytes(32).toString('base64url')}x`, LINK_TOKEN);

// Templates: Meta wants values numbered in order and never at the very start or end.
for (const [name, languages] of Object.entries(TEMPLATES)) {
  for (const [language, body] of Object.entries(languages)) {
    const numbers = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
    assert.deepEqual(numbers, [1, 2, 3, 4, 5], `${name}/${language}`);
    assert.doesNotMatch(body, /^\{\{|\}\}$/, `${name}/${language}`);
  }
}

// Open estimates, live proformas and issued invoices go out.
const base = { bill_to_name: 'Ravi Kumar', grand_total: '125000.5' };
const issued = invoiceTemplate({ ...base, status: 'approved', invoice_number: 'HM/25-26/0042', invoice_date_text: '2026-11-28' }, 'Hanumant Marble');
assert.deepEqual(issued, { name: 'invoice_ready', params: ['Ravi Kumar', 'HM/25-26/0042', '28-11-2026', '1,25,000.50', 'Hanumant Marble'] });
assert.equal(invoiceTemplate({ ...base, status: 'pending', proforma_number: 'PI/7', proforma_date_text: '2026-11-01' }, 'X').name, 'proforma_ready');
assert.deepEqual(invoiceTemplate({ ...base, id: 12, status: 'pending', day_text: '2026-12-26' }, 'X'), { name: 'estimate_ready', params: ['Ravi Kumar', '12', '26-12-2026', '1,25,000.50', 'X'] });
assert.equal(invoiceTemplate({ ...base, id: 12, status: 'cancelled' }, 'X'), null);
assert.equal(invoiceTemplate({ ...base, status: 'approved', invoice_number: 'HM/1', einvoice_status: 'pending' }, 'X'), null);
assert.equal(invoiceTemplate({ ...base, status: 'approved', invoice_number: 'HM/1', einvoice_status: 'generated' }, 'X').name, 'invoice_ready');
assert.equal(invoiceTemplate({ ...base, status: 'cancelled', invoice_number: 'HM/1' }, 'X'), null);
assert.equal(invoiceTemplate({ ...base, status: 'rejected', proforma_number: 'PI/7' }, 'X'), null);

// The hand-sent text: filled body; unknown language falls back to English.
assert.equal(
  renderTemplate('invoice_ready', 'fr', issued.params),
  'Hello Ravi Kumar, your Tax Invoice HM/25-26/0042 dated 28-11-2026 for ₹1,25,000.50 from Hanumant Marble is ready. I am sending the PDF here.'
);
assert.ok(renderTemplate('invoice_ready', 'hi', issued.params).startsWith('नमस्ते Ravi Kumar'));
assert.equal(waMeUrl('919876543210', 'a b&c'), 'https://wa.me/919876543210?text=a%20b%26c');

console.log('whatsapp ok');
