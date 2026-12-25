// The storefront's Google Analytics figures for the staff app's Website tab.
// Read from Google each time (briefly cached), never copied into the database.
// Server only: signs in as a service account that can view the property and nothing else.
import { createSign } from 'node:crypto';
import { addDays, bucketStart, DAY_BUCKET_MAX_DAYS, daysBetween } from './analytics-range.mjs';

const PROPERTY = 'properties/571548054';
const API = `https://analyticsdata.googleapis.com/v1beta/${PROPERTY}`;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const TIMEOUT_MS = 8000;
/** The day the tag went live (PR #94). Before it there is nothing to show or compare with. */
export const TRACKING_FROM = '2026-12-24';
/** What lib/analytics.mjs counts as getting in touch, most valuable first. */
export const ENQUIRY_EVENTS = ['whatsapp_order', 'generate_lead', 'whatsapp_click', 'call_click', 'email_click'];

export class WebsiteNotConnected extends Error {}

/** The part of the range the tag was live for, and how to bucket it; null when there is none. */
export function trackedRange(range) {
  if (range.to < TRACKING_FROM) return null;
  const from = range.from < TRACKING_FROM ? TRACKING_FROM : range.from;
  return {
    from,
    to: range.to,
    bucket: daysBetween(from, range.to) <= DAY_BUCKET_MAX_DAYS ? 'day' : 'month',
    // A previous period the tag only partly saw would make any change look like growth.
    compare: range.prevFrom >= TRACKING_FROM ? { from: range.prevFrom, to: range.prevTo } : null,
  };
}

const names = (...list) => list.map((name) => ({ name }));

/** The reports, in the order shapeWebsite reads them. Google takes at most five in a batch. */
export function websiteReports(tracked) {
  const now = [{ startDate: tracked.from, endDate: tracked.to, name: 'now' }];
  const both = tracked.compare ? [...now, { startDate: tracked.compare.from, endDate: tracked.compare.to, name: 'before' }] : now;
  const ranked = (dimensions, metric, limit) => ({
    dateRanges: now, dimensions: names(...dimensions), metrics: names(metric), limit: String(limit),
    orderBys: [{ metric: { metricName: metric }, desc: true }],
  });
  return [
    { dateRanges: both, metrics: names('activeUsers', 'screenPageViews', 'sessions') },
    {
      dateRanges: both, dimensions: names('eventName'), metrics: names('eventCount'),
      dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: ENQUIRY_EVENTS } } },
    },
    { dateRanges: now, dimensions: names(tracked.bucket === 'day' ? 'date' : 'yearMonth'), metrics: names('activeUsers', 'screenPageViews'), limit: '800' },
    ranked(['sessionDefaultChannelGroup', 'sessionSource'], 'sessions', 50),
    ranked(['city'], 'activeUsers', 10),
    ranked(['pagePath'], 'screenPageViews', 25),
  ];
}

/** 'direct', 'google', 'googleAds' and 'unknown' are translated on screen; the rest are proper names. */
export function sourceName(channel, source) {
  const s = String(source || '').toLowerCase().replace(/^(www|m|l|lm)\./, '');
  if (s === '(direct)') return 'direct';
  if (!s || s === '(not set)') return 'unknown';
  if (s === 'google') return /^paid/i.test(channel) ? 'googleAds' : 'google';
  if (s === 'ig' || s.includes('instagram')) return 'Instagram';
  if (s === 'fb' || s.includes('facebook')) return 'Facebook';
  if (s === 'wa.me' || s.includes('whatsapp')) return 'WhatsApp';
  return s;
}

function buckets({ from, to, bucket }) {
  const list = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const start = bucketStart(day, bucket);
    if (list.at(-1) !== start) list.push(start);
  }
  return list;
}

const metric = (row, i = 0) => Number(row?.metricValues?.[i]?.value || 0);
const dims = (row) => (row.dimensionValues || []).map((d) => d.value);
/** Sums rows that end up under one name, biggest first. */
function totalled(rows, nameOf, limit) {
  const sums = new Map();
  for (const row of rows) {
    const name = nameOf(...dims(row));
    sums.set(name, (sums.get(name) || 0) + metric(row));
  }
  return [...sums].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, limit);
}

