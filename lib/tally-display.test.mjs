import test from 'node:test';
import assert from 'node:assert/strict';
import { ewbMinute, ewbQrText } from './ewaybill.mjs';
import { computeInvoiceTotals } from './gst-invoice.mjs';
import { asInvoiceDocument, displayParty, seriesBranch, stateCode, tidyName, tidyParty, tidySalesman, einvoiceGap, ewbGap } from './tally-display.mjs';

test('tidyName: Title Case, spaced initials, codes kept', () => {
  assert.equal(tidyName('  RAMESH   KUMAR  VERMA '), 'Ramesh Kumar Verma');
  assert.equal(tidyName('P.Q.RASTOGI'), 'P. Q. Rastogi');
  assert.equal(tidyName('SEC-14,GOMTI NAGAR'), 'Sec-14, Gomti Nagar');
  assert.equal(tidyName('M/S SUNRISE BUILDERS PVT LTD'), 'M/S Sunrise Builders Pvt Ltd');
  assert.equal(tidyName('FLAT K-4103 DLF TOWER'), 'Flat K-4103 DLF Tower');
  assert.equal(tidyName('MR D\'COSTA'), 'Mr D\'Costa');
  assert.equal(tidyName(null), '');
});

test('tidyParty splits the locality at the run of spaces', () => {
  assert.deepEqual(tidyParty('MEERA JOSHI        GREEN PARK'), { name: 'Meera Joshi', locality: 'Green Park' });
  assert.deepEqual(tidyParty('CASH'), { name: 'Cash', locality: '' });
});

test('displayParty: the app customer when the names agree, else Tally tidied', () => {
  assert.deepEqual(displayParty('MEERA JOSHI     GREEN PARK', 'Meera Joshi', 7), { name: 'Meera Joshi', locality: 'Green Park', customerId: 7, differs: false });
  assert.deepEqual(displayParty('MEERA JOSHI     GREEN PARK', 'Tarun Bedi', 8), { name: 'Meera Joshi', locality: 'Green Park', customerId: null, differs: true });
  assert.equal(displayParty('MEERA JOSHI').differs, false);
  // A confirmed customer link: its name, and a dispatch for that same customer agrees whatever its spelling.
  assert.deepEqual(displayParty('MEERA JOSHI     GREEN PARK', null, null, { id: 9, name: 'Meera J.' }), { name: 'Meera J.', locality: 'Green Park', customerId: 9, differs: false });
  assert.deepEqual(displayParty('MEERA JOSHI     GREEN PARK', 'M. Joshi Ji', 9, { id: 9, name: 'Meera J.' }).differs, false);
  assert.equal(displayParty('MEERA JOSHI     GREEN PARK', 'Tarun Bedi', 8, { id: 9, name: 'Meera J.' }).differs, true);
});

test('seriesBranch: from the sale series, credit notes by number prefix', () => {
  const types = [
    { name: 'Sales', kind: 'sale', number_prefix: '' },
    { name: 'GST SALE BRINDAVAN', kind: 'sale', number_prefix: 'BHM/' },
    { name: 'BHM CREDIT NOTE', kind: 'credit_note', number_prefix: 'BHM/' },
  ];
  assert.equal(seriesBranch('GST SALE BRINDAVAN', types), 'Brindavan');
  assert.equal(seriesBranch('BHM CREDIT NOTE', types), 'Brindavan');
  assert.equal(seriesBranch('Sales', types), '');
  assert.equal(seriesBranch('Credit Note', types), '');
});

test('tidySalesman and stateCode', () => {
  assert.deepEqual(tidySalesman('VIKAS RANA (9811122233 )'), { name: 'Vikas Rana', phone: '9811122233' });
  assert.equal(stateCode('uttar pradesh'), '09');
  assert.equal(stateCode('Telangana'), '36');
  assert.equal(stateCode(''), '');
});

// Shapes from lib/fixtures/tally/sale-cartage-cash-discount.xml and credit-note-ref-only.xml.
const sale = {
  id: 5, kind: 'sale', voucher_number: 'AHM/1373', date: '2026-11-20', party_ledger: 'MEERA JOSHI     GREEN PARK',
  place_of_supply: 'Uttar Pradesh', salesman_raw: 'VIKAS RANA (9811122233 )', vehicle: 'SELF', grand_total: '16000.00',
  data: { addressLines: ['12 MAIN ROAD'], narration: 'INV NO- 1373', ledgers: [
    { name: 'MEERA JOSHI     GREEN PARK', amount: -16000, isParty: true },
    { name: 'Cartage  Gst', amount: 500 },
    { name: 'CGST @9%', amount: 1226.29 },
    { name: 'SGST @9%', amount: 1226.29 },
    { name: 'CASH DISCOUNT', amount: -78 },
  ] },
};

