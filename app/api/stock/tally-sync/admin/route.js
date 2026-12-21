import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { logAudit } from '@/lib/audit-logger';
import { hashSourceToken, recheckHeld, tallyAdminGuard } from '@/lib/tally-sync';
import { syncTallyDraft } from '@/lib/tally-drafts';
import { tallyStuck } from '@/lib/tally-attention';
import { matchDispatches, namesAgree } from '@/lib/tally-match.mjs';
import { groupKey, itemUnit } from '@/lib/tally-products.mjs';
import { proposeGodown, proposeSalesman, proposeSeries } from '@/lib/tally-links.mjs';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import { sellerFilter } from '@/lib/stock-analytics-sql.mjs';
import release from '@/tools/tally-sync/release.json';

// The Tally page. Approvers only (admin, manager): every decision here is
// what lets a Tally voucher count in the app, so it is logged with who and when.
const KINDS = ['sale', 'credit_note', 'transfer', 'purchase', 'ignore'];
const json = (body, status = 200) => NextResponse.json(body, { status });

const guard = tallyAdminGuard;

const VOUCHER_COLS = `v.id, v.company_id, v.kind, v.voucher_type, v.voucher_number, v.voucher_date::text AS voucher_date,
  v.party_ledger, v.grand_total, v.state, v.problems, v.alter_id, v.missing_since, v.decision_note, v.updated_at`;

// App dispatches with a typed Tally number and no confirmed link yet.
const UNLINKED_DISPATCH = `o.tally_voucher_id IS NULL AND COALESCE(o.invoice_number, '') <> ''
  AND o.approval_status <> 'rejected' AND o.status NOT IN ('cancelled', 'draft')`;

// Those dispatches, and the Tally sales they could belong to. Only proposals: nothing is linked here.
async function linkCandidates(dispatchIds = null) {
  const [dispatches, vouchers] = await Promise.all([
    sql(`SELECT o.id, o.shipment_number, o.invoice_number, o.dispatch_date::date::text AS date, c.name AS customer
           FROM stock_outbound_shipments o LEFT JOIN stock_customers c ON c.id = o.customer_id
          WHERE ${UNLINKED_DISPATCH}
            AND ($1::bigint[] IS NULL OR o.id = ANY($1::bigint[]))`, [dispatchIds]),
    sql(`SELECT id, kind, voucher_number, voucher_date::text AS date, party_ledger, grand_total
           FROM tally_vouchers WHERE kind = 'sale' AND deleted_in_tally_at IS NULL`),
  ]);
  const match = matchDispatches(
    dispatches.map((d) => ({ id: Number(d.id), invoiceNumber: d.invoice_number, date: d.date })),
    vouchers.map((v) => ({ id: Number(v.id), kind: v.kind, number: v.voucher_number, date: v.date }))
  );
  return { match, dispatches: new Map(dispatches.map((d) => [Number(d.id), d])), vouchers: new Map(vouchers.map((v) => [Number(v.id), v])) };
}

const LINK_KINDS = ['godown', 'series', 'salesman'];
const GODOWN_ROLES = ['stock', 'display', 'broken'];
const STOCK_TYPES = ['warehouse', 'yard'];

