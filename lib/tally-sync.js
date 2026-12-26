// The app side of the Tally sync (Phase 1: store and check, no stock effect).
// Called by app/api/stock/tally-sync/route.js inside one tenant transaction:
// a push is stored whole or not at all.
//
// The Windows script (tools/tally-sync/) only moves bytes: it sends Tally's
// raw XML replies here and keeps the cursors this module returns. All reading
// and checking happens in the pure modules lib/tally-parse.mjs and
// lib/tally-validate.mjs.
import { createHash } from 'node:crypto';
import { sql } from '@/lib/db';
import { NextResponse } from 'next/server';
import { approverUserIds, getRoleFlags, getStockContext, notifyUsers } from '@/lib/stock-workflow';
import { istToday } from '@/lib/attendance.mjs';
import { GST_STATES } from '@/lib/gst-invoice.mjs';
import { goodsHash, parseBatches, parseCompanies, parseItems, parseVouchers, parseVoucherTypes } from '@/lib/tally-parse.mjs';
import { refreshCountLater, requestedRead } from '@/lib/tally-stock-read';
import { storeItems } from '@/lib/tally-items';
import { loadSettings, retryHeld, syncTallyDraft } from '@/lib/tally-drafts';
import { addPartyPhones } from '@/lib/tally-party-phones';
import { autoAdd } from '@/lib/tally-auto';
import { checkEnvelope, nextState, notLinked, numberPrefix, proposeKind, validateVoucher } from '@/lib/tally-validate.mjs';

export const hashSourceToken = (token) => createHash('sha256').update(String(token)).digest('hex');
const TOKEN = /^tsk_[A-Za-z0-9_-]{32,}$/;

/** Which company and source a script's token belongs to, or null. Runs before any tenant is set. */
export async function sourceTenant(token) {
  if (!TOKEN.test(String(token || ''))) return null;
  const [row] = await sql('SELECT tenant_id, source_id FROM tally_source_tenant($1)', [hashSourceToken(token)]);
  return row ? { tenantId: Number(row.tenant_id), sourceId: Number(row.source_id) } : null;
}

/**
 * The Tally page routes: approvers only (admin, manager). Every decision
 * there is what lets Tally's data count in the app. { appUser } or { error }.
 */
export async function tallyAdminGuard(request) {
  const json = (body, status) => NextResponse.json(body, { status });
  const { appUser } = await getStockContext(request);
  if (!getRoleFlags(appUser?.role).canApprove) return { error: json({ error: 'Forbidden' }, 403) };
  return { appUser };
}

const fail = (status, error) => Object.assign(new Error(error), { statusCode: status });
// Purchases are stored only (no stock effect yet).
const PUSH_KINDS = new Set(['sale', 'credit_note', 'transfer', 'purchase']);
const ROLLCALL_DAYS = 45;
const WATCH_LIMIT = 150;
// Header-only vouchers (the year's history) whose item lines the script fetches
// while Tally is idle: a few per cycle, newest first.
const BACKFILL_LIMIT = 100; // the script's backfillPerCycle takes up to this many
const REFETCH_LIMIT = 500;

/** A Tally company year from its first books date: 1 Apr → 31 Mar. */
const yearOf = (booksFrom) => {
  if (!booksFrom) return { fyStart: null, fyEnd: null };
  const [y, m] = booksFrom.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return { fyStart: `${start}-04-01`, fyEnd: `${start + 1}-03-31` };
};

async function loadSource(sourceId) {
  const [source] = await sql(
    `SELECT s.id, s.label, s.business_id, b.gstin, b.state_code
       FROM tally_sync_sources s JOIN stock_businesses b ON b.id = s.business_id
      WHERE s.id = $1 AND s.enabled`,
    [sourceId]
  );
  if (!source) throw fail(401, 'Unauthorized');
  return source;
}

async function companiesOf(sourceId) {
  return sql(
    `SELECT id, name, guid, fy_start::text, fy_end::text, alter_id_cursor, last_master_id, items_alt_mst_id, confirmed_at
       FROM tally_companies WHERE source_id = $1 ORDER BY id`,
    [sourceId]
  );
}

async function typesOf(companyId) {
  const rows = await sql(
    'SELECT id, name, parent, proposed_kind, kind, number_prefix, confirmed_at FROM tally_voucher_types WHERE company_id = $1',
    [companyId]
  );
  return new Map(rows.map((t) => [t.name, t]));
}

// MasterIDs the script re-reads when Tally changed but no new voucher explains
// it (an edit or a delete): today's vouchers. Phase 4 adds open drafts.
async function watchList(companyId) {
  const rows = await sql(
    `SELECT master_id FROM tally_vouchers
      WHERE company_id = $1 AND master_id IS NOT NULL AND deleted_in_tally_at IS NULL AND state <> 'history'
        AND (voucher_date >= $2::date OR received_at > NOW() - INTERVAL '12 hours')
      ORDER BY master_id DESC LIMIT ${WATCH_LIMIT}`,
    [companyId, istToday()]
  );
  return rows.map((r) => Number(r.master_id));
}

