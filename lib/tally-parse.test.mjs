import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  extractPhones, goodsHash, parseAmount, parseCompanies, parseQty, parseRate, parseSalesman,
  parseTallyDate, parseVouchers, sanitise, splitPartyName,
} from './tally-parse.mjs';

const DIR = new URL('./fixtures/tally/', import.meta.url);
const fixture = (name) => readFileSync(new URL(name, DIR), 'utf8');
const one = (name) => {
  const r = parseVouchers(fixture(`${name}.xml`));
  assert.equal(r.error, null);
  assert.equal(r.vouchers.length, 1);
  return r.vouchers[0];
};
const godowns = (v) => v.lines.map((l) => l.batches.map((b) => `${b.godown} ${b.qty}`).join('+'));

test('sanitise drops control bytes and low character references, and renames UDF tags', () => {
  const out = sanitise('<A>x\x05y</A><B>&#4; Applicable</B><C>&#38;</C><UDF:X.LIST><UDF:X>1</UDF:X></UDF:X.LIST>');
  assert.equal(out, '<A>xy</A><B> Applicable</B><C>&#38;</C><UDF_X.LIST><UDF_X>1</UDF_X></UDF_X.LIST>');
});

test('the real quirks are in the fixtures and do not break parsing', () => {
  const all = readdirSync(DIR).filter((f) => f.endsWith('.xml')).map((f) => fixture(f)).join('');
  assert.ok(all.includes('\x05'), 'raw 0x05 kept');
  assert.ok(all.includes('&#4;'), '&#4; kept');
  assert.ok(all.includes('<UDF:'), 'UDF tags kept');
});

test('quantities, rates, amounts and dates', () => {
  assert.deepEqual(parseQty(' 30.00 box'), { qty: 30, unit: 'box', raw: '30.00 box' });
  assert.deepEqual(parseQty('153.00 SQF'), { qty: 153, unit: 'SQF', raw: '153.00 SQF' });
  assert.equal(parseQty('1 box 2 pcs').qty, null, 'compound quantities are not guessed');
  assert.deepEqual(parseRate('1355.93/box'), { rate: 1355.93, unit: 'box', raw: '1355.93/box' });
  assert.equal(parseRate('abc').rate, null);
  assert.equal(parseAmount('-1380.00'), -1380);
  assert.equal(parseAmount(''), 0);
  assert.equal(parseAmount('12,00x'), null);
  assert.equal(parseTallyDate('20261208'), '2026-12-08');
  assert.equal(parseTallyDate('20260231'), null);
  assert.equal(parseTallyDate(' 2026120'), null);
});

test('party names split into name and locality at the first run of spaces', () => {
  assert.deepEqual(splitPartyName('MEERA JOSHI        GREEN PARK'), { name: 'MEERA JOSHI', locality: 'GREEN PARK' });
  assert.deepEqual(splitPartyName('K.K. Sharma    Dlf'), { name: 'K.K. Sharma', locality: 'Dlf' });
  assert.deepEqual(splitPartyName('WOODEDGE INTERIOR DESIGN'), { name: 'WOODEDGE INTERIOR DESIGN', locality: '' });
  // The part after the spaces is the rest of a firm's name, not a place.
  assert.deepEqual(splitPartyName('VAIBHAV  LAXMI INTERPRISE'), { name: 'VAIBHAV LAXMI INTERPRISE', locality: '' });
  assert.deepEqual(splitPartyName('NOVA   ASSOCIATES CONTROLS'), { name: 'NOVA ASSOCIATES CONTROLS', locality: '' });
  // A surname before the place moves to the name; a one-word place keeps it.
  assert.deepEqual(splitPartyName('ROHAN  VERMA SAROJINI NAGAR'), { name: 'ROHAN VERMA', locality: 'SAROJINI NAGAR' });
  assert.deepEqual(splitPartyName('ROHAN  JAIN NAGAR'), { name: 'ROHAN', locality: 'JAIN NAGAR' });
  assert.deepEqual(splitPartyName('ROHAN  VERMA'), { name: 'ROHAN VERMA', locality: '' });
  assert.deepEqual(splitPartyName('ROHAN  VERMA   CHINHAT'), { name: 'ROHAN VERMA', locality: 'CHINHAT' });
  assert.deepEqual(splitPartyName('ROHAN  SINGH YADAV ALIGANJ'), { name: 'ROHAN SINGH YADAV', locality: 'ALIGANJ' });
  assert.deepEqual(splitPartyName('ROHAN  THAKUR GANJ'), { name: 'ROHAN', locality: 'THAKUR GANJ' });
  assert.deepEqual(splitPartyName('ROHAN  INDIRA NAGAR'), { name: 'ROHAN', locality: 'INDIRA NAGAR' });
});