// The Tally names to link, each with its confirmed link or a proposal.
// ponytail: whole-table GROUP BYs (~20k vouchers a year); fine while it loads only on open.
async function nameSources() {
  const caps = await getStockSchemaCapabilities();
  const [godowns, series, prefixes, salesmen, locations, users] = await Promise.all([
    sql(`SELECT name, SUM(n)::int AS lines FROM (
           SELECT godown AS name, COUNT(*) AS n FROM tally_voucher_lines WHERE godown IS NOT NULL GROUP BY 1
           UNION ALL SELECT dest_godown, COUNT(*) FROM tally_voucher_lines WHERE dest_godown IS NOT NULL GROUP BY 1
         ) g GROUP BY name ORDER BY lines DESC`),
    sql(`SELECT DISTINCT ON (t.name) t.name, t.kind FROM tally_voucher_types t JOIN tally_companies c ON c.id = t.company_id
          WHERE t.kind IN ('sale', 'credit_note') ORDER BY t.name, c.fy_start DESC NULLS LAST`),
    sql(`SELECT DISTINCT ON (voucher_type) voucher_type AS name, substring(voucher_number from '^\\D*') AS prefix, COUNT(*)::int AS vouchers
           FROM tally_vouchers GROUP BY 1, 2 ORDER BY voucher_type, COUNT(*) DESC`),
    sql(`SELECT salesman_raw AS name, COUNT(*)::int AS vouchers, MAX(voucher_date)::text AS last FROM tally_vouchers
          WHERE salesman_raw IS NOT NULL GROUP BY 1 ORDER BY vouchers DESC`),
    sql('SELECT id, name, location_type AS type FROM stock_locations WHERE is_active ORDER BY name'),
    sql(`SELECT u.id, u.name, u.phone FROM stock_app_users u WHERE ${sellerFilter(caps, 'u')} AND u.status = 'active' ORDER BY u.name`),
  ]);
  return {
    godowns,
    series: series.map((t) => ({ ...t, ...prefixes.find((p) => p.name === t.name) })),
    salesmen,
    locations: locations.map((l) => ({ id: Number(l.id), name: l.name, type: l.type })),
    users: users.map((u) => ({ id: Number(u.id), name: u.name, phone: u.phone })),
  };
}

async function namesView() {
  const [src, links] = await Promise.all([
    nameSources(),
    sql(`SELECT l.kind, l.tally_name, l.target_id, l.meta, l.confirmed_at, u.name AS confirmed_by
           FROM tally_links l LEFT JOIN stock_app_users u ON u.id = l.confirmed_by_user_id WHERE l.kind = ANY($1)`, [LINK_KINDS]),
  ]);
  const link = (kind, name) => {
    const l = links.find((x) => x.kind === kind && x.tally_name === name);
    return l ? { targetId: l.target_id == null ? null : Number(l.target_id), role: l.meta?.role ?? null, by: l.confirmed_by, at: l.confirmed_at } : null;
  };
  const purchases = await sql(
    `SELECT DISTINCT ON (t.name) t.id, t.name, t.kind FROM tally_voucher_types t JOIN tally_companies c ON c.id = t.company_id
      WHERE lower(COALESCE(t.parent, t.name)) = 'purchase' ORDER BY t.name, c.fy_start DESC NULLS LAST`
  );
  return {
    godowns: src.godowns.map((g) => ({ name: g.name, lines: g.lines, link: link('godown', g.name), proposal: proposeGodown(g.name, src.locations) })),
    series: src.series.map((t) => ({
      name: t.name, kind: t.kind, vouchers: t.vouchers ?? 0, link: link('series', t.name),
      proposal: { targetId: proposeSeries(t, src.series, src.locations) },
    })),
    salesmen: src.salesmen.map((m) => ({ name: m.name, vouchers: m.vouchers, last: m.last, link: link('salesman', m.name), proposal: proposeSalesman(m.name, src.users) })),
    purchases: purchases.map((t) => ({ id: Number(t.id), name: t.name, kind: t.kind })),
    locations: src.locations,
    users: src.users,
  };
}

/**
 * Confirms what Tally names mean: each row the person looked at, with the
 * target they chose (usually the proposal). A godown can be a new warehouse,
 * made here. Re-confirming a name changes its link; every change is in the audit log.
 */
