// Tally → Customers (Phase 2C): which app customer each Tally party
// ledger is. Pure: the route gathers each ledger's facts, this proposes.
// Identity stays name + phone (customer identity rule): a phone already saved
// under another name is a different customer, so it is never matched on phone alone.

import { namesAgree } from './tally-match.mjs';
import { tidyName } from './tally-display.mjs';
import { splitPartyName } from './tally-names.mjs';
import { isValidGstin } from './gst-invoice.mjs';

const PHONE_CHUNK = /\+?\d[\d\s-]{7,}\d/g;
const TITLES = /\b(m\s*\/\s*s|messrs|mrs?|ms|dr|smt|shri|sri)\b\.?/gi;
const nameKey = (v) => String(v || '').toLowerCase().replace(TITLES, ' ').replace(/[^a-z]/g, '');
const HONORIFIC = /^(ji|jee|sir|sahab|sahib|bhai|madam)\.?$/i;
const lettersOf = (v) => String(v || '').toUpperCase().replace(/[^A-Z]+/g, ' ').trim();

/** Does the address already say this place? (LKO is Lucknow.) */
function placeIn(place, addressLines) {
  const said = ` ${lettersOf((addressLines || []).join(' '))} `.replace(/ LKO /g, ' LUCKNOW ');
  const words = lettersOf(place).replace(/\bLKO\b/g, 'LUCKNOW').split(' ').filter((w) => w.length >= 4);
  return words.some((w) => said.replace(/ /g, '').includes(w));
}

/**
 * The name a new customer gets, and the place written after it, from a Tally
 * party ("RAHUL VARMA           GREEN PARK"). Split only when it is clear
 * (user, 2026-12-25): one gap, of three spaces or more, with a real name before
 * it. In any doubt the whole Tally name is kept, so a name is never cut short
 * ("JAI  BAHADUR  RANA   HARI PUR"). One word before the gap could be a first
 * name and its surname, so there the address must name the place too.
 */
export function partyName(ledger, addressLines = []) {
  const s = String(ledger ?? '').trim();
  const whole = { name: s.replace(/\s+/g, ' '), locality: '' };
  const gaps = s.match(/\s{2,}/g) || [];
  if (gaps.length !== 1 || gaps[0].length < 3) return whole;
  const { name, locality } = splitPartyName(s);
  if (!locality || HONORIFIC.test(locality) || nameKey(name).length < 3) return whole;
  if (!/\s/.test(name) && !/^(lko|lucknow)$/i.test(locality) && !placeIn(locality, addressLines)) return whole;
  return { name, locality };
}

/** Exactly this party by name (titles, dots and spaces ignored), its place left out or not. */
export function exactName(appName, agg) {
  const a = nameKey(appName);
  return a.length >= 3 && [partyName(agg.ledger, agg.addressLines).name, agg.ledger].some((n) => nameKey(n) === a);
}

/**
 * The same person or firm by name, for matching on a phone: the whole name
 * agrees (titles, spaces and dots ignored), or one is the other plus more
 * ("Rohan Builders" / "ROHAN BUILDERS PVT LTD"). A shared surname is not enough:
 * one number may front several people (customer identity rule).
 */
export function sameName(appName, ledger) {
  const a = nameKey(appName);
  const t = nameKey(splitPartyName(ledger).name);
  if (a.length < 3 || t.length < 3) return false;
  return a === t || (Math.min(a.length, t.length) >= 5 && (t.startsWith(a) || a.startsWith(t)));
}

/**
 * Tally's address lines as one address: phone numbers taken out, lines that
 * were only numbers dropped, each line tidied ("B-98, SEC-C, MAHANAGAR" → "B-98, Sec-C, Mahanagar").
 */
export function addressOf(lines) {
  return (lines || [])
    .map((l) => tidyName(String(l).replace(PHONE_CHUNK, ' ')).replace(/^[\s,.-]+|[\s,.-]+$/g, '').replace(/(,\s*)+/g, ', '))
    .filter((l) => /[A-Za-z]/.test(l))
    .join(', ');
}

/**
 * agg: { ledger, lastDate, phones: [phone, …] most used first, gstin, addressLines, otherGodownsOnly,
 *        dispatchCustomers: [{ id, n }] most used first }
 * ctx: { byId: Map(id → customer), byPhone: Map(phone → [customer]), since: 'YYYY-MM-DD' }
 * → { state: 'match' | 'check' | 'pick' | 'create' | 'waiting', ids?, id?, why?, samePhone? }
 * (create: ids = customers already on its phone under other names, offered but not picked)
 */