// Also new bills that came without what is often generated after the bill is
// saved, every half hour for a week: the IRN of a buyer with a GSTIN (bills
// stored before the app kept IRNs, with no 'irn' key, are not read again: user,
// 2026-12-25), and the e-way bill of a sale over the business's limit.
// ponytail: scans the company's vouchers each reply (~20k a year, ms); add a partial index on NOT lines_loaded if it ever shows.
async function backfillList(companyId) {
  const rows = await sql(
    `SELECT v.master_id FROM tally_vouchers v
      WHERE v.company_id = $1 AND v.master_id IS NOT NULL AND v.kind IN ('sale', 'credit_note')
        AND v.missing_since IS NULL AND v.deleted_in_tally_at IS NULL
        AND (NOT v.lines_loaded OR (
          NOT v.is_cancelled AND v.voucher_date >= $2::date - 7 AND v.updated_at < NOW() - INTERVAL '30 minutes'
          AND EXISTS (SELECT 1 FROM tally_companies c JOIN tally_sync_sources s ON s.id = c.source_id
                        JOIN stock_businesses b ON b.id = s.business_id
                       WHERE c.id = v.company_id AND (
                         (b.einvoice_enabled AND v.party_gstin IS NOT NULL AND v.data->>'irn' = '')
                         OR (v.kind = 'sale' AND v.grand_total > COALESCE(b.ewb_threshold, 50000) AND v.data->'ewb'->>'no' IS NULL)))))
      ORDER BY v.voucher_date DESC NULLS LAST, v.master_id DESC LIMIT ${BACKFILL_LIMIT}`,
    [companyId, istToday()]
  );
  return rows.map((r) => Number(r.master_id));
}

// Series the script should send: what a person confirmed as sale / credit note /
// transfer, plus unconfirmed ones proposed as such (held until confirmed).
const pushTypes = (types) => [...types.values()]
  .filter((t) => PUSH_KINDS.has(t.kind ?? t.proposed_kind))
  .map((t) => t.name);

// The startup scan asks Tally for every voucher with MasterID >= this (all
// stored vouchers of the last 45 days, MasterIDs rise with creation) or with
// AlterID > the cursor: two plain number filters, the shape proven on 12-09.
async function scanFrom(companyId) {
  const [{ m }] = await sql(
    `SELECT MIN(master_id) AS m FROM tally_vouchers
      WHERE company_id = $1 AND master_id IS NOT NULL AND voucher_date >= $2::date - ${ROLLCALL_DAYS}`,
    [companyId, istToday()]
  );
  return m == null ? null : Number(m);
}

async function cursorsFor(sourceId) {
  const out = [];
  for (const c of await companiesOf(sourceId)) {
    out.push({
      guid: c.guid,
      name: c.name,
      confirmed: Boolean(c.confirmed_at),
      alterIdCursor: Number(c.alter_id_cursor),
      lastMasterId: Number(c.last_master_id),
      scanFromMasterId: await scanFrom(c.id),
      pushTypes: pushTypes(await typesOf(c.id)),
      watch: await watchList(c.id),
      backfill: await backfillList(c.id),
      // The script sends Tally's item list at start-up when its AltMstId differs.
      itemsAltMstId: c.items_alt_mst_id == null ? null : Number(c.items_alt_mst_id),
      // A stock read a manager asked for: the script does it at its next start-up.
      stockRead: await requestedRead(),
    });
  }
  return out;
}

async function noteNewDecisions({ held, proposals, changedAfterLoading = 0 }) {
  if (!held && !proposals && !changedAfterLoading) return;
  const parts = [
    held ? `${held} Tally voucher${held === 1 ? '' : 's'} need a decision` : '',
    proposals ? `${proposals} new Tally ${proposals === 1 ? 'series or company' : 'series/companies'} to confirm` : '',
    changedAfterLoading ? `${changedAfterLoading} loaded dispatch${changedAfterLoading === 1 ? '' : 'es'} changed in Tally after loading` : '',
  ].filter(Boolean);
  await notifyUsers({
    userIds: await approverUserIds(),
    eventType: 'other',
    messageText: `${parts.join('; ')}. Open the Tally page.`,
    sourceTable: 'tally_sync',
    createdBy: 'tally-sync',
  });
}

/**
 * hello: { companiesXml, typesXml? }. Registers new companies and series as
 * proposals (nothing is used until a person confirms them) and answers with
 * the cursors, the series to send, and the watch list.
 */