test('salesman and phones', () => {
  assert.deepEqual(parseSalesman('VIKAS RANA (9811122233 )'), { name: 'VIKAS RANA', phone: '9811122233' });
  assert.deepEqual(parseSalesman('NO PHONE'), { name: 'NO PHONE', phone: '' });
  assert.deepEqual(parseSalesman('BAD (12345)'), { name: 'BAD', phone: '' });
  assert.deepEqual(extractPhones(['8081666160    9792937792', 'GOMTI NAGAR', '955447447', '+91 98390 12345']), {
    valid: ['8081666160', '9792937792', '9839012345'],
    invalid: ['955447447'],
  });
});

test('a sale loaded at Adhar Khera on a truck', () => {
  const v = one('sale-adhar-khera-truck');
  assert.equal(v.type, 'Sales');
  assert.equal(v.number, '12679');
  assert.equal(v.date, '2026-11-01');
  assert.equal(v.cmpGstin, '09AJVPS3729A1ZT');
  assert.equal(v.vehicle, 'UP32AA0003');
  assert.ok(v.guid.startsWith('16c90b87-5a7d-4c79-87b9-a5c4eac6547c-'));
  assert.ok(v.masterId > 0 && v.alterId > 0);
  assert.deepEqual(v.salesman, { name: 'SALESPERSON A', phone: '9000000103' });
  assert.equal(v.lines.length, 1);
  assert.deepEqual(godowns(v), ['ADHAR KHERA 2']);
  const [line] = v.lines;
  assert.equal(line.qty, 2);
  assert.equal(line.unit, 'box');
  assert.equal(line.rate, 1281.36);
  assert.equal(line.amount, 2562.72);
  assert.equal(line.gstRate, 18);
  assert.match(line.hsn, /^\d{8}$/);
});

test('one line can come from two godowns', () => {
  const v = one('sale-two-godown-line');
  assert.deepEqual(godowns(v), ['Main Location 1+ADHAR KHERA 1']);
  assert.equal(v.lines[0].qty, 2);
  assert.equal(v.lines[0].batches.reduce((s, b) => s + b.amount, 0), v.lines[0].amount);
});

test('series and godown are independent: a Brindavan invoice loaded at Adhar Khera', () => {
  const v = one('sale-bhm-at-adhar-khera');
  assert.equal(v.type, 'GST SALE BRINDAVAN');
  assert.equal(v.number, 'BHM/2383');
  assert.deepEqual(godowns(v), ['ADHAR KHERA 3']);
});

test('breakage sold with good boxes of the same tile', () => {
  const v = one('sale-with-breakage');
  assert.deepEqual(godowns(v), ['ADHAR KHERA 124', 'ADHAR KHERA 13+Brakage 1']);
});

test('display, sqft, bag, kg and set lines', () => {
  assert.deepEqual(godowns(one('sale-from-display')), ['DISPLAY 2']);
  assert.deepEqual(one('sale-sqf').lines.map((l) => `${l.qty} ${l.unit}`), ['153 SQF']);
  assert.deepEqual(one('sale-set').lines.map((l) => `${l.qty} ${l.unit}`), ['2 Set']);
  assert.deepEqual(one('sale-bag-kg').lines.map((l) => l.unit), ['box', 'box', 'box', 'BAG', 'KG', 'pcs']);
  assert.deepEqual(one('sale-main-location-pcs-self').lines.map((l) => `${l.unit} ${l.batches[0].godown}`), ['pcs Main Location']);
});

test('credit notes point at their invoice by reference, some also by bill allocation', () => {
  const both = one('credit-note-ref-and-agst');
  assert.equal(both.type, 'Credit Note');
  assert.equal(both.reference, '13088');
  assert.equal(both.referenceDate, '2026-11-07');
  assert.deepEqual(both.ledgers.find((l) => l.isParty).bills, [{ name: '13088', type: 'Agst Ref', amount: 2640 }]);
  assert.ok(both.lines.every((l) => l.amount < 0), 'goods come back: negative line amounts');
  const refOnly = one('credit-note-ref-only');
  assert.equal(refOnly.reference, '7058');
  assert.deepEqual(refOnly.ledgers.find((l) => l.isParty).bills, []);
});

