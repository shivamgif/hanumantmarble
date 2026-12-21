import { NextResponse } from 'next/server';
import { findOrCreateCustomer, normalizeText, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { logAudit } from '@/lib/audit-logger';
import { tallyAdminGuard } from '@/lib/tally-sync';
import { phoneKey } from '@/lib/stock-customer-match.mjs';
import { fillsFor, mergeGroups, newCustomerFields, proposeParty } from '@/lib/tally-customers.mjs';
import { addPartyPhones, partyPhonesToAdd, sharedNumbers } from '@/lib/tally-party-phones';
import { mergeCustomers } from '@/lib/customer-merge';

// Tally → Customers (Phase 2C): which app customer each Tally party
// ledger is. Proposals are computed on every load from the stored vouchers and
// dispatch links; only what a person confirms is stored (tally_links kind 'party').
const json = (body, status = 200) => NextResponse.json(body, { status });
const STATES = ['check', 'pick', 'create', 'match', 'linked'];
const live = (v = '') => `${v}kind = 'sale' AND ${v}deleted_in_tally_at IS NULL AND COALESCE(${v}party_ledger, '') <> ''`;
const ARRAY = (e) => `CASE WHEN jsonb_typeof(${e}) = 'array' THEN ${e} ELSE '[]'::jsonb END`;

/** Every Tally ledger's facts (or only these ledgers'), as proposeParty reads them. */
async function ledgerFacts(only = null) {
  const pick = (v = '') => (only ? `AND ${v}party_ledger = ANY($1::text[])` : '');
  const args = only ? [only] : [];
  const [ledgers, phones, addresses, dispatches] = await Promise.all([
    // other_only: its loaded invoices this year hold goods only at godowns that don't load in the app
    // (NULL when no godown loads in the app yet, or none of its lines are in yet).
    sql(`SELECT party_ledger AS ledger, COUNT(*)::int AS invoices, MAX(voucher_date)::text AS last_date,
                (ARRAY_AGG(party_gstin ORDER BY voucher_date DESC) FILTER (WHERE COALESCE(party_gstin, '') <> ''))[1] AS gstin,
                CASE WHEN EXISTS (SELECT 1 FROM stock_locations WHERE loads_in_app) AND BOOL_OR(lines_loaded AND voucher_date >= CURRENT_DATE - 365)
                     THEN NOT BOOL_OR(voucher_date >= CURRENT_DATE - 365 AND EXISTS (
                       SELECT 1 FROM tally_voucher_lines l JOIN tally_links gk ON gk.kind = 'godown' AND gk.tally_name = l.godown
                         JOIN stock_locations gl ON gl.id = gk.target_id AND gl.loads_in_app
                        WHERE l.voucher_id = tally_vouchers.id)) END AS other_only
           FROM tally_vouchers WHERE ${live()} ${pick()} GROUP BY 1`, args),
    sql(`SELECT party_ledger AS ledger, p.phone FROM tally_vouchers v,
                jsonb_array_elements_text(${ARRAY("v.data->'phones'->'valid'")}) AS p(phone)
          WHERE ${live('v.')} ${pick('v.')} GROUP BY 1, 2 ORDER BY 1, COUNT(*) DESC, MAX(v.voucher_date) DESC`, args),
    sql(`SELECT DISTINCT ON (party_ledger) party_ledger AS ledger, data->'addressLines' AS lines FROM tally_vouchers
          WHERE ${live()} ${pick()} AND jsonb_array_length(${ARRAY("data->'addressLines'")}) > 0
          ORDER BY party_ledger, voucher_date DESC, id DESC`, args),
    sql(`SELECT v.party_ledger AS ledger, o.customer_id AS id, COUNT(*)::int AS n
           FROM stock_outbound_shipments o JOIN tally_vouchers v ON v.id = o.tally_voucher_id
          WHERE o.customer_id IS NOT NULL AND o.approval_status <> 'draft' AND ${live('v.')} ${pick('v.')}
          GROUP BY 1, 2 ORDER BY 1, 3 DESC, 2`, args),
  ]);
  const facts = new Map(ledgers.map((l) => [l.ledger, {
    ledger: l.ledger, invoices: l.invoices, lastDate: l.last_date, gstin: l.gstin, otherGodownsOnly: l.other_only === true, phones: [], addressLines: [], dispatchCustomers: [],
  }]));
  for (const p of phones) facts.get(p.ledger)?.phones.push(p.phone);
  for (const a of addresses) if (facts.has(a.ledger)) facts.get(a.ledger).addressLines = a.lines;
  for (const d of dispatches) facts.get(d.ledger)?.dispatchCustomers.push({ id: Number(d.id), n: d.n });
  return facts;
}

async function customers(ids = null) {
  const rows = await sql(
    `SELECT id, name, phone, phones, gst_number, billing_address FROM stock_customers WHERE is_active ${ids ? 'AND id = ANY($1::bigint[])' : ''}`,
    ids ? [ids] : []
  );
  return rows.map((c) => ({ ...c, id: Number(c.id) }));
}

const partyLinks = () => sql(
  `SELECT l.tally_name, l.target_id, l.confirmed_at, u.name AS confirmed_by FROM tally_links l
     LEFT JOIN stock_app_users u ON u.id = l.confirmed_by_user_id WHERE l.kind = 'party'`
);

/** The parties in one state; with a ledger, in the state that party is in. */
async function view(state, ledger = null) {
  const [facts, all, links] = await Promise.all([ledgerFacts(), customers(), partyLinks()]);
  const byId = new Map(all.map((c) => [c.id, c]));
  const byPhone = new Map();
  for (const c of all) {
    for (const k of new Set([phoneKey(c.phone), ...(c.phones || [])])) {
      if (/^[6-9]\d{9}$/.test(k)) byPhone.set(k, [...(byPhone.get(k) || []), c]);
    }
  }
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
    if (s !== state) continue;
    const targetId = l ? Number(l.target_id) : proposal.id ?? null;
    rows.push({
      ledger: f.ledger, invoices: f.invoices, lastDate: f.lastDate, phones: f.phones,
      link: l ? { targetId, by: l.confirmed_by, at: l.confirmed_at } : null,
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

// Fills what customers lack from Tally (ids[i] gets fields[i]); the SQL checks again that each field is still empty.
// A customer listed twice gets the first non-empty value for each field.
async function fill(ids, fields) {
  await sql(
    `UPDATE stock_customers c SET
       phone = CASE WHEN COALESCE(c.phone, '') ~ '\\d' THEN c.phone ELSE COALESCE(x.phone, c.phone) END,
       gst_number = CASE WHEN COALESCE(trim(c.gst_number), '') <> '' THEN c.gst_number ELSE COALESCE(x.gstin, c.gst_number) END,
       billing_address = CASE WHEN COALESCE(trim(c.billing_address), '') <> '' THEN c.billing_address ELSE COALESCE(x.address, c.billing_address) END,
       updated_at = NOW()
     FROM (SELECT id, (ARRAY_AGG(phone) FILTER (WHERE phone IS NOT NULL))[1] AS phone, (ARRAY_AGG(gstin) FILTER (WHERE gstin IS NOT NULL))[1] AS gstin,
                  (ARRAY_AGG(address) FILTER (WHERE address IS NOT NULL))[1] AS address
             FROM unnest($1::bigint[], $2::text[], $3::text[], $4::text[]) AS u(id, phone, gstin, address) GROUP BY id) x
     WHERE c.id = x.id`,
    [ids, fields.map((f) => f.phone ?? null), fields.map((f) => f.gstin ?? null), fields.map((f) => f.address ?? null)]
  );
}

const saveLink = (ledger, customerId, userId) => sql(
  `INSERT INTO tally_links (kind, tally_name, target_id, confirmed_by_user_id) VALUES ('party', $1, $2, $3)
   ON CONFLICT (tenant_id, kind, tally_name) DO UPDATE SET target_id = EXCLUDED.target_id,
     confirmed_by_user_id = EXCLUDED.confirmed_by_user_id, confirmed_at = NOW()`,
  [ledger, customerId, userId]
);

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
 * The phone must be one of the ledger's invoice phones. A customer the app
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
    const phone = phoneKey(r.phone);
    if (name.length < 2) return json({ error: `Name the customer for "${label}".` }, 400);
    if (!f.phones.includes(phone)) return json({ error: `Pick one of the phones on "${label}"'s Tally invoices.` }, 400);
    const c = await findOrCreateCustomer(name, phone, { db: sql });
    const id = Number(c.customer_id);
    // GSTIN and address (else the ledger's area); fill() leaves a reused customer's own values alone.
    const { gstin, address } = newCustomerFields(f);
    await fill([id], [{ gstin, address }]);
    await saveLink(f.ledger, id, user.id);
    linked.add(f.ledger);
    done.push({ ledger: f.ledger, customerId: id, name: c.customer_name, phone });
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