async function linkNames(body, user, request) {
  const rows = Array.isArray(body.links) ? body.links : [];
  if (!rows.length || rows.length > 500) return json({ error: 'Send the names to link (at most 500 at a time).' }, 400);
  const src = await nameSources();
  const known = {
    godown: new Set(src.godowns.map((g) => g.name)),
    series: new Set(src.series.map((t) => t.name)),
    salesman: new Set(src.salesmen.map((m) => m.name)),
  };
  const locationOf = (id) => src.locations.find((l) => l.id === Number(id));
  const [source] = await sql('SELECT business_id FROM tally_sync_sources ORDER BY id LIMIT 1');
  const done = [];
  for (const r of rows) {
    const name = String(r.tallyName ?? '');
    if (!LINK_KINDS.includes(r.kind) || !known[r.kind].has(name)) return json({ error: `"${name}" is not a Tally ${r.kind || 'name'} the app has seen.` }, 400);
    let target = r.targetId ? Number(r.targetId) : null;
    let meta = {};
    if (r.kind === 'godown') {
      if (!GODOWN_ROLES.includes(r.role)) return json({ error: `Say what the godown "${name}" holds.` }, 400);
      meta = { role: r.role };
      if (r.role === 'broken') target = null;
      else if (r.role === 'stock' && r.create) {
        const create = String(r.create).replace(/\s+/g, ' ').trim().slice(0, 80);
        if (create.length < 2) return json({ error: `Name the new godown for "${name}".` }, 400);
        const [clash] = await sql('SELECT id FROM stock_locations WHERE lower(name) = lower($1)', [create]);
        if (clash) return json({ error: `A location named "${create}" already exists: pick it from the list.` }, 409);
        const [made] = await sql(
          `INSERT INTO stock_locations (name, location_type, business_id) VALUES ($1, 'warehouse', $2) RETURNING id`,
          [create, source?.business_id ?? null]
        );
        target = Number(made.id);
        src.locations.push({ id: target, name: create, type: 'warehouse' });
      } else {
        const want = r.role === 'display' ? ['showroom'] : STOCK_TYPES;
        if (!want.includes(locationOf(target)?.type)) {
          return json({ error: `Pick ${r.role === 'display' ? 'the showroom' : 'a warehouse or yard'} for "${name}".` }, 400);
        }
      }
    } else if (r.kind === 'series' && !locationOf(target)) {
      return json({ error: `Pick the branch for the series "${name}".` }, 400);
    } else if (r.kind === 'salesman' && !src.users.some((u) => u.id === target)) {
      return json({ error: `Pick the salesperson for "${name}".` }, 400);
    }
    await sql(
      `INSERT INTO tally_links (kind, tally_name, target_id, meta, confirmed_by_user_id) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, kind, tally_name) DO UPDATE SET target_id = EXCLUDED.target_id, meta = EXCLUDED.meta,
         confirmed_by_user_id = EXCLUDED.confirmed_by_user_id, confirmed_at = NOW()`,
      [r.kind, name, target, JSON.stringify(meta), user.id]
    );
    done.push({ kind: r.kind, name, target, ...meta });
  }
  await logAudit({ action: 'tally_link_names', entityType: 'tally_links', entityId: null, userId: user.id, userEmail: user.email,
    changes: { links: done }, details: `${done.length} Tally name${done.length === 1 ? '' : 's'} linked`, request });
  return json({ ok: true, linked: done.length });
}

/** Purchase series confirmed as "not synced" start being stored (no stock effect yet). */
async function storePurchases(body, user, request) {
  const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((id) => id > 0) : [];
  if (!ids.length) return json({ error: 'Pick the purchase series.' }, 400);
  const rows = await sql(
    `UPDATE tally_voucher_types SET kind = 'purchase', confirmed_by_user_id = $2, confirmed_at = NOW(), updated_at = NOW()
      WHERE id = ANY($1::bigint[]) AND kind = 'ignore' AND lower(COALESCE(parent, name)) = 'purchase' RETURNING id, name`,
    [ids, user.id]
  );
  if (rows.length !== ids.length) return json({ error: 'Some of these series changed meanwhile. Reload and look again.' }, 409);
  await logAudit({ action: 'tally_store_purchases', entityType: 'tally_voucher_types', entityId: rows[0].id, userId: user.id,
    userEmail: user.email, details: rows.map((r) => r.name).join(', '), request });
  return json({ ok: true, confirmed: rows.length });
}

