// New Tally customers and products added by the app itself, when it is certain
// (rules: lib/tally-auto.mjs). Only names on bills at a godown where trucks load
// in the app, where every truck is still entered and approved by people: a new
// product starts at no stock. Off until an approver switches it on (Tally →
// Review). Runs inside the caller's tenant transaction.
import { sql, withTransaction } from './db.js';
import { logAudit } from './audit-logger.js';
import { isValidGstin } from './gst-invoice.mjs';
import { phoneKey } from './stock-customer-match.mjs';
import { NOT_SENT } from './tally-attention.mjs';
import { autoItem, autoParty } from './tally-auto.mjs';
import { fillsFor } from './tally-customers.mjs';
import { loadSettings, syncTallyDraftsSince } from './tally-drafts.js';
import { AUTO_LINK } from './tally-links.mjs';
import { fixesMap, lists, makeItem, PRODUCTS, tallyItemsNamed } from './tally-make-item.js';
import { customers, customersByPhone, fill, ledgerFacts, makeCustomer } from './tally-parties.js';
import { addPartyPhones } from './tally-party-phones.js';
import { groupKey, indexProducts, itemUnit } from './tally-products.mjs';

// One run's most, so a push or a button press stays inside the function's time; the rest go in the next run.
const MAX_ITEMS = 10;
const MAX_BILLS = 25; // each bill of an item added is worked out again for To load
const MAX_NEW_PARTIES = 15;

export async function autoIsOn() {
  const [t] = await sql("SELECT settings->'tally'->>'autoAdd' AS auto FROM tenants WHERE id = app_tenant()");
  return t?.auto === 'true';
}

const AT = `JOIN tally_links g ON g.kind = 'godown' AND g.tally_name = l.godown AND g.meta->>'role' = 'stock'
  JOIN stock_locations s ON s.id = g.target_id AND s.is_active`;

/** Unlinked items on sales and purchases since the start day, at loading godowns; follows: also where Tally moves the stock. */
const itemsWanted = (loadFrom) => sql(
  `WITH bills AS MATERIALIZED (
     SELECT id FROM tally_vouchers WHERE kind IN ('sale', 'purchase') AND state IN ('ok', 'accepted', 'history')
        AND NOT is_cancelled AND deleted_in_tally_at IS NULL AND lines_loaded AND voucher_date >= $1::date),
   lines AS MATERIALIZED (
     SELECT l.voucher_id, l.tally_item, l.godown FROM tally_voucher_lines l JOIN bills b ON b.id = l.voucher_id
      WHERE l.direction = '' AND NOT EXISTS (SELECT 1 FROM tally_links k WHERE k.kind = 'item' AND k.tally_name = l.tally_item))
   SELECT l.tally_item AS name, COUNT(DISTINCT l.voucher_id) FILTER (WHERE s.loads_in_app)::int AS bills,
          BOOL_OR(s.tally_start_date IS NOT NULL AND NOT s.loads_in_app) AS follows
     FROM lines l ${AT} GROUP BY 1 HAVING BOOL_OR(s.loads_in_app) ORDER BY 2 DESC, 1`,
  [loadFrom]
);

/** Unlinked parties on sales no truck has taken yet, at loading godowns. */
const partiesWanted = (loadFrom) => sql(
  `WITH bills AS MATERIALIZED (
     SELECT v.id, v.party_ledger FROM tally_vouchers v WHERE v.state IN ('ok', 'accepted', 'history') AND ${NOT_SENT} AND COALESCE(v.party_ledger, '') <> ''
        AND NOT EXISTS (SELECT 1 FROM tally_links k WHERE k.kind = 'party' AND k.tally_name = v.party_ledger))
   SELECT b.party_ledger AS name, COUNT(DISTINCT b.id)::int AS bills
     FROM bills b JOIN tally_voucher_lines l ON l.voucher_id = b.id AND l.direction = '' ${AT} AND s.loads_in_app
    GROUP BY 1 ORDER BY 2 DESC, 1`,
  [loadFrom]
);