/** Google's rows → what the tab draws. Google leaves out zero rows, so days and events are filled in here. */
export function shapeWebsite(reports, tracked) {
  const [summary, events, trend, sources, cities, pages] = reports.map((r) => r?.rows || []);
  // Asked for two periods, Google adds the period's name as the last dimension.
  const period = (row) => (tracked.compare ? dims(row).at(-1) : 'now');
  const inPeriod = (rows, name) => rows.filter((row) => period(row) === name);
  const total = (i) => ({
    value: metric(inPeriod(summary, 'now')[0], i),
    before: tracked.compare ? metric(inPeriod(summary, 'before')[0], i) : null,
  });
  const count = (event, name) => metric(inPeriod(events, name).find((row) => dims(row)[0] === event));
  const byBucket = new Map(trend.map((row) => {
    const d = dims(row)[0]; // 20261224, or 202612 for a month
    return [`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8) || '01'}`, row];
  }));
  return {
    visitors: total(0),
    views: total(1),
    visits: total(2),
    enquiries: ENQUIRY_EVENTS.map((event) => ({ event, value: count(event, 'now'), before: tracked.compare ? count(event, 'before') : null })),
    trend: buckets(tracked).map((bucket) => ({ bucket, visitors: metric(byBucket.get(bucket)), views: metric(byBucket.get(bucket), 1) })),
    sources: totalled(sources, sourceName, 8),
    cities: totalled(cities, (city) => (!city || city === '(not set)' ? 'unknown' : city), 10),
    pages: totalled(pages, (path) => path.replace(/(.)\/+$/, '$1'), 10),
  };
}

const b64 = (value) => Buffer.from(value).toString('base64url');

/** A signed request for a read-only token. Netlify may hold the key with its \n typed out, or in quotes. */
export function signedAssertion(email, rawKey, now = Math.floor(Date.now() / 1000)) {
  const key = rawKey.trim().replace(/^"|"$/g, '').replace(/\\n/g, '\n');
  const claims = { iss: email, scope: 'https://www.googleapis.com/auth/analytics.readonly', aud: TOKEN_URL, iat: now, exp: now + 3600 };
  const body = `${b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64(JSON.stringify(claims))}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(key, 'base64url')}`;
}

const cache = new Map();
/** Shares one answer between callers for `ms`. A failure is not kept. */
function cached(key, ms, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value;
  const value = load();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  return value;
}

async function post(url, init) {
  const response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
  const json = await response.json().catch(() => ({}));
  if (response.ok) return json;
  // Google's own reason goes to the log; the screen gets a plain sentence.
  console.error('Google Analytics:', response.status, json.error?.message || json.error_description || json.error);
  if ([400, 401, 403].includes(response.status)) throw new WebsiteNotConnected(`Google refused (${response.status})`);
  throw new Error(`Google Analytics answered ${response.status}`);
}

const token = () => cached('token', 50 * 60_000, async () => {
  const email = process.env.GOOGLE_SA_EMAIL;
  const key = process.env.GOOGLE_SA_PRIVATE_KEY;
  if (!email || !key) throw new WebsiteNotConnected('GOOGLE_SA_EMAIL or GOOGLE_SA_PRIVATE_KEY is not set');
  let assertion;
  try {
    assertion = signedAssertion(email.trim(), key);
  } catch {
    throw new WebsiteNotConnected('GOOGLE_SA_PRIVATE_KEY is not a complete private key');
  }
  const json = await post(TOKEN_URL, { body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  return json.access_token;
});

async function ask(method, body) {
  return post(`${API}:${method}`, {
    headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Everything the Website tab shows for a range from parseAnalyticsRange. */
export async function loadWebsite(range) {
  const tracked = trackedRange(range);
  const [live, figures] = await Promise.all([
    cached('live', 60_000, () => ask('runRealtimeReport', { metrics: names('activeUsers') })),
    tracked && cached(`${range.from}:${range.to}`, 5 * 60_000, async () => {
      const requests = websiteReports(tracked);
      const answers = await Promise.all([requests.slice(0, 5), requests.slice(5)].map((part) => ask('batchRunReports', { requests: part })));
      return shapeWebsite(answers.flatMap((a) => a.reports || []), tracked);
    }),
  ]);
  return { trackingFrom: TRACKING_FROM, range: tracked, activeNow: metric(live.rows?.[0]), ...figures };
}