export const GET = stockRoute(async function GET(request) {
  const gate = await guard(request);
  if (gate.error) return gate.error;

  if (new URL(request.url).searchParams.get('view') === 'names') return json(await namesView());

  if (new URL(request.url).searchParams.get('view') === 'links') {
    const { match, dispatches, vouchers } = await linkCandidates();
    const dispatch = (id) => {
      const d = dispatches.get(id);
      return { id, number: d.shipment_number, tallyNumber: d.invoice_number, date: d.date, customer: d.customer };
    };
    const voucher = (id) => {
      const v = vouchers.get(id);
      return { id, number: v.voucher_number, date: v.date, party: v.party_ledger, total: v.grand_total };
    };
    return json({
      exact: match.exact.map((m) => ({
        dispatch: dispatch(m.dispatchId),
        voucher: voucher(m.voucherId),
        nameAgrees: namesAgree(dispatches.get(m.dispatchId).customer, vouchers.get(m.voucherId).party_ledger),
      })),
      choose: match.choose.map((m) => ({ dispatch: dispatch(m.dispatchId), vouchers: m.voucherIds.map(voucher) })),
      suggest: match.suggest.map((m) => ({ dispatch: dispatch(m.dispatchId), vouchers: m.voucherIds.map(voucher), why: m.why })),
      none: match.none.slice(0, 200).map(dispatch),
      noneCount: match.none.length,
    });
  }

  const [sources, companies, types, held, missing, totals, notLinked, businesses, stuck] = await Promise.all([
    sql(`SELECT s.id, s.label, s.enabled, s.company_open, s.last_seen_at, s.last_push_at, s.last_error, s.last_error_at, s.created_at, s.script_version, s.pc_name, s.tally_url,
                b.trade_name AS business_name, b.gstin
           FROM tally_sync_sources s JOIN stock_businesses b ON b.id = s.business_id ORDER BY s.id`),
    sql(`SELECT c.id, c.source_id, c.name, c.guid, c.fy_start::text AS fy_start, c.fy_end::text AS fy_end, c.confirmed_at,
                c.alter_id_cursor, c.last_master_id, u.name AS confirmed_by
           FROM tally_companies c LEFT JOIN stock_app_users u ON u.id = c.confirmed_by_user_id ORDER BY c.id DESC`),
    sql(`SELECT t.id, t.company_id, t.name, t.parent, t.proposed_kind, t.kind, t.number_prefix, t.confirmed_at, u.name AS confirmed_by
           FROM tally_voucher_types t LEFT JOIN stock_app_users u ON u.id = t.confirmed_by_user_id
          ORDER BY t.confirmed_at IS NOT NULL, t.name`),
    sql(`SELECT ${VOUCHER_COLS} FROM tally_vouchers v WHERE v.state = 'held' ORDER BY v.voucher_date DESC, v.id DESC LIMIT 200`),
    sql(`SELECT ${VOUCHER_COLS} FROM tally_vouchers v
          WHERE v.missing_since IS NOT NULL AND v.deleted_in_tally_at IS NULL ORDER BY v.missing_since LIMIT 200`),
    sql(`SELECT state, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE received_at > NOW() - INTERVAL '24 hours')::int AS today
           FROM tally_vouchers GROUP BY state`),
    // Names nobody has linked yet (Names, below).
    sql(`SELECT COUNT(DISTINCT l.tally_item) FILTER (WHERE NOT EXISTS (SELECT 1 FROM tally_links k WHERE k.kind = 'item' AND k.tally_name = l.tally_item))::int AS items,
                COUNT(DISTINCT l.godown) FILTER (WHERE NOT EXISTS (SELECT 1 FROM tally_links k WHERE k.kind = 'godown' AND k.tally_name = l.godown))::int AS godowns,
                COUNT(DISTINCT v.salesman_raw) FILTER (WHERE NOT EXISTS (SELECT 1 FROM tally_links k WHERE k.kind = 'salesman' AND k.tally_name = v.salesman_raw))::int AS salesmen,
                (SELECT COUNT(*)::int FROM stock_outbound_shipments o WHERE ${UNLINKED_DISPATCH}) AS dispatches
           FROM tally_vouchers v LEFT JOIN tally_voucher_lines l ON l.voucher_id = v.id`),
    sql('SELECT id, trade_name, gstin FROM stock_businesses WHERE is_active ORDER BY id'),
    tallyStuck(),
  ]);
  // Each held-up product's stock group, so its button can open at the product itself.
  const names = stuck.filter((s) => s.kind === 'item').map((s) => s.name);
  const items = names.length ? await sql('SELECT name, stock_group, unit FROM tally_items WHERE in_tally AND name = ANY($1::text[])', [names]) : [];
  const groups = new Map(items.map((i) => [i.name, groupKey(i.stock_group, itemUnit(i.unit ?? '', i.name))]));
  return json({ sources, companies, types, held, missing, totals, notLinked: notLinked[0], businesses,
    stuck: stuck.map((s) => ({ ...s, group: groups.get(s.name) ?? null })), scriptRelease: release.version });
});