export async function hello(sourceId, body) {
  await loadSource(sourceId);
  const { companies, error } = parseCompanies(body.companiesXml || '');
  if (error) throw fail(422, error);
  await sql('UPDATE tally_sync_sources SET last_seen_at = NOW(), company_open = $2 WHERE id = $1', [sourceId, companies.length > 0]);
  let proposals = 0;
  for (const c of companies) {
    if (!c.guid) continue;
    const { fyStart, fyEnd } = yearOf(c.booksFrom);
    const [row] = await sql(
      // A new company starts from now (its current AltVchId): older vouchers
      // come in as headers through scripts/import-tally-headers.mjs.
      `INSERT INTO tally_companies (source_id, name, guid, books_from, fy_start, fy_end, alt_vch_id, alter_id_cursor)
       VALUES ($1, $2, $3, $4, $5, $6, $7::bigint, COALESCE($7::bigint, 0))
       ON CONFLICT (tenant_id, guid) DO UPDATE SET alt_vch_id = EXCLUDED.alt_vch_id, name = EXCLUDED.name, updated_at = NOW()
       RETURNING id, (xmax = 0) AS inserted`,
      [sourceId, c.name, c.guid, c.booksFrom, fyStart, fyEnd, c.altVchId]
    );
    if (row.inserted) proposals += 1;
  }
  if (body.typesXml) {
    const parsed = parseVoucherTypes(body.typesXml);
    if (parsed.error) throw fail(422, parsed.error);
    // The voucher types reply has no company: it is the one the script asked
    // about, named in body.companyGuid (the only open one if omitted).
    const [company] = body.companyGuid
      ? await sql('SELECT id FROM tally_companies WHERE source_id = $1 AND guid = $2', [sourceId, body.companyGuid])
      : companies.length === 1 ? await sql('SELECT id FROM tally_companies WHERE source_id = $1 AND guid = $2', [sourceId, companies[0].guid]) : [];
    if (company) {
      for (const t of parsed.types) {
        const [row] = await sql(
          `INSERT INTO tally_voucher_types (company_id, name, parent, proposed_kind)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, company_id, name) DO UPDATE SET parent = EXCLUDED.parent, updated_at = NOW()
           RETURNING (xmax = 0) AS inserted, proposed_kind`,
          [company.id, t.name, t.parent, proposeKind(t)]
        );
        if (row.inserted && row.proposed_kind !== 'ignore') proposals += 1;
      }
    }
  }
  await noteNewDecisions({ held: 0, proposals });
  return { companies: await cursorsFor(sourceId) };
}

const storedData = (v) => ({ ...v });

/**
 * Only the e-invoice and e-way bill details of a voucher stored before, from the same or a
 * newer copy of it; nothing else changes, and nothing a person decided.
 */
async function fillEinvoice(companyId, v) {
  const { irn, irnAckNo, irnAckDate, irnQr, ewb } = v;
  const rows = await sql(
    `UPDATE tally_vouchers SET data = data || $3::jsonb, updated_at = NOW()
      WHERE company_id = $1 AND guid = $2 AND lines_loaded
        AND (alter_id IS NULL OR alter_id <= $4) RETURNING id`,
    [companyId, v.guid, JSON.stringify({ irn, irnAckNo, irnAckDate, irnQr, ewb }), v.alterId]
  );
  return rows.length > 0;
}
const itemsOf = (parsed) => [...new Set(parsed.flatMap((p) => p.vouchers).flatMap((v) => v.lines.map((l) => l.item)))];

/**
 * Checks one voucher against what the app knows: its series, its company's
 * year, other live vouchers with the same number. A company nobody has
 * confirmed holds everything (E3); a replay (V2) is 'stale' and changes nothing.
 */
async function checkVoucher(v, { source, company, type, storedAlterId = null }) {
  const others = await sql(
    `SELECT id, guid FROM tally_vouchers WHERE company_id = $1 AND voucher_type = $2 AND voucher_number = $3
       AND guid <> $4 AND deleted_in_tally_at IS NULL AND state NOT IN ('history', 'ignored')`,
    [company.id, v.type, v.number, v.guid]
  );
  const result = validateVoucher(v, {
    type: type && { kind: type.kind ?? type.proposed_kind, confirmed: Boolean(type.confirmed_at), numberPrefix: type.number_prefix },
    company: { fyStart: company.fy_start, fyEnd: company.fy_end },
    storedAlterId,
    otherLiveGuids: others.map((o) => o.guid),
    homeState: GST_STATES[source.state_code] || 'Uttar Pradesh',
  });
  if (result.state !== 'stale' && !company.confirmed_at && !result.problems.some((p) => p.code === 'E3')) {
    result.problems.unshift({ code: 'E3', level: 'hold', message: `Tally company "${company.name}" is waiting for a person to confirm it.` });
    result.state = 'held';
  }
  return { result, others };
}

/** Dispatches of this sale sent for approval with goods Tally no longer bills (counted for the notification). */
async function loadedBefore(voucherId) {
  const [row] = await sql(
    `SELECT COUNT(*)::int AS n FROM stock_outbound_shipments o JOIN tally_vouchers v ON v.id = o.tally_voucher_id
      WHERE o.tally_voucher_id = $1 AND o.tally_goods_hash IS NOT NULL AND o.tally_goods_hash <> v.goods_hash
        AND o.approval_status NOT IN ('draft', 'rejected') AND o.status <> 'cancelled'`,
    [voucherId]
  );
  return row.n;
}