test('asInvoiceDocument: lines merged by godown, charges kept, totals land on Tally\'s', () => {
  const doc = asInvoiceDocument({
    voucher: sale,
    lines: [
      { line_no: 1, tally_item: 'SOFA  SET   3 SEATER', qty: 1, unit: 'pcs', rate: 13125.42, amount: 13125.42, hsn: '94031090', gst_rate: 18, godown: 'VRINDAVAN' },
    ],
    dispatches: [{ shipment_number: 'DSP-1' }],
  });
  assert.equal(doc.bill_to_name, 'Meera Joshi');
  assert.equal(doc.bill_to_address, 'Green Park\n12 Main Road');
  const withId = asInvoiceDocument({ voucher: { ...sale, data: { ...sale.data, addressLines: ['AADHAR NO-234567890123'], narration: 'E-way bill no-123456789012' } } });
  assert.equal(withId.bill_to_address, 'Green Park\nAadhar No-XXXX XXXX 0123');
  assert.equal(withId.notes, 'E-way bill no-123456789012');
  assert.equal(doc.bill_to_state_code, '09');
  assert.equal(doc.salesperson_name, 'Vikas Rana');
  assert.equal(doc.dispatch_vehicle_number, '');
  assert.equal(doc.dispatch_number, 'DSP-1');
  assert.deepEqual(doc.items.map((i) => [i.itemLabel, i.itemCategory, i.gstRate]), [
    ['SOFA SET 3 SEATER', 'bag', 18], ['Cartage GST', 'charge', 18], ['Cash Discount', 'charge', 0],
  ]);
  assert.equal(doc.items[0].godown, 'Vrindavan');
  const totals = computeInvoiceTotals(doc.items, '09', doc.bill_to_state_code);
  assert.equal(totals.cgst, 1226.29);
  assert.equal(totals.grandTotal, 16000);
});

test('asInvoiceDocument: a two-godown line is one line showing each godown\'s part; a credit note reads positive', () => {
  const doc = asInvoiceDocument({
    voucher: { ...sale, kind: 'credit_note', data: { ledgers: [{ name: 'CGST RETRUNS @9%', amount: -34.32 }, { name: 'SGST RETRUNS @9%', amount: -34.32 }] } },
    lines: [
      { line_no: 1, tally_item: 'TILE GLUE', qty: -1, unit: 'BAG', rate: 381.36, amount: -190.68, gst_rate: 18, godown: 'Main Location' },
      { line_no: 1, tally_item: 'TILE GLUE', qty: -1, unit: 'BAG', rate: 381.36, amount: -190.68, gst_rate: 18, godown: 'ADHAR KHERA' },
    ],
  });
  assert.equal(doc.items.length, 1);
  assert.equal(doc.items[0].qtyBags, 2);
  assert.equal(doc.items[0].godown, 'Main Location 1 BAG · Adhar Khera 1 BAG');
  const totals = computeInvoiceTotals(doc.items, '09', '09');
  assert.equal(totals.taxableTotal, 762.72);
});

test('e-invoice: printed from Tally, and a GST sale without one is named', () => {
  const data = { ...sale.data, irn: 'abc', irnAckNo: '12', irnAckDate: '2026-10-30', irnQr: 'eyJ.a.b' };
  const doc = asInvoiceDocument({ voucher: { ...sale, data } });
  assert.deepEqual([doc.irn, doc.ack_no, doc.ack_date, doc.signed_qr], ['abc', '12', '30-10-2026', 'eyJ.a.b']);
  assert.equal(asInvoiceDocument({ voucher: sale }).ack_date, '');

  const b2b = { kind: 'sale', party_gstin: '09ZZZZZ1002Z1ZK' };
  assert.equal(einvoiceGap({ ...b2b, data }, true), null);
  assert.equal(einvoiceGap({ ...b2b, data: { irn: '' } }, true), 'missing');
  assert.equal(einvoiceGap({ ...b2b, data: {} }, true), 'unread');
  assert.equal(einvoiceGap({ ...b2b, data: { irn: '' } }, false), null, 'company below the e-invoice turnover');
  assert.equal(einvoiceGap({ kind: 'sale', party_gstin: '', data: { irn: '' } }, true), null, 'buyer without GSTIN');
});

test('e-way bill: its number goes on the invoice, and a sale over the limit without one is named', () => {
  const ewb = { no: '400000000001', generatedAt: '2026-12-26T15:52', from: {}, to: { address: '2 Sample Lane' } };
  const doc = asInvoiceDocument({ voucher: { ...sale, data: { ...sale.data, ewb } } });
  assert.equal(doc.ewb_no, '400000000001');
  assert.equal(asInvoiceDocument({ voucher: { ...sale, kind: 'credit_note', data: { ...sale.data, ewb } } }).ewb, null);
  assert.equal(ewbQrText(ewb, '09TEST'), 'EWB No. : 400000000001 / GSTIN : 09TEST / Date : 26-Dec-26 3:52 PM');
  assert.equal(ewbMinute('2026-12-26T00:05'), '26-Dec-26 12:05 AM');

  const big = { kind: 'sale', grand_total: '50000.01' };
  assert.equal(ewbGap({ ...big, data: { ewb } }, 50000), null);
  assert.equal(ewbGap({ ...big, data: { ewb: null } }, 50000), 'missing');
  assert.equal(ewbGap({ ...big, data: {} }, 50000), 'unread');
  assert.equal(ewbGap({ ...big, grand_total: '50000.00', data: {} }, 50000), null, 'at the limit is not over it');
});