/** New connection for the Tally PC's script. The token is shown once and only its hash is kept. */
export const POST = stockRoute(async function POST(request) {
  const gate = await guard(request);
  if (gate.error) return gate.error;
  const body = await request.json().catch(() => ({}));
  const label = String(body.label || '').trim().slice(0, 80);
  const businessId = Number(body.businessId);
  if (!label) return json({ error: 'Name the connection, e.g. "Office server PC".' }, 400);
  const [business] = await sql('SELECT id, gstin FROM stock_businesses WHERE id = $1 AND is_active', [businessId]);
  if (!business) return json({ error: 'Pick the business whose Tally this is.' }, 400);
  if (!business.gstin) return json({ error: 'This business has no GSTIN: Tally vouchers are checked against it. Add it first.' }, 400);

  const token = `tsk_${randomBytes(32).toString('base64url')}`;
  const [source] = await sql(
    `INSERT INTO tally_sync_sources (business_id, label, token_hash, created_by_user_id) VALUES ($1, $2, $3, $4)
     RETURNING id, label, enabled, created_at`,
    [business.id, label, hashSourceToken(token), gate.appUser.id]
  );
  await logAudit({ action: 'tally_source_created', entityType: 'tally_sync_sources', entityId: source.id, userId: gate.appUser.id,
    userEmail: gate.appUser.email, details: label, request });
  return json({ source, token }, 201);
});