/** Names people have linked (Tally → Names), as notLinked wants them. */
async function linkedNames() {
  const rows = await sql("SELECT kind, tally_name FROM tally_links WHERE kind IN ('item', 'godown', 'salesman')");
  const set = (kind) => new Set(rows.filter((r) => r.kind === kind).map((r) => r.tally_name.toLowerCase().replace(/\s+/g, ' ').trim()));
  return { items: set('item'), godowns: set('godown'), salesmen: set('salesman') };
}

async function storeVoucher(company, type, v, result, previous, links) {
  const state = nextState(previous && { state: previous.state, problems: previous.problems, decidedBy: previous.decided_by_user_id }, result);
  const taxable = v.lines.reduce((s, l) => s + (l.amount || 0), 0);
  const party = v.ledgers.find((l) => l.isParty);
  const missingLinks = notLinked(v, links);
  const [row] = await sql(
    `INSERT INTO tally_vouchers (company_id, guid, master_id, alter_id, kind, voucher_type, voucher_number, voucher_date,
       party_ledger, party_gstin, place_of_supply, vehicle, salesman_raw, reference, taxable, grand_total, is_cancelled,
       state, problems, not_linked, goods_hash, lines_loaded, data, missing_since, updated_at)
     -- Postgres checks the would-be-inserted row too, so it never says 'accepted'
     -- (that needs a person); an accepted voucher only ever arrives as an update.
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,CASE WHEN $18 = 'accepted' THEN 'held' ELSE $18 END,$19,$20,$21,TRUE,$22,NULL,NOW())
     ON CONFLICT (tenant_id, guid) DO UPDATE SET
       master_id = EXCLUDED.master_id, alter_id = EXCLUDED.alter_id, kind = EXCLUDED.kind, voucher_type = EXCLUDED.voucher_type,
       voucher_number = EXCLUDED.voucher_number, voucher_date = EXCLUDED.voucher_date, party_ledger = EXCLUDED.party_ledger,
       party_gstin = EXCLUDED.party_gstin, place_of_supply = EXCLUDED.place_of_supply, vehicle = EXCLUDED.vehicle,
       salesman_raw = EXCLUDED.salesman_raw, reference = EXCLUDED.reference, taxable = EXCLUDED.taxable,
       grand_total = EXCLUDED.grand_total, is_cancelled = EXCLUDED.is_cancelled, state = $18,
       problems = EXCLUDED.problems, not_linked = EXCLUDED.not_linked, goods_hash = EXCLUDED.goods_hash,
       lines_loaded = TRUE, data = EXCLUDED.data, missing_since = NULL, deleted_in_tally_at = NULL, updated_at = NOW()
     RETURNING id`,
    [
      company.id, v.guid, v.masterId, v.alterId, type?.kind ?? type?.proposed_kind ?? null, v.type, v.number, v.date,
      v.party, v.partyGstin || null, v.placeOfSupply || null, v.vehicle || null, v.salesmanRaw || null, v.reference || null,
      Math.round(Math.abs(taxable) * 100) / 100, party ? Math.abs(party.amount) : null, v.isCancelled,
      state, JSON.stringify(result.problems), JSON.stringify(missingLinks), goodsHash(v), JSON.stringify(storedData(v)),
    ]
  );
  await replaceLines(row.id, v);
  return { id: Number(row.id), state, missingLinks };
}

/** The voucher's lines, one row per godown allocation, replacing what was stored. */
async function replaceLines(voucherId, v) {
  await sql('DELETE FROM tally_voucher_lines WHERE voucher_id = $1', [voucherId]);
  const lines = v.lines.flatMap((l) => (l.batches.length ? l.batches : [{ godown: null, destGodown: null, qty: l.qty, amount: l.amount }])
    .map((b, i) => [voucherId, l.lineNo, i + 1, l.direction || '', l.item, b.qty, l.unit, l.rate, b.amount, l.hsn || null, l.gstRate, b.godown || null, b.destGodown && b.destGodown !== b.godown ? b.destGodown : null]));
  if (lines.length) {
    const cols = 13;
    await sql(
      `INSERT INTO tally_voucher_lines (voucher_id, line_no, batch_no, direction, tally_item, qty, unit, rate, amount, hsn, gst_rate, godown, dest_godown)
       VALUES ${lines.map((_, i) => `(${Array.from({ length: cols }, (__, j) => `$${i * cols + j + 1}`).join(',')})`).join(',')}`,
      lines.flat()
    );
  }
}