test('other ledgers, inter-state tax and a buyer GSTIN', () => {
  const charges = one('sale-cartage-cash-discount');
  assert.deepEqual(charges.ledgers.filter((l) => !l.isParty).map((l) => l.name), ['Cartage  Gst', 'CGST @9%', 'SGST @9%', 'CASH DISCOUNT']);
  const igst = one('sale-inter-state');
  assert.equal(igst.placeOfSupply, 'Telangana');
  assert.ok(igst.ledgers.some((l) => /^IGST/.test(l.name)) && !igst.ledgers.some((l) => /^[CS]GST/.test(l.name)));
  assert.equal(one('sale-buyer-gstin').partyGstin, '09ZZZZZ1002Z1ZK');
});

test('e-invoice details: kept when there is an IRN, blank when there is none or it was cancelled', () => {
  const b2b = one('sale-buyer-gstin');
  assert.match(b2b.irn, /^[0-9a-f]{64}$/);
  assert.equal(b2b.irnAckNo, '142621684646428');
  assert.equal(b2b.irnAckDate, '2026-10-30');
  assert.match(b2b.irnQr, /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/, 'the whole signed QR (a JWT)');
  const none = { irn: '', irnAckNo: '', irnAckDate: null, irnQr: '' };
  const pick = ({ irn, irnAckNo, irnAckDate, irnQr }) => ({ irn, irnAckNo, irnAckDate, irnQr });
  assert.deepEqual(pick(one('sale-bag-kg')), none);
  const cancelled = fixture('sale-buyer-gstin.xml').replace('<IRNCANCELLED>No', '<IRNCANCELLED>Yes');
  assert.deepEqual(pick(parseVouchers(cancelled).vouchers[0]), none);
});

test('e-way bill: read when live, null when there is none or it was cancelled', () => {
  assert.equal(one('sale-bag-kg').ewb, null);
  const bill = (cancelled = 'No') => `<EWAYBILLDETAILS.LIST>
      <CONSIGNORADDRESS.LIST TYPE="String"><CONSIGNORADDRESS>1 Test Road,</CONSIGNORADDRESS><CONSIGNORADDRESS>Lucknow</CONSIGNORADDRESS></CONSIGNORADDRESS.LIST>
      <CONSIGNEEADDRESS.LIST TYPE="String"><CONSIGNEEADDRESS>2 Sample Lane</CONSIGNEEADDRESS></CONSIGNEEADDRESS.LIST>
      <BILLDATE>20261030</BILLDATE><DOCUMENTTYPE>Tax Invoice</DOCUMENTTYPE><CONSIGNEEPINCODE>226001</CONSIGNEEPINCODE>
      <BILLNUMBER>400000000001</BILLNUMBER><SUBTYPE>Supply</SUBTYPE><CONSIGNORPLACE>Lucknow</CONSIGNORPLACE><CONSIGNORPINCODE>226022</CONSIGNORPINCODE>
      <SHIPPEDFROMSTATE>Uttar Pradesh</SHIPPEDFROMSTATE><SHIPPEDTOSTATE>Uttar Pradesh</SHIPPEDTOSTATE><ISCANCELLED>${cancelled}</ISCANCELLED>
      <VALIDUPTO>20261031235900000</VALIDUPTO><UPDATEDDATE>20261030155200000</UPDATEDDATE>
      <TRANSPORTDETAILS.LIST><TRANSPORTMODE>1 - Road</TRANSPORTMODE><VEHICLENUMBER>UP00AA0001</VEHICLENUMBER><DISTANCE> 9</DISTANCE></TRANSPORTDETAILS.LIST>
      <TRANSPORTDETAILS.LIST><TRANSPORTMODE>1 - Road</TRANSPORTMODE><VEHICLENUMBER>UP00AA0002</VEHICLENUMBER><DISTANCE> 9</DISTANCE></TRANSPORTDETAILS.LIST>
     </EWAYBILLDETAILS.LIST><ALLINVENTORYENTRIES.LIST>`;
  const read = (block) => parseVouchers(fixture('sale-buyer-gstin.xml').replace('<ALLINVENTORYENTRIES.LIST>', block)).vouchers[0].ewb;
  const { from, to, ...ewb } = read(bill());
  assert.deepEqual([ewb.no, ewb.date, ewb.generatedAt, ewb.validUpto, ewb.distance], ['400000000001', '2026-10-30', '2026-10-30T15:52', '2026-10-31T23:59', 9]);
  assert.equal(ewb.vehicle, 'UP00AA0002', 'the truck it was moved to');
  assert.deepEqual(from, { address: '1 Test Road, Lucknow', place: 'Lucknow', state: 'Uttar Pradesh', pincode: '226022' });
  assert.equal(to.address, '2 Sample Lane');
  assert.equal(read(bill('Yes')), null);
});