// One decision per call. Each returns 409 when the row is no longer in the
// state the person saw, so two people deciding at once cannot both win.
const ACTIONS = {
  async confirm_company({ id }, user) {
    const [row] = await sql(
      `UPDATE tally_companies SET confirmed_by_user_id = $2, confirmed_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND confirmed_at IS NULL RETURNING id, name`,
      [id, user.id]
    );
    if (!row) return { status: 409, error: 'Already confirmed, or not found.' };
    return { entity: 'tally_companies', id: row.id, details: row.name, rechecked: await recheckHeld(row.id, { userId: user.id }) };
  },

  async confirm_type({ id, kind }, user) {
    if (!KINDS.includes(kind)) return { status: 400, error: `Pick what this series is: ${KINDS.join(', ')}.` };
    const [row] = await sql(
      `UPDATE tally_voucher_types SET kind = $2, confirmed_by_user_id = $3, confirmed_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND confirmed_at IS NULL RETURNING id, company_id, name, proposed_kind`,
      [id, kind, user.id]
    );
    if (!row) return { status: 409, error: 'Already confirmed, or not found.' };
    return {
      entity: 'tally_voucher_types', id: row.id, details: `${row.name}: ${kind}${kind !== row.proposed_kind ? ` (proposed ${row.proposed_kind})` : ''}`,
      rechecked: await recheckHeld(row.company_id, { userId: user.id, voucherType: row.name }),
    };
  },

  async accept({ id, note }, user) {
    note = String(note || '').trim();
    if (note.length < 3) return { status: 400, error: 'Say why this voucher is right as it is.' };
    const [v] = await sql('SELECT id, state, problems FROM tally_vouchers WHERE id = $1 FOR UPDATE', [id]);
    if (!v || v.state !== 'held') return { status: 409, error: 'This voucher is no longer waiting for a decision.' };
    if (v.problems.some((p) => p.code === 'E3' || p.code === 'V3')) {
      return { status: 409, error: 'Confirm the Tally company and series first; the voucher is checked again after that.' };
    }
    await sql(
      `UPDATE tally_vouchers SET state = 'accepted', decided_by_user_id = $2, decided_at = NOW(), decision_note = $3, updated_at = NOW()
        WHERE id = $1`,
      [id, user.id, note]
    );
    await syncTallyDraft(id);
    return { entity: 'tally_vouchers', id, details: note };
  },

  async ignore({ id, note }, user) {
    note = String(note || '').trim() || null;
    const [row] = await sql(
      `UPDATE tally_vouchers SET state = 'ignored', decided_by_user_id = $2, decided_at = NOW(), decision_note = $3, updated_at = NOW()
        WHERE id = $1 AND state IN ('held', 'ok', 'accepted') RETURNING id, company_id, voucher_type`,
      [id, user.id, note]
    );
    if (!row) return { status: 409, error: 'This voucher is no longer waiting for a decision.' };
    await syncTallyDraft(id);
    // An ignored copy no longer counts against its number (V6): check the series' held vouchers again.
    return { entity: 'tally_vouchers', id, details: note, rechecked: await recheckHeld(row.company_id, { userId: user.id, voucherType: row.voucher_type }) };
  },

  async confirm_deleted({ id }, user) {
    const [row] = await sql(
      `UPDATE tally_vouchers SET deleted_in_tally_at = NOW(), decided_by_user_id = $2, decided_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND missing_since IS NOT NULL AND deleted_in_tally_at IS NULL RETURNING id`,
      [id, user.id]
    );
    if (!row) return { status: 409, error: 'This voucher is not flagged as missing.' };
    await syncTallyDraft(id); // its To load items go; loaded dispatches show under "changed after loading"
    return { entity: 'tally_vouchers', id };
  },

  // Still in Tally (e.g. moved to another date): clear the flag; the next roll-call flags it again if it is really gone.
  async keep({ id }) {
    const [row] = await sql(
      `UPDATE tally_vouchers SET missing_since = NULL, updated_at = NOW()
        WHERE id = $1 AND missing_since IS NOT NULL AND deleted_in_tally_at IS NULL RETURNING id`,
      [id]
    );
    if (!row) return { status: 409, error: 'This voucher is not flagged as missing.' };
    return { entity: 'tally_vouchers', id };
  },

  async set_source_enabled({ id, enabled }) {
    const [row] = await sql('UPDATE tally_sync_sources SET enabled = $2 WHERE id = $1 RETURNING id, label', [id, enabled === true]);
    if (!row) return { status: 404, error: 'Connection not found.' };
    return { entity: 'tally_sync_sources', id: row.id, details: `${row.label}: ${enabled === true ? 'on' : 'off'}` };
  },
};

/**
 * Confirms dispatch ↔ Tally invoice links the person looked at: the exact
 * matches shown, or the one they picked among several. Each pair is checked
 * again here; a pair that is no longer a proposal is refused, not guessed.
 */