// A watched ID that Tally no longer has: flag only, a person confirms the delete.
async function flagNotFound(parsed, companies) {
  const notFound = parsed.flatMap((p) => p.notFound);
  if (!notFound.length) return 0;
  const flagged = await sql(
    `UPDATE tally_vouchers SET missing_since = COALESCE(missing_since, NOW())
      WHERE master_id = ANY($1::bigint[]) AND company_id = ANY($2::bigint[]) AND deleted_in_tally_at IS NULL RETURNING id`,
    [notFound, companies.map((c) => c.id)]
  );
  return flagged.length;
}

/**
 * vouchers: { companyGuid, replies: [xml…] } — Tally replies to by-ID requests
 * (or one Day Book reply). Envelope failures reject the whole push (422) and
 * nothing is stored; otherwise every voucher is checked and stored.
 */
export async function pushVouchers(sourceId, body) {
  const source = await loadSource(sourceId);
  const replies = Array.isArray(body.replies) ? body.replies : body.xml ? [body.xml] : [];
  if (!replies.length) throw fail(400, 'No Tally replies in this push.');
  const parsed = replies.map((xml) => parseVouchers(xml));
  for (const p of parsed) {
    const problem = checkEnvelope(p, { businessGstin: source.gstin });
    if (problem) throw fail(422, problem);
  }
  const companies = await companiesOf(sourceId);
  const counts = { ok: 0, held: 0, newlyHeld: 0, ignored: 0, accepted: 0, stale: 0, skipped: 0, notLinkedItems: 0, notFound: 0, changedAfterLoading: 0 };
  const proposals = { n: 0 };
  const typeCache = new Map();
  const typesFor = async (company) => {
    if (!typeCache.has(company.id)) typeCache.set(company.id, await typesOf(company.id));
    return typeCache.get(company.id);
  };
  const touched = new Map();
  const parties = new Set();
  const links = await linkedNames();
  let drafts;

  for (const v of parsed.flatMap((p) => p.vouchers)) {
    // A voucher's GUID starts with its company's GUID.
    const company = companies.find((c) => v.guid.startsWith(`${c.guid}-`));
    if (!company) throw fail(422, `Voucher ${v.number} (${v.type}) is from a Tally company this app does not know yet. Send hello first.`);
    const types = await typesFor(company);
    let type = types.get(v.type);
    if (!type) {
      const kind = proposeKind({ name: v.type, parent: null });
      [type] = await sql(
        `INSERT INTO tally_voucher_types (company_id, name, proposed_kind, number_prefix) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, company_id, name) DO UPDATE SET updated_at = NOW()
         RETURNING id, name, parent, proposed_kind, kind, number_prefix, confirmed_at`,
        [company.id, v.type, kind, numberPrefix(v.number)]
      );
      types.set(v.type, type);
      proposals.n += 1;
    }
    if ((type.kind ?? type.proposed_kind) === 'ignore') { counts.skipped += 1; continue; }
    if (type.number_prefix == null) {
      await sql('UPDATE tally_voucher_types SET number_prefix = $2 WHERE id = $1 AND number_prefix IS NULL', [type.id, numberPrefix(v.number)]);
      type.number_prefix = numberPrefix(v.number);
    }

    const [previous] = await sql('SELECT id, alter_id, state, problems, decided_by_user_id, goods_hash FROM tally_vouchers WHERE guid = $1 FOR UPDATE', [v.guid]);
    const { result, others } = await checkVoucher(v, {
      source, company, type,
      storedAlterId: previous?.state === 'history' ? null : previous?.alter_id != null ? Number(previous.alter_id) : null,
    });
    // The same copy again: the goods are known, but its IRN may have come since.
    if (result.state === 'stale') { counts.stale += 1; await fillEinvoice(company.id, v); continue; }
    const stored = await storeVoucher(company, type, v, result, previous, links);
    parties.add(v.party);
    counts[stored.state] = (counts[stored.state] || 0) + 1;
    if (drafts === undefined) drafts = await loadSettings();
    await syncTallyDraft(stored.id, drafts);
    // Other goods on a sale already loaded in the app: a person looks (Tally → To review).
    if (previous?.goods_hash && previous.goods_hash !== goodsHash(v)) counts.changedAfterLoading += await loadedBefore(stored.id);
    if (stored.state === 'held' && previous?.state !== 'held') counts.newlyHeld += 1;
    counts.notLinkedItems += stored.missingLinks.items.length;
    if (others.length) {
      // V6: the other copy holds too, until a person says which is real.
      await sql(
        `UPDATE tally_vouchers SET state = 'held', problems = problems || $2::jsonb, updated_at = NOW()
          WHERE id = ANY($1::bigint[]) AND state IN ('ok', 'accepted', 'held') AND NOT problems @> '[{"code":"V6"}]'`,
        [others.map((o) => o.id), JSON.stringify([{ code: 'V6', level: 'hold', message: `Number ${v.number} is also used by another voucher in Tally: check which one is real.` }])]
      );
    }
    const t = touched.get(company.id) || { company, alterId: 0, masterId: 0 };
    t.alterId = Math.max(t.alterId, v.alterId || 0);
    t.masterId = Math.max(t.masterId, v.masterId || 0);
    touched.set(company.id, t);
  }

  counts.notFound = await flagNotFound(parsed, companies);
  // Customers and products these bills name for the first time, when they are certain.
  await autoAdd({ parties: [...parties], items: itemsOf(parsed) });
  // New numbers on a linked party's invoices join its customer.
  await addPartyPhones([...parties]);
  // ponytail: 20 held sales a push; a count or a move lets them through at the next push, or Try again.
  await retryHeld(20);
  for (const { company, alterId, masterId } of touched.values()) {
    await sql(
      `UPDATE tally_companies SET alter_id_cursor = GREATEST(alter_id_cursor, $2), last_master_id = GREATEST(last_master_id, $3), updated_at = NOW() WHERE id = $1`,
      [company.id, alterId, masterId]
    );
  }
  await sql('UPDATE tally_sync_sources SET last_push_at = NOW(), last_seen_at = NOW(), last_error = NULL WHERE id = $1', [sourceId]);
  await noteNewDecisions({ held: counts.newlyHeld, proposals: proposals.n, changedAfterLoading: counts.changedAfterLoading });
  return { counts, companies: await cursorsFor(sourceId) };
}