export function proposeParty(agg, { byId, byPhone, since }) {
  const known = (agg.dispatchCustomers || []).map((d) => byId.get(Number(d.id))).filter(Boolean);
  if (known.length === 1) {
    return { state: namesAgree(known[0].name, agg.ledger) ? 'match' : 'check', id: Number(known[0].id), why: 'dispatch' };
  }
  if (known.length > 1) return { state: 'pick', ids: known.map((c) => Number(c.id)), id: Number(known[0].id), why: 'dispatch' };

  const onPhone = [];
  for (const p of agg.phones || []) for (const c of byPhone.get(p) || []) if (!onPhone.some((o) => o.id === c.id)) onPhone.push(c);
  const agreeing = onPhone.filter((c) => sameName(c.name, agg.ledger));
  if (agreeing.length === 1) return { state: 'match', id: Number(agreeing[0].id), why: 'phone' };
  if (agreeing.length > 1) return { state: 'pick', ids: agreeing.map((c) => Number(c.id)), id: Number(agreeing[0].id), why: 'phone' };

  if (!agg.phones?.length) return { state: 'waiting', why: 'no-phone' };
  if (!agg.lastDate || String(agg.lastDate).slice(0, 10) < since) return { state: 'waiting', why: 'old' };
  // Bought only where trucks don't load in the app: no app customer is needed.
  if (agg.otherGodownsOnly) return { state: 'waiting', why: 'other-godowns' };
  // Customers already on its phone under another name stay offered, for a person who knows better.
  return { state: 'create', samePhone: onPhone.map((c) => c.name), ids: onPhone.map((c) => Number(c.id)) };
}

/** What a new app customer made from this ledger would hold. */
export function newCustomerFields(agg) {
  const { name, locality } = partyName(agg.ledger, agg.addressLines);
  const place = locality && !placeIn(locality, agg.addressLines) ? tidyName(locality) : null;
  return {
    name: tidyName(name),
    phone: agg.phones?.[0] ?? null,
    gstin: gstinOf(agg),
    address: [addressOf(agg.addressLines), place].filter(Boolean).join(', ') || null,
  };
}

/** Fields an existing customer is missing that Tally has: filled on link, never overwritten. */
export function fillsFor(customer, agg) {
  const fill = {};
  if (!/\d/.test(customer.phone || '') && agg.phones?.[0]) fill.phone = agg.phones[0];
  const gstin = gstinOf(agg);
  if (!String(customer.gst_number || '').trim() && gstin) fill.gstin = gstin;
  const address = addressOf(agg.addressLines);
  if (!String(customer.billing_address || '').trim() && address) fill.address = address;
  return fill;
}

function gstinOf(agg) {
  const g = String(agg.gstin || '').trim().toUpperCase();
  return isValidGstin(g) ? g : null;
}

/**
 * One Tally party, several app entries with its name: proposals to merge them
 * into one customer. ledgers: [{ ledger, dispatchCustomers: [{ id, n }] most used first }];
 * byId: Map(id → customer); links: Map(ledger → linked customer id).
 * Keeps the linked customer, else the most dispatched; merges only entries
 * with the party's name (sameName), so a contractor's clients under other
 * names stay apart. An entry linked to another party, or in two parties'
 * groups, is never merged (one party is one customer): those groups are left
 * out and counted. → { groups: [{ ledger, keep, merge: [id] }], skipped }
 */
export function mergeGroups(ledgers, { byId, links }) {
  const linkedTo = new Map([...links].map(([ledger, id]) => [Number(id), ledger]));
  const raw = [];
  for (const l of ledgers) {
    const same = (l.dispatchCustomers || []).map((d) => byId.get(Number(d.id))).filter((c) => c && sameName(c.name, l.ledger));
    const linked = links.get(l.ledger) != null ? Number(links.get(l.ledger)) : null;
    const keep = linked ?? (same[0] && Number(same[0].id));
    if (keep == null || (linked != null && !byId.has(linked))) continue;
    const merge = same.map((c) => Number(c.id)).filter((id) => id !== keep);
    if (merge.length) raw.push({ ledger: l.ledger, keep, merge });
  }
  const seen = new Map();
  for (const g of raw) for (const id of [g.keep, ...g.merge]) seen.set(id, (seen.get(id) || 0) + 1);
  const clean = (g) => [g.keep, ...g.merge].every((id) => seen.get(id) === 1)
    && g.merge.every((id) => !linkedTo.has(id) || linkedTo.get(id) === g.ledger);
  const groups = raw.filter(clean);
  return { groups, skipped: raw.length - groups.length };
}