async function linkDispatches(body, user, request) {
  const pairs = Array.isArray(body.links) ? body.links.map((l) => ({ dispatchId: Number(l.dispatchId), voucherId: Number(l.voucherId) })) : [];
  if (!pairs.length || pairs.length > 10000 || pairs.some((p) => !(p.dispatchId > 0) || !(p.voucherId > 0))) {
    return json({ error: 'Send the links to confirm (at most 10,000 at a time).' }, 400);
  }
  if (new Set(pairs.map((p) => p.dispatchId)).size !== pairs.length) return json({ error: 'A dispatch appears twice.' }, 400);
  const { match } = await linkCandidates(pairs.map((p) => p.dispatchId));
  const allowed = new Set([
    ...match.exact.map((m) => `${m.dispatchId}|${m.voucherId}`),
    ...[...match.choose, ...match.suggest].flatMap((m) => m.voucherIds.map((v) => `${m.dispatchId}|${v}`)),
  ]);
  const stale = pairs.filter((p) => !allowed.has(`${p.dispatchId}|${p.voucherId}`));
  if (stale.length) return json({ error: `${stale.length} of these links are no longer proposed (already linked, or changed). Reload and look again.`, stale }, 409);
  const linked = await sql(
    `UPDATE stock_outbound_shipments o SET tally_voucher_id = p.voucher_id
       FROM unnest($1::bigint[], $2::bigint[]) AS p(dispatch_id, voucher_id)
      WHERE o.id = p.dispatch_id AND o.tally_voucher_id IS NULL RETURNING o.id`,
    [pairs.map((p) => p.dispatchId), pairs.map((p) => p.voucherId)]
  );
  if (linked.length !== pairs.length) return json({ error: 'Someone linked some of these meanwhile. Reload and look again.' }, 409);
  await logAudit({ action: 'tally_link_dispatches', entityType: 'stock_outbound_shipments', entityId: pairs[0].dispatchId, userId: user.id,
    userEmail: user.email, changes: { links: pairs }, details: `${pairs.length} dispatch${pairs.length === 1 ? '' : 'es'} linked to Tally`, request });
  return json({ ok: true, linked: linked.length });
}

/** Confirms several series at once, each with the meaning the person chose (usually the proposed one). */
async function confirmTypes(body, user, request) {
  const types = Array.isArray(body.types) ? body.types.map((t) => ({ id: Number(t.id), kind: t.kind })) : [];
  if (!types.length || types.some((t) => !(t.id > 0) || !KINDS.includes(t.kind))) {
    return json({ error: `Send each series with its meaning: ${KINDS.join(', ')}.` }, 400);
  }
  const rows = await sql(
    `UPDATE tally_voucher_types t SET kind = x.kind, confirmed_by_user_id = $3, confirmed_at = NOW(), updated_at = NOW()
       FROM unnest($1::bigint[], $2::text[]) AS x(id, kind)
      WHERE t.id = x.id AND t.confirmed_at IS NULL RETURNING t.id, t.company_id, t.name, t.kind, t.proposed_kind`,
    [types.map((t) => t.id), types.map((t) => t.kind), user.id]
  );
  if (rows.length !== types.length) return json({ error: 'Some of these series were confirmed meanwhile. Reload and look again.' }, 409);
  const rechecked = {};
  for (const companyId of new Set(rows.map((r) => Number(r.company_id)))) {
    for (const [state, n] of Object.entries(await recheckHeld(companyId, { userId: user.id }))) rechecked[state] = (rechecked[state] || 0) + n;
  }
  await logAudit({ action: 'tally_confirm_types', entityType: 'tally_voucher_types', entityId: rows[0].id, userId: user.id, userEmail: user.email,
    changes: { types: rows.map((r) => ({ id: Number(r.id), name: r.name, kind: r.kind, proposed: r.proposed_kind })) },
    details: `${rows.length} Tally series confirmed`, request });
  return json({ ok: true, confirmed: rows.length, rechecked });
}

export const PATCH = stockRoute(async function PATCH(request) {
  const gate = await guard(request);
  if (gate.error) return gate.error;
  const body = await request.json().catch(() => ({}));
  if (body.action === 'link_dispatches') return linkDispatches(body, gate.appUser, request);
  if (body.action === 'confirm_types') return confirmTypes(body, gate.appUser, request);
  if (body.action === 'link_names') return linkNames(body, gate.appUser, request);
  if (body.action === 'store_purchases') return storePurchases(body, gate.appUser, request);
  const run = ACTIONS[body.action];
  if (!run) return json({ error: `Unknown action "${body.action}".` }, 400);
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: 'Invalid id' }, 400);

  const result = await run({ ...body, id }, gate.appUser);
  if (result.error) return json({ error: result.error }, result.status);
  await logAudit({ action: `tally_${body.action}`, entityType: result.entity, entityId: id, userId: gate.appUser.id,
    userEmail: gate.appUser.email, details: result.details ?? null, request });
  return json({ ok: true, rechecked: result.rechecked ?? null });
});