async function planItems(wanted) {
  if (!wanted.length) return [];
  const [tally, rows, fixes] = await Promise.all([tallyItemsNamed(wanted.map((w) => w.name)), sql(PRODUCTS), fixesMap()]);
  const products = rows.map((p) => ({ ...p, id: Number(p.id) }));
  const ctx = { products, index: indexProducts(products, fixes), fixes, groups: new Set() };
  for (const t of tally.values()) if (t.type_id) ctx.groups.add(groupKey(t.stock_group, t.unit));
  const byId = new Map(products.map((p) => [p.id, p]));
  return wanted.map((w) => {
    const t = tally.get(w.name);
    const plan = !t ? { action: 'wait', why: 'no-item' } : w.follows ? { action: 'wait', why: 'follows' } : autoItem(t, ctx);
    // The next names are judged against this one too, so one run never makes two of a kind.
    if (plan.action === 'create') products.push({ id: 0, name: plan.name, size_label: plan.size, pieces_per_box: plan.pieces, grade: plan.grade, unit_of_measure: 'box' });
    return { tallyName: w.name, bills: w.bills, ...plan, tally: t, group: t ? groupKey(t.stock_group, t.unit) : null, target: byId.get(plan.id) };
  });
}

async function planParties(wanted) {
  if (!wanted.length) return [];
  const [facts, all, staffRows, undone] = await Promise.all([
    ledgerFacts(wanted.map((w) => w.name)), customers(), sql("SELECT phone FROM stock_app_users WHERE phone ~ '\\d'"),
    sql("SELECT changes->>'ledger' AS ledger FROM stock_audit_logs WHERE action = 'tally_unlink_party'"),
  ]);
  const unlinked = new Set(undone.map((u) => u.ledger)); // a person said no: never linked back
  const staff = new Set(staffRows.map((u) => phoneKey(u.phone)));
  const byId = new Map(all.map((c) => [c.id, c]));
  const byPhone = customersByPhone(all);
  const byGstin = new Map();
  const addFirm = (c, value) => {
    const g = String(value || '').trim().toUpperCase();
    if (isValidGstin(g)) byGstin.set(g, [...(byGstin.get(g) || []), c]);
  };
  for (const c of all) addFirm(c, c.gst_number);
  return wanted.filter((w) => facts.has(w.name)).map((w) => {
    const f = facts.get(w.name);
    f.phones = f.phones.filter((p) => !staff.has(phoneKey(p))); // never saved as the customer's, either
    let plan = unlinked.has(w.name) ? { action: 'wait', why: 'unlinked' } : autoParty(f, { byId, byPhone, byGstin, staff });
    if (plan.action === 'link' && !plan.id) plan = { action: 'wait', why: 'near-name' }; // one made in this run: the next run links it
    if (plan.action === 'create') {
      const made = { id: 0, name: plan.name };
      byPhone.set(plan.phone, [...(byPhone.get(plan.phone) || []), made]);
      addFirm(made, plan.gstin);
    }
    return { tallyName: w.name, bills: w.bills, ...plan, facts: f, target: byId.get(plan.id) };
  });
}

/**
 * What the rules say about every name waiting now, or only `names`
 * ({ items, parties }: a push asks about its own). Reads only.
 */
export async function planAuto(names = null) {
  const settings = await loadSettings();
  if (!settings) return { items: [], parties: [], loadFrom: null };
  const only = (list, rows) => { const set = new Set(list); return rows.filter((r) => set.has(r.name)); };
  const [items, parties] = await Promise.all([
    names && !names.items?.length ? [] : itemsWanted(settings.loadFrom),
    names && !names.parties?.length ? [] : partiesWanted(settings.loadFrom),
  ]);
  return {
    loadFrom: settings.loadFrom,
    items: await planItems(names ? only(names.items, items) : items),
    parties: await planParties(names ? only(names.parties, parties) : parties),
  };
}

/** The app's own links, in one go: [{ tallyName, id, action }]. One a person made meanwhile stays. → those saved. */
async function saveLinks(kind, rows) {
  if (!rows.length) return [];
  const saved = await sql(
    `INSERT INTO tally_links (kind, tally_name, target_id, meta)
     SELECT $1, x.name, x.target, jsonb_build_object('auto', x.how) FROM unnest($2::text[], $3::bigint[], $4::text[]) AS x(name, target, how)
     ON CONFLICT (tenant_id, kind, tally_name) DO NOTHING RETURNING tally_name`,
    [kind, rows.map((r) => r.tallyName), rows.map((r) => r.id), rows.map((r) => r.action)]
  );
  const names = new Set(saved.map((r) => r.tally_name));
  return rows.filter((r) => names.has(r.tallyName));
}

/** Each in its own savepoint: one the app cannot add is left for a person, and the others go on. */
async function each(rows, most, add) {
  const done = [];
  let tried = 0;
  for (const row of rows) {
    if (done.length >= most) break;
    tried += 1;
    try {
      done.push(await withTransaction(() => add(row)));
    } catch (error) {
      console.error('[tally-auto]', row.tallyName, error.message);
    }
  }
  return { done, left: rows.length - tried };
}