/**
 * lines: { replies: [xml…] } — header-only vouchers fetched again by ID, for
 * their item lines, or stored ones for their e-invoice details (backfillList).
 * Fills in lines and the stored copy only:
 * no checks, no holds, no notifications, and nothing a person decided
 * changes. A voucher that already has its lines keeps them, so a replay or
 * an edit that arrived through the day loop meanwhile wins.
 */
export async function pushLines(sourceId, body) {
  const source = await loadSource(sourceId);
  const replies = Array.isArray(body.replies) ? body.replies : [];
  if (!replies.length) throw fail(400, 'No Tally replies in this push.');
  const parsed = replies.map((xml) => parseVouchers(xml));
  for (const p of parsed) {
    const problem = checkEnvelope(p, { businessGstin: source.gstin });
    if (problem) throw fail(422, problem);
  }
  const companies = await companiesOf(sourceId);
  const counts = { filled: 0, einvoices: 0, skipped: 0, notFound: 0 };
  const parties = new Set();
  const filled = [];
  let drafts;
  for (const v of parsed.flatMap((p) => p.vouchers)) {
    const company = companies.find((c) => v.guid.startsWith(`${c.guid}-`));
    const taxable = Math.round(Math.abs(v.lines.reduce((sum, l) => sum + (l.amount || 0), 0)) * 100) / 100;
    const party = v.ledgers.find((l) => l.isParty);
    const [row] = company ? await sql(
      // The year's import had headers only: fill in what it lacked (the salesman is how a salesperson sees their sales).
      `UPDATE tally_vouchers SET lines_loaded = TRUE, data = $3, goods_hash = $4,
              taxable = $5, grand_total = COALESCE($6, grand_total), salesman_raw = COALESCE(salesman_raw, $7),
              vehicle = COALESCE(vehicle, $8), reference = COALESCE(reference, $9), party_gstin = COALESCE(party_gstin, $10),
              place_of_supply = COALESCE(place_of_supply, $11), updated_at = NOW()
        WHERE company_id = $1 AND guid = $2 AND NOT lines_loaded RETURNING id`,
      [company.id, v.guid, JSON.stringify(storedData(v)), goodsHash(v), taxable, party ? Math.abs(party.amount) : null,
        v.salesmanRaw || null, v.vehicle || null, v.reference || null, v.partyGstin || null, v.placeOfSupply || null]
    ) : [];
    if (!row) { counts[company && await fillEinvoice(company.id, v) ? 'einvoices' : 'skipped'] += 1; continue; }
    parties.add(v.party);
    filled.push(v);
    await replaceLines(row.id, v);
    if (drafts === undefined) drafts = await loadSettings();
    await syncTallyDraft(row.id, drafts);
    counts.filled += 1;
  }
  counts.notFound = await flagNotFound(parsed, companies);
  await autoAdd({ parties: [...parties], items: itemsOf([{ vouchers: filled }]) });
  await addPartyPhones([...parties]);
  // ponytail: 20 held sales a push; a count or a move lets them through at the next push, or Try again.
  await retryHeld(20);
  await sql('UPDATE tally_sync_sources SET last_seen_at = NOW(), last_error = NULL WHERE id = $1', [sourceId]);
  return { counts, companies: await cursorsFor(sourceId) };
}

/**
 * items: { companyGuid, altMstId, xml } — Tally's item list (name, stock group,
 * unit, closing), sent at start-up when Tally's masters changed. Stored for
 * people to link (Tally → Products); nothing else changes.
 */