test('Tally balances every voucher: line amounts + ledger amounts = 0', () => {
  for (const f of readdirSync(DIR).filter((n) => /^(sale|credit|daybook)/.test(n))) {
    for (const v of parseVouchers(fixture(f)).vouchers.filter((x) => x.lines.length)) {
      const sum = v.lines.reduce((s, l) => s + l.amount, 0) + v.ledgers.reduce((s, l) => s + l.amount, 0);
      assert.ok(Math.abs(sum) < 0.011, `${f} ${v.number}: ${sum}`);
    }
  }
});

test('the collection shape: vouchers under COLLECTION, the CMPINFO count is not a voucher', () => {
  const xml = '<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DESC><CMPINFO><VOUCHER>592</VOUCHER></CMPINFO></DESC><DATA><COLLECTION>'
    + '<VOUCHER VCHTYPE="Sales"><GUID>g-1</GUID><MASTERID TYPE="Number"> 7</MASTERID><ALTERID TYPE="Number"> 9</ALTERID><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>1</VOUCHERNUMBER><DATE TYPE="Date">20260402</DATE></VOUCHER>'
    + '</COLLECTION></DATA></BODY></ENVELOPE>';
  const r = parseVouchers(xml);
  assert.deepEqual(r.vouchers.map((v) => [v.guid, v.masterId, v.alterId, v.number, v.date]), [['g-1', 7, 9, '1', '2026-04-02']]);
});

test('the day book shape: vouchers under TALLYMESSAGE', () => {
  const r = parseVouchers(fixture('daybook-sale-and-receipt.xml'));
  assert.deepEqual(r.vouchers.map((v) => `${v.type} ${v.number} ${v.lines.length}`), ['Sales 14478 1', 'Receipt 14238 0']);
  assert.deepEqual(r.vouchers[0].phones, { valid: ['9000000131'], invalid: ['900000000'] });
});

test('replies: voucher not found, company counters, company not open, not XML', () => {
  assert.deepEqual(parseVouchers(fixture('reply-voucher-not-found.xml')), { status: 0, vouchers: [], notFound: [418346], error: null });
  assert.deepEqual(parseCompanies(fixture('reply-company.xml')).companies, [{
    name: 'HANUMANT MARBLE-2026-2027', guid: '16c90b87-5a7d-4c79-87b9-a5c4eac6547c', altVchId: 727069, altMstId: 814471, lastVoucherDate: '2026-12-08', booksFrom: '2026-04-01',
  }]);
  assert.deepEqual(parseCompanies(fixture('reply-company-not-open.xml')), { companies: [], error: null });
  assert.match(parseVouchers('<ENVELOPE><BODY>').error, /could not be read|ENVELOPE/);
  assert.match(parseVouchers('hello').error, /could not be read|ENVELOPE/);
});

test('the goods hash ignores everything but the goods', () => {
  const v = one('sale-two-godown-line');
  const h = goodsHash(v);
  assert.equal(goodsHash({ ...v, narration: 'changed', ledgers: [], alterId: v.alterId + 9 }), h);
  assert.equal(goodsHash({ ...v, lines: [...v.lines].reverse() }), h);
  const moreQty = { ...v, lines: v.lines.map((l) => ({ ...l, batches: l.batches.map((b, i) => (i ? b : { ...b, qty: b.qty + 1 })) })) };
  assert.notEqual(goodsHash(moreQty), h);
  const otherGodown = { ...v, lines: v.lines.map((l) => ({ ...l, batches: l.batches.map((b) => ({ ...b, godown: 'VRINDAVAN' })) })) };
  assert.notEqual(goodsHash(otherGodown), h);
});

// Windows PowerShell 5.1 reads a .ps1 without a BOM in the ANSI code page:
// "→" becomes "â†’", whose last byte is a curly quote that ends the string.
test('the Windows scripts are plain ASCII', () => {
  const dir = new URL('../tools/tally-sync/', import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ps1'))) {
    assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /[^\x00-\x7F]/, f);
  }
});
