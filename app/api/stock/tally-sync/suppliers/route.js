import { NextResponse } from 'next/server';
import { normalizeText, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { logAudit } from '@/lib/audit-logger';
import { tallyAdminGuard } from '@/lib/tally-sync';
import { proposeSupplier, supplierFills, supplierKey } from '@/lib/tally-suppliers.mjs';

// Settings → Tally → Suppliers (Phase 4B part 3): which app supplier each Tally
// supplier ledger is (tally_links kind 'supplier'). Proposals are worked out on
// every load from the stored purchases; only what a person confirms is stored.
const json = (body, status = 200) => NextResponse.json(body, { status });
const MAX = 100;

/** Each supplier ledger on a stored Tally purchase (or only these): invoices, last date, GSTIN and address. */
async function ledgerFacts(only = null) {
  const rows = await sql(
    `SELECT party_ledger AS ledger, COUNT(*)::int AS invoices, MAX(voucher_date)::text AS last_date,
            (ARRAY_AGG(party_gstin ORDER BY voucher_date DESC) FILTER (WHERE COALESCE(party_gstin, '') <> ''))[1] AS gstin,
            (ARRAY_AGG(data->'addressLines' ORDER BY voucher_date DESC) FILTER (WHERE jsonb_typeof(data->'addressLines') = 'array'))[1] AS address_lines
       FROM tally_vouchers
      WHERE kind = 'purchase' AND deleted_in_tally_at IS NULL AND COALESCE(party_ledger, '') <> '' ${only ? 'AND party_ledger = ANY($1::text[])' : ''}
      GROUP BY 1 ORDER BY 3 DESC, 1`,
    only ? [only] : []
  );
  return new Map(rows.map((r) => [r.ledger, { ledger: r.ledger, invoices: r.invoices, lastDate: r.last_date, gstin: r.gstin, addressLines: r.address_lines || [] }]));
}

const suppliers = async () => (await sql('SELECT id, name, gst_number, address FROM stock_suppliers WHERE is_active ORDER BY name'))
  .map((s) => ({ ...s, id: Number(s.id) }));

export const GET = stockRoute(async function GET(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const [facts, all, links] = await Promise.all([
    ledgerFacts(), suppliers(),
    sql(`SELECT l.tally_name, l.target_id, l.confirmed_at, u.name AS confirmed_by FROM tally_links l
           LEFT JOIN stock_app_users u ON u.id = l.confirmed_by_user_id WHERE l.kind = 'supplier'`),
  ]);
  const link = new Map(links.map((l) => [l.tally_name, l]));
  const rows = [...facts.values()].map((f) => {
    const l = link.get(f.ledger);
    return { ...f, ...(l ? { state: 'linked', id: Number(l.target_id), by: l.confirmed_by, at: l.confirmed_at } : proposeSupplier(f, all)) };
  });
  return json({ rows, suppliers: all });
});

const saveLinks = (done, userId) => sql(
  `INSERT INTO tally_links (kind, tally_name, target_id, confirmed_by_user_id)
   SELECT 'supplier', x.name, x.target, $3 FROM unnest($1::text[], $2::bigint[]) AS x(name, target)
   ON CONFLICT (tenant_id, kind, tally_name) DO UPDATE SET target_id = EXCLUDED.target_id,
     confirmed_by_user_id = EXCLUDED.confirmed_by_user_id, confirmed_at = NOW()`,
  [done.map((d) => d.ledger), done.map((d) => d.supplierId), userId]
);

/**
 * { rows: [{ ledger, supplierId }] } links to that app supplier (filling only
 * its empty GSTIN and address); { rows: [{ ledger, make: true }] } makes a new
 * supplier from Tally first. At most 100 a request.
 */
async function link(body, user, request) {
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length || rows.length > MAX) return json({ error: `Send the suppliers to link (at most ${MAX} at a time).` }, 400);
  const ledgers = rows.map((r) => String(r.ledger ?? ''));
  if (new Set(ledgers).size !== ledgers.length) return json({ error: 'A Tally supplier is in the list twice.' }, 400);
  const [facts, all] = await Promise.all([ledgerFacts(ledgers), suppliers()]);
  const byId = new Map(all.map((s) => [s.id, s]));
  const done = [];
  for (const r of rows) {
    const f = facts.get(String(r.ledger ?? ''));
    if (!f) return json({ error: `"${normalizeText(r.ledger)}" is not a supplier on a stored Tally purchase.` }, 400);
    if (r.make) {
      const p = proposeSupplier(f, all);
      if (p.state !== 'create') return json({ error: `${byId.get(p.id)?.name} already looks like "${normalizeText(f.ledger)}": link it instead.` }, 409);
      // The same new firm twice in one batch (two ledgers of one firm): made once.
      const twin = done.find((d) => d.made && (supplierKey(d.made.name) === supplierKey(p.fields.name) || (p.fields.gstin && d.made.gstin === p.fields.gstin)));
      if (twin) { done.push({ ledger: f.ledger, supplierId: twin.supplierId, filled: {} }); continue; }
      const [made] = await sql('INSERT INTO stock_suppliers (name, gst_number, address, notes) VALUES ($1, $2, $3, $4) RETURNING id',
        [p.fields.name, p.fields.gstin, p.fields.address, 'Made from Tally']);
      done.push({ ledger: f.ledger, supplierId: Number(made.id), made: p.fields, filled: {} });
      continue;
    }
    const s = byId.get(Number(r.supplierId));
    if (!s) return json({ error: `Pick the app supplier for "${normalizeText(f.ledger)}".` }, 400);
    done.push({ ledger: f.ledger, supplierId: s.id, filled: supplierFills(s, f) });
  }
  await saveLinks(done, user.id);
  for (const d of done.filter((x) => Object.keys(x.filled).length)) {
    await sql(`UPDATE stock_suppliers SET gst_number = COALESCE(NULLIF(gst_number, ''), $2), address = COALESCE(NULLIF(address, ''), $3), updated_at = NOW() WHERE id = $1`,
      [d.supplierId, d.filled.gstin ?? null, d.filled.address ?? null]);
  }
  const made = done.filter((d) => d.made).length;
  await logAudit({ action: 'tally_link_suppliers', entityType: 'tally_links', entityId: null, userId: user.id, userEmail: user.email,
    changes: { rows: done }, details: `${done.length} Tally supplier${done.length === 1 ? '' : 's'} linked (${made} new)`, request });
  return json({ ok: true, linked: done.length, made });
}

async function unlink(body, user, request) {
  const ledger = String(body.ledger ?? '');
  const [gone] = await sql(`DELETE FROM tally_links WHERE kind = 'supplier' AND tally_name = $1 RETURNING target_id`, [ledger]);
  if (!gone) return json({ error: 'That supplier is not linked.' }, 409);
  await logAudit({ action: 'tally_unlink_supplier', entityType: 'tally_links', entityId: null, userId: user.id, userEmail: user.email,
    changes: { ledger, supplierId: gone.target_id }, details: `Tally supplier ${normalizeText(ledger)} unlinked`, request });
  return json({ ok: true });
}

const ACTIONS = { link, unlink };

export const PATCH = stockRoute(async function PATCH(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const body = await request.json().catch(() => ({}));
  const run = ACTIONS[body.action];
  if (!run) return json({ error: `Unknown action "${body.action}".` }, 400);
  return run(body, gate.appUser, request);
});