export async function pushItems(sourceId, body) {
  await loadSource(sourceId);
  const company = (await companiesOf(sourceId)).find((c) => c.guid === body.companyGuid);
  if (!company?.confirmed_at) throw fail(422, 'Item list from a Tally company that is not confirmed yet.');
  const parsed = parseItems(body.xml);
  if (parsed.error) throw fail(422, parsed.error);
  // An empty list would mark every item gone: Tally answered oddly, try again tomorrow.
  if (!parsed.items.length) throw fail(422, 'Tally sent an empty item list.');
  const counts = await storeItems(company.id, parsed.items, Number(body.altMstId) || null);
  // Bills often come before the list that says what their new item is.
  await autoAdd();
  await sql('UPDATE tally_sync_sources SET last_seen_at = NOW(), last_error = NULL WHERE id = $1', [sourceId]);
  return { counts, companies: await cursorsFor(sourceId) };
}

/**
 * stock: { companyGuid, readId, event, … } — a stock read a manager asked for.
 *   start  { altVchId }: the script begins (only a read still waiting can start).
 *   lines  { replies: [{ item, xml }] }: per item, Tally's per-godown closing (Batch collection).
 *   done | stopped  { altVchId, itemsRead, skipped, note }: the end; a finished read
 *     puts its negative balances on the count-later list.
 */
export async function pushStock(sourceId, body) {
  await loadSource(sourceId);
  const company = (await companiesOf(sourceId)).find((c) => c.guid === body.companyGuid);
  if (!company?.confirmed_at) throw fail(422, 'Stock read from a Tally company that is not confirmed yet.');
  const readId = Number(body.readId);
  const [read] = await sql('SELECT id, status FROM tally_stock_reads WHERE id = $1 FOR UPDATE', [readId]);
  if (!read) throw fail(404, 'No such stock read.');
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  if (body.event === 'start') {
    if (read.status !== 'requested') throw fail(409, 'This stock read is not waiting to start.');
    await sql(`UPDATE tally_stock_reads SET status = 'reading', started_at = NOW(), alt_vch_before = $2 WHERE id = $1`, [readId, num(body.altVchId)]);
  } else if (read.status !== 'reading') {
    throw fail(409, 'This stock read is not running.');
  } else if (body.event === 'lines') {
    const rows = (Array.isArray(body.replies) ? body.replies : [])
      .flatMap((r) => parseBatches(r?.xml).map((b) => ({ item: String(r.item ?? ''), ...b })))
      .filter((r) => r.item);
    if (rows.length) {
      await sql(
        `INSERT INTO tally_stock_lines (read_id, tally_item, godown, qty, unit)
         SELECT $1, x.item, x.godown, x.qty, x.unit FROM unnest($2::text[], $3::text[], $4::numeric[], $5::text[]) AS x(item, godown, qty, unit)
         ON CONFLICT (read_id, tally_item, godown) DO UPDATE SET qty = EXCLUDED.qty, unit = EXCLUDED.unit`,
        [readId, rows.map((r) => r.item), rows.map((r) => r.godown), rows.map((r) => r.qty), rows.map((r) => r.unit || null)]
      );
    }
  } else if (body.event === 'done' || body.event === 'stopped') {
    await sql(
      `UPDATE tally_stock_reads SET status = $2, finished_at = NOW(), alt_vch_after = $3, items_read = $4, skipped = $5::text[], note = $6 WHERE id = $1`,
      [readId, body.event, num(body.altVchId), num(body.itemsRead) ?? 0,
        (Array.isArray(body.skipped) ? body.skipped : []).map(String).slice(0, 1000), body.note ? String(body.note).slice(0, 500) : null]
    );
    if (body.event === 'done') await refreshCountLater(readId);
  } else {
    throw fail(400, `Unknown stock read event "${body.event}".`);
  }
  await sql('UPDATE tally_sync_sources SET last_seen_at = NOW(), last_error = NULL WHERE id = $1', [sourceId]);
  return { ok: true, companies: await cursorsFor(sourceId) };
}

/**
 * After a person confirms a company or a series, the vouchers it held are
 * checked again from their stored copy (Tally sends no new copy until an edit).
 * A series confirmed as 'ignore' sets its held vouchers to ignored.
 */
