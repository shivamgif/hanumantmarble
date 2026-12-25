import test from 'node:test';
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { parseAnalyticsRange } from './analytics-range.mjs';
import { ENQUIRY_EVENTS, shapeWebsite, signedAssertion, sourceName, trackedRange, websiteReports } from './website-analytics.mjs';

const range = (query, today) => parseAnalyticsRange(new URLSearchParams(query), new Date(`${today}T06:00:00Z`));
const row = (d, m) => ({ dimensionValues: d.map((value) => ({ value })), metricValues: m.map((value) => ({ value: String(value) })) });

test('only days the tag was live for are asked for, and compared', () => {
  assert.equal(trackedRange(range('from=2026-11-01&to=2026-11-30', '2026-12-31')), null);
  const early = trackedRange(range('range=6m', '2026-12-31'));
  assert.deepEqual([early.from, early.to, early.bucket, early.compare], ['2026-12-24', '2026-12-31', 'day', null]);
  const later = trackedRange(range('from=2027-02-01&to=2027-02-10', '2027-03-01'));
  assert.deepEqual(later.compare, { from: '2027-01-22', to: '2027-01-31' });
  assert.equal(trackedRange(range('range=6m', '2027-06-15')).bucket, 'month');
});

test('no batch is over Google\'s five', () => {
  const reports = websiteReports(trackedRange(range('range=30d', '2027-03-01')));
  assert.equal(reports.length, 6);
  assert.equal(reports[0].dateRanges.length, 2);
  assert.equal(reports[2].dateRanges.length, 1);
});

test('rows become figures, with gaps filled', () => {
  const tracked = trackedRange(range('from=2027-02-01&to=2027-02-03', '2027-03-01'));
  const out = shapeWebsite([
    { rows: [row(['before'], [4, 10, 5]), row(['now'], [8, 30, 9])] },
    { rows: [row(['whatsapp_order', 'now'], [2]), row(['call_click', 'before'], [1])] },
    { rows: [row(['20270203'], [5, 12]), row(['20270201'], [3, 18])] },
    { rows: [row(['Organic Search', 'google'], [6]), row(['Organic Social', 'l.instagram.com'], [2]), row(['Organic Social', 'ig'], [1])] },
    { rows: [row(['Lucknow'], [6]), row(['(not set)'], [2])] },
    { rows: [row(['/'], [20]), row(['/quote'], [4]), row(['/quote/'], [3])] },
  ], tracked);
  assert.deepEqual(out.visitors, { value: 8, before: 4 });
  assert.deepEqual(out.enquiries.map((e) => e.event), ENQUIRY_EVENTS);
  assert.deepEqual(out.enquiries[0], { event: 'whatsapp_order', value: 2, before: 0 });
  assert.deepEqual(out.trend.map((d) => d.visitors), [3, 0, 5]);
  assert.deepEqual(out.sources, [{ name: 'google', value: 6 }, { name: 'Instagram', value: 3 }]);
  assert.deepEqual(out.cities[1], { name: 'unknown', value: 2 });
  assert.deepEqual(out.pages, [{ name: '/', value: 20 }, { name: '/quote', value: 7 }]);
});

test('an empty answer is zeros, not a crash; one period has no comparison', () => {
  const tracked = trackedRange(range('range=6m', '2026-12-25'));
  const out = shapeWebsite([{}, {}, {}, {}, {}, {}], tracked);
  assert.deepEqual(out.visitors, { value: 0, before: null });
  assert.equal(out.trend.length, 2);
  // With one period Google names none, so the last dimension is the event itself.
  assert.equal(shapeWebsite([{}, { rows: [row(['call_click'], [3])] }, {}, {}, {}, {}], tracked).enquiries[3].value, 3);
});

test('months line up with their buckets', () => {
  const tracked = trackedRange(range('from=2027-01-01&to=2027-04-10', '2027-04-10'));
  const out = shapeWebsite([{}, {}, { rows: [row(['202702'], [7, 9])] }, {}, {}, {}], tracked);
  assert.deepEqual(out.trend.map((d) => [d.bucket, d.visitors]), [['2027-01-01', 0], ['2027-02-01', 7], ['2027-03-01', 0], ['2027-04-01', 0]]);
});

test('source names', () => {
  assert.equal(sourceName('Direct', '(direct)'), 'direct');
  assert.equal(sourceName('Paid Search', 'google'), 'googleAds');
  assert.equal(sourceName('Organic Social', 'm.facebook.com'), 'Facebook');
  assert.equal(sourceName('Referral', 'www.shop.example'), 'shop.example');
});

test('the token request is signed, however the key was pasted', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  for (const pasted of [pem, JSON.stringify(pem), pem.replace(/\n/g, '\\n')]) {
    const [head, claims, signature] = signedAssertion('robot@shop.example', pasted, 1000).split('.');
    assert.ok(createVerify('RSA-SHA256').update(`${head}.${claims}`).verify(publicKey, signature, 'base64url'));
    assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).exp, 4600);
  }
});
