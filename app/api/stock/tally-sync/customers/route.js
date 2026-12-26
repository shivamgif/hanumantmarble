import { NextResponse } from 'next/server';
import { normalizeText, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { logAudit } from '@/lib/audit-logger';
import { tallyAdminGuard } from '@/lib/tally-sync';
import { AUTO_LINK } from '@/lib/tally-links.mjs';
import { mobileKey } from '@/lib/stock-customer-match.mjs';
import { fillsFor, mergeGroups, newCustomerFields, proposeParty } from '@/lib/tally-customers.mjs';
import { addPartyPhones, partyPhonesToAdd, sharedNumbers } from '@/lib/tally-party-phones';
import { mergeCustomers } from '@/lib/customer-merge';
import { customers, customersByPhone, fill, ledgerFacts, makeCustomer, saveLink } from '@/lib/tally-parties';

// Tally → Customers (Phase 2C): which app customer each Tally party
// ledger is. Proposals are computed on every load from the stored vouchers and
// dispatch links; only what a person confirms is stored (tally_links kind 'party').
const json = (body, status = 200) => NextResponse.json(body, { status });
const STATES = ['check', 'pick', 'create', 'match', 'linked'];
const partyLinks = () => sql(
  `SELECT l.tally_name, l.target_id, l.confirmed_at, u.name AS confirmed_by, ${AUTO_LINK} AS auto FROM tally_links l
     LEFT JOIN stock_app_users u ON u.id = l.confirmed_by_user_id WHERE l.kind = 'party'`
);

/** The parties in one state; with a ledger, in the state that party is in. */
async function view(state, ledger = null) {
  const [facts, all, links] = await Promise.all([ledgerFacts(), customers(), partyLinks()]);
  const byId = new Map(all.map((c) => [c.id, c]));
  const byPhone = customersByPhone(all);
  const since = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const link = new Map(links.map((l) => [l.tally_name, l]));
  const counts = Object.fromEntries([...STATES, 'waiting'].map((s) => [s, 0]));
  const waiting = { 'no-phone': 0, old: 0, 'other-godowns': 0 };
  const rows = [];
  const judge = (f) => {
    const l = link.get(f.ledger);
    const proposal = l ? null : proposeParty(f, { byId, byPhone, since });
    return { l, proposal, s: l ? 'linked' : proposal.state };
  };
  if (facts.has(ledger)) state = judge(facts.get(ledger)).s;
  for (const f of facts.values()) {
    const { l, proposal, s } = judge(f);
    counts[s] += 1;
    if (s === 'waiting') waiting[proposal.why] += 1;
    // Most waiting parties need no customer: only the one asked for is shown, for a person to decide.
    if (s !== state || (s === 'waiting' && f.ledger !== ledger)) continue;
    const targetId = l ? Number(l.target_id) : proposal.id ?? null;
    rows.push({
      ledger: f.ledger, invoices: f.invoices, lastDate: f.lastDate, phones: f.phones,
      link: l ? { targetId, by: l.confirmed_by, at: l.confirmed_at, auto: l.auto } : null,
      proposal,
      fills: targetId && byId.get(targetId) ? fillsFor(byId.get(targetId), f) : {},
      create: newCustomerFields(f),
    });
  }
  rows.sort((a, b) => b.invoices - a.invoices || a.ledger.localeCompare(b.ledger));
  return {
    state, counts, waiting, rows,
    customers: all.map((c) => ({ id: c.id, name: c.name, phone: c.phone || '' })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** One Tally party, several app entries with its name: what merging would do. */
async function duplicates() {
  const [facts, all, links] = await Promise.all([ledgerFacts(), customers(), partyLinks()]);
  const byId = new Map(all.map((c) => [c.id, c]));
  const { groups, skipped } = mergeGroups([...facts.values()], { byId, links: new Map(links.map((l) => [l.tally_name, Number(l.target_id)])) });
  const show = (id) => ({ id, name: byId.get(id).name, phone: byId.get(id).phone || '' });
  const dispatches = (ledger, id) => facts.get(ledger).dispatchCustomers.find((d) => Number(d.id) === id)?.n || 0;
  return {
    groups: groups.map((g) => ({
      ledger: g.ledger,
      keep: { ...show(g.keep), dispatches: dispatches(g.ledger, g.keep) },
      merge: g.merge.map((id) => ({ ...show(id), dispatches: dispatches(g.ledger, id) })),
    })).sort((a, b) => b.merge.length - a.merge.length || a.ledger.localeCompare(b.ledger)),
    skipped,
  };
}

export const GET = stockRoute(async function GET(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const params = new URL(request.url).searchParams;
  if (params.get('view') === 'numbers') {
    const [toAdd, shared] = await Promise.all([partyPhonesToAdd(), sharedNumbers()]);
    return json({ toAdd, shared });
  }
  if (params.get('view') === 'duplicates') return json(await duplicates());
  const state = params.get('state') || 'match';
  if (!STATES.includes(state)) return json({ error: `Unknown state "${state}".` }, 400);
  return json(await view(state, params.get('ledger')));
});

/** Confirms which app customer each ledger is: { rows: [{ ledger, customerId }] }. Fills only empty fields. */
async function linkParties(body, user, request) {
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length || rows.length > 500) return json({ error: 'Send the customers to link (at most 500 at a time).' }, 400);
  const ledgers = rows.map((r) => String(r.ledger ?? ''));
  if (new Set(ledgers).size !== ledgers.length) return json({ error: 'A Tally customer is in the list twice.' }, 400);
  const [facts, found] = await Promise.all([ledgerFacts(ledgers), customers(rows.map((r) => Number(r.customerId) || 0))]);
  const byId = new Map(found.map((c) => [c.id, c]));
  const done = [];
  for (const r of rows) {
    const f = facts.get(String(r.ledger ?? ''));
    const c = byId.get(Number(r.customerId));
    if (!f) return json({ error: `"${normalizeText(r.ledger)}" is not a party on a Tally sale.` }, 400);
    if (!c) return json({ error: `Pick the app customer for "${normalizeText(f.ledger)}".` }, 400);
    done.push({ ledger: f.ledger, customerId: c.id, filled: fillsFor(c, f) });
  }
  await sql(
    `INSERT INTO tally_links (kind, tally_name, target_id, confirmed_by_user_id)
     SELECT 'party', x.name, x.target, $3 FROM unnest($1::text[], $2::bigint[]) AS x(name, target)
     ON CONFLICT (tenant_id, kind, tally_name) DO UPDATE SET target_id = EXCLUDED.target_id,
       confirmed_by_user_id = EXCLUDED.confirmed_by_user_id, confirmed_at = NOW()`,
    [done.map((d) => d.ledger), done.map((d) => d.customerId), user.id]
  );
  const fills = done.filter((d) => Object.keys(d.filled).length);
  if (fills.length) await fill(fills.map((d) => d.customerId), fills.map((d) => d.filled));
  await addPartyPhones(done.map((d) => d.ledger));
  await logAudit({ action: 'tally_link_parties', entityType: 'tally_links', entityId: null, userId: user.id, userEmail: user.email,
    changes: { rows: done }, details: `${done.length} Tally customer${done.length === 1 ? '' : 's'} linked`, request });
  return json({ ok: true, linked: done.length, filled: done.filter((d) => Object.keys(d.filled).length).length });
}

/**
 * Makes app customers from ledgers and links them: { rows: [{ ledger, name, phone }] }.
 * The phone must be one of the ledger's invoice phones; when its invoices have
 * none, the mobile number the person typed. A customer the app
 * already has under that name and phone is used as it is (findOrCreateCustomer).
 */
async function makeParties(body, user, request) {
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length || rows.length > 50) return json({ error: 'Send the customers to make (at most 50 at a time).' }, 400);
  const facts = await ledgerFacts(rows.map((r) => String(r.ledger ?? '')));
  const linked = new Set((await partyLinks()).map((l) => l.tally_name));
  const done = [];
  for (const r of rows) {
    const f = facts.get(String(r.ledger ?? ''));
    if (!f) return json({ error: `"${normalizeText(r.ledger)}" is not a party on a Tally sale.` }, 400);
    const label = normalizeText(f.ledger);
    if (linked.has(f.ledger)) return json({ error: `"${label}" is already linked to an app customer.` }, 409);
    const name = normalizeText(r.name).slice(0, 120);
    const phone = mobileKey(r.phone);
    if (name.length < 2) return json({ error: `Name the customer for "${label}".` }, 400);
    if (!phone) return json({ error: `Type a 10-digit mobile number for "${label}".` }, 400);
    if (f.phones.length && !f.phones.includes(phone)) return json({ error: `Pick one of the phones on "${label}"'s Tally invoices.` }, 400);
    const c = await makeCustomer(f, name, phone);
    await saveLink(f.ledger, c.id, user.id);
    linked.add(f.ledger);
    done.push({ ledger: f.ledger, customerId: c.id, name: c.name, phone });
  }
  await addPartyPhones(done.map((d) => d.ledger));
  await logAudit({ action: 'tally_make_parties', entityType: 'stock_customers', entityId: done[0].customerId, userId: user.id, userEmail: user.email,
    changes: { rows: done }, details: `${done.length} customer${done.length === 1 ? '' : 's'} made or found from Tally`, request });
  return json({ ok: true, linked: done.length });
}

async function unlinkParty(body, user, request) {
  const [gone] = await sql(`DELETE FROM tally_links WHERE kind = 'party' AND tally_name = $1 RETURNING tally_name, target_id`, [String(body.ledger ?? '')]);
  if (!gone) return json({ error: 'That Tally customer was not linked.' }, 404);
  await logAudit({ action: 'tally_unlink_party', entityType: 'tally_links', entityId: null, userId: user.id, userEmail: user.email,
    changes: { ledger: gone.tally_name, customerId: Number(gone.target_id) }, details: normalizeText(gone.tally_name), request });
  return json({ ok: true });
}

/** Adds every linked party's invoice numbers to its customer (shared and staff numbers left out). */
async function addPhones(body, user, request) {
  const added = await addPartyPhones();
  await logAudit({ action: 'tally_party_phones', entityType: 'stock_customers', entityId: null, userId: user.id, userEmail: user.email,
    changes: added, details: `${added.numbers} Tally number${added.numbers === 1 ? '' : 's'} added to ${added.customers} customer${added.customers === 1 ? '' : 's'}`, request });
  return json({ ok: true, ...added });
}

/**
 * Merges each party's same-name entries into one customer, linked to the party:
 * { ledgers: [ledger] }, at most 20. The groups are worked out again here, so
 * only what the list proposed can be merged. The undo data goes to the audit log.
 */
async function mergeParties(body, user, request) {
  const ledgers = Array.isArray(body.ledgers) ? [...new Set(body.ledgers.map(String))] : [];
  if (!ledgers.length || ledgers.length > 20) return json({ error: 'Send the parties to merge (at most 20 at a time).' }, 400);
  // Worked out over every party, so an entry shared with another party's group is still caught.
  const groups = (await duplicates()).groups.filter((g) => ledgers.includes(g.ledger));
  const missing = ledgers.filter((l) => !groups.some((g) => g.ledger === l));
  if (missing.length) return json({ error: `Nothing to merge for "${normalizeText(missing[0])}" any more: reload the list.` }, 409);
  const plan = groups.map((g) => ({ ledger: g.ledger, keep: g.keep.id, merge: g.merge.map((m) => m.id) }));
  try {
    const undo = await mergeCustomers(plan);
    for (const g of plan) await saveLink(g.ledger, g.keep, user.id);
    await addPartyPhones(ledgers);
    await logAudit({ action: 'tally_merge_parties', entityType: 'stock_customers', entityId: plan[0].keep, userId: user.id, userEmail: user.email,
      changes: { plan, undo }, details: `${plan.reduce((n, g) => n + g.merge.length, 0)} duplicate customer entr${plan.reduce((n, g) => n + g.merge.length, 0) === 1 ? "y" : "ies"} merged into ${plan.length}`, request });
  } catch (error) {
    if (error.statusCode) return json({ error: error.message }, error.statusCode);
    throw error;
  }
  return json({ ok: true, merged: plan.reduce((n, g) => n + g.merge.length, 0), customers: plan.length });
}

const ACTIONS = { link_parties: linkParties, make_parties: makeParties, unlink_party: unlinkParty, add_party_phones: addPhones, merge_parties: mergeParties };

export const PATCH = stockRoute(async function PATCH(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const body = await request.json().catch(() => ({}));
  const run = ACTIONS[body.action];
  if (!run) return json({ error: `Unknown action "${body.action}".` }, 400);
  return run(body, gate.appUser, request);
});