export async function recheckHeld(companyId, { userId = null, voucherType = null } = {}) {
  const [company] = await sql(
    `SELECT c.id, c.name, c.guid, c.fy_start::text, c.fy_end::text, c.confirmed_at, b.state_code
       FROM tally_companies c JOIN tally_sync_sources s ON s.id = c.source_id JOIN stock_businesses b ON b.id = s.business_id
      WHERE c.id = $1`,
    [companyId]
  );
  if (!company) return { ok: 0, held: 0, ignored: 0 };
  const types = await typesOf(company.id);
  const rows = await sql(
    `SELECT id, voucher_type, state, problems, decided_by_user_id, data FROM tally_vouchers
      WHERE company_id = $1 AND state = 'held' AND ($2::text IS NULL OR voucher_type = $2) ORDER BY id FOR UPDATE`,
    [company.id, voucherType]
  );
  const counts = { ok: 0, held: 0, ignored: 0, accepted: 0 };
  for (const row of rows) {
    const type = types.get(row.voucher_type);
    if (type?.kind === 'ignore') {
      await sql(
        `UPDATE tally_vouchers SET state = 'ignored', kind = NULL, decided_by_user_id = $2, decided_at = NOW(),
           decision_note = $3, updated_at = NOW() WHERE id = $1`,
        [row.id, userId, `Series "${type.name}" confirmed as not synced.`]
      );
      counts.ignored += 1;
      continue;
    }
    const { result } = await checkVoucher(row.data, { source: company, company, type });
    const state = nextState({ state: row.state, problems: row.problems, decidedBy: row.decided_by_user_id }, result);
    await sql(
      'UPDATE tally_vouchers SET state = $2, problems = $3, kind = $4, updated_at = NOW() WHERE id = $1',
      [row.id, state, JSON.stringify(result.problems), type?.kind ?? type?.proposed_kind ?? null]
    );
    if (state !== 'held') await syncTallyDraft(row.id);
    counts[state] = (counts[state] || 0) + 1;
  }
  return counts;
}

/**
 * rollcall: { companyGuid, fromMasterId, xml } — the startup header scan (GUID,
 * MasterID, AlterID of every voucher with MasterID >= fromMasterId or AlterID >
 * the cursor). Stored vouchers from fromMasterId up that Tally no longer has are
 * flagged missing (a person confirms a delete); the reply lists MasterIDs the
 * script must fetch because Tally has a newer copy or the app has none.
 */
export async function rollcall(sourceId, body) {
  const source = await loadSource(sourceId);
  const parsed = parseVouchers(body.xml || '');
  const problem = checkEnvelope(parsed, { businessGstin: source.gstin });
  if (problem) throw fail(422, problem);
  const [company] = await sql('SELECT id, guid FROM tally_companies WHERE source_id = $1 AND guid = $2', [sourceId, body.companyGuid]);
  if (!company) throw fail(422, 'Unknown Tally company: send hello first.');
  // The scan was asked for every MasterID from here up; below it, absence means nothing.
  const fromMasterId = Number(body.fromMasterId) > 0 ? Number(body.fromMasterId) : null;
  const types = await typesOf(company.id);
  const inTally = new Map(parsed.vouchers.filter((v) => v.guid.startsWith(`${company.guid}-`)).map((v) => [v.guid, v]));
  const stored = fromMasterId == null ? [] : await sql(
    'SELECT guid FROM tally_vouchers WHERE company_id = $1 AND deleted_in_tally_at IS NULL AND master_id >= $2',
    [company.id, fromMasterId]
  );
  const gone = stored.filter((s) => !inTally.has(s.guid)).map((s) => s.guid);
  if (gone.length) await sql('UPDATE tally_vouchers SET missing_since = COALESCE(missing_since, NOW()) WHERE company_id = $1 AND guid = ANY($2::text[])', [company.id, gone]);
  const present = stored.filter((s) => inTally.has(s.guid)).map((s) => s.guid);
  if (present.length) await sql('UPDATE tally_vouchers SET missing_since = NULL WHERE company_id = $1 AND guid = ANY($2::text[]) AND missing_since IS NOT NULL', [company.id, present]);
  // Newer in Tally than here, at any date (edits a month later are common), or
  // not here at all: the script fetches these by ID, newest first. History
  // headers (no lines) count as not here only once Tally edits them.
  const known = new Map((await sql(
    'SELECT guid, alter_id FROM tally_vouchers WHERE company_id = $1 AND guid = ANY($2::text[])',
    [company.id, [...inTally.keys()]]
  )).map((r) => [r.guid, Number(r.alter_id)]));
  const refetch = [...inTally.values()]
    .filter((v) => PUSH_KINDS.has(types.get(v.type)?.kind ?? types.get(v.type)?.proposed_kind ?? proposeKind({ name: v.type })))
    .filter((v) => !known.has(v.guid) || known.get(v.guid) < (v.alterId || 0))
    .map((v) => v.masterId)
    .filter(Boolean)
    .sort((a, b) => b - a)
    .slice(0, REFETCH_LIMIT);
  await sql('UPDATE tally_sync_sources SET last_seen_at = NOW() WHERE id = $1', [sourceId]);
  return { missing: gone.length, refetch, fromMasterId, companies: await cursorsFor(sourceId) };
}

/** error: the script reports a Tally problem (timeout, company not open) to show on the Tally page. */
export async function reportError(sourceId, body) {
  await loadSource(sourceId);
  const message = String(body.message || '').slice(0, 500) || 'Unknown error';
  await sql(
    `UPDATE tally_sync_sources SET last_error = $2, last_error_at = NOW(), last_seen_at = NOW(),
       company_open = CASE WHEN $3 THEN FALSE ELSE company_open END WHERE id = $1`,
    [sourceId, message, body.companyOpen === false]
  );
  return { ok: true };
}