/**
 * Adds what is certain, when switched on. → { items, parties, left }, or null
 * when it is off or another run is at it (two at once could make one customer twice).
 */
export async function runAuto(names = null) {
  if (!await autoIsOn()) return null;
  const [{ got }] = await sql("SELECT pg_try_advisory_xact_lock(hashtext('tally_auto'), app_tenant()) AS got");
  if (!got) return null;
  const plan = await planAuto(names);
  const of = (rows, action) => rows.filter((r) => r.action === action);

  let bills = 0;
  const sure = plan.items.filter((r) => r.action !== 'wait');
  const now = sure.slice(0, MAX_ITEMS).filter((r, i) => { bills += r.bills; return i === 0 || bills <= MAX_BILLS; });
  const itemLinks = await saveLinks('item', of(now, 'link'));
  const newItems = of(now, 'create');
  const named = newItems.length ? await lists() : null;
  const madeItems = await each(newItems, MAX_ITEMS, async (r) => {
    const made = await makeItem(r.tally, r, named, new Map(), null, { auto: 'create' });
    if (made.error) throw new Error(made.error);
    return { ...made, how: 'create' };
  });
  const items = [...itemLinks.map((r) => ({ tallyName: r.tallyName, itemId: r.id, how: 'link' })), ...madeItems.done];

  const partyLinks = await saveLinks('party', of(plan.parties, 'link'));
  if (partyLinks.length) await fill(partyLinks.map((r) => r.id), partyLinks.map((r) => fillsFor(r.target, r.facts)));
  const madeParties = await each(of(plan.parties, 'create'), MAX_NEW_PARTIES, async (r) => {
    const c = await makeCustomer(r.facts, r.name, r.phone);
    // Linked by a person meanwhile: undo the customer just made.
    if (!(await saveLinks('party', [{ ...r, id: c.id }])).length) throw new Error('Linked by someone else meanwhile.');
    return { ledger: r.tallyName, customerId: c.id, name: c.name, how: 'create' };
  });
  const parties = [...partyLinks.map((r) => ({ ledger: r.tallyName, customerId: r.id, name: r.target.name, how: 'link' })), ...madeParties.done];

  if (parties.length) await addPartyPhones(parties.map((p) => p.ledger));
  if (items.length) await syncTallyDraftsSince(plan.loadFrom, { items: items.map((i) => i.tallyName) });
  if (items.length || parties.length) {
    await logAudit({ action: 'tally_auto_add', entityType: 'tally_links', entityId: null, userId: 'system', userEmail: 'system',
      changes: { items, parties }, details: `${items.length} Tally product${items.length === 1 ? '' : 's'} and ${parties.length} customer${parties.length === 1 ? '' : 's'} added by the app` });
  }
  return { items, parties, left: sure.length - now.length + madeParties.left };
}

/** runAuto after a push or on the hour: a failure is logged and undoes only itself, never the push. */
export async function autoAdd(names = null) {
  try {
    return await withTransaction(() => runAuto(names));
  } catch (error) {
    console.error('[tally-auto]', error.message);
    return null;
  }
}

/** What the app added in the last 14 days and no person has changed since, newest first. */
export async function autoAdded() {
  const rows = await sql(
    `SELECT l.kind, l.tally_name AS name, l.meta->>'auto' AS how, l.confirmed_at AS at, t.stock_group, t.unit,
            COALESCE(i.name, c.name) AS target, s.label AS size, i.grade, i.pieces_per_box AS pieces, c.phone
       FROM tally_links l
       LEFT JOIN stock_items i ON l.kind = 'item' AND i.id = l.target_id
       LEFT JOIN stock_sizes s ON s.id = i.size_id
       LEFT JOIN tally_items t ON l.kind = 'item' AND t.name = l.tally_name
       LEFT JOIN stock_customers c ON l.kind = 'party' AND c.id = l.target_id
      WHERE l.kind IN ('item', 'party') AND ${AUTO_LINK} AND l.confirmed_at > NOW() - INTERVAL '14 days'
      ORDER BY l.confirmed_at DESC, l.id DESC LIMIT 200`
  );
  return rows.map(({ stock_group, unit, ...r }) => ({ ...r, group: r.kind === 'item' ? groupKey(stock_group, itemUnit(unit, r.name)) : null }));
}
