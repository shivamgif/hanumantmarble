// What in Tally waits for a person, in words. Pure; tested by
// lib/tally-attention.test.mjs. The database side is lib/tally-attention.js.

/** A dispatch (o) that counts. */
export const LIVE = "o.approval_status NOT IN ('draft', 'rejected') AND o.status <> 'cancelled'";

/** A sale (v) since the start day ($1) that no truck has taken yet. */
export const NOT_SENT = `v.kind = 'sale' AND NOT v.is_cancelled AND v.deleted_in_tally_at IS NULL
  AND v.lines_loaded AND v.voucher_date >= $1::date
  AND NOT EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.tally_voucher_id = v.id AND ${LIVE} AND o.created_by IS DISTINCT FROM 'tally-issue')`;

// stuckBills' rows (lib/tally-attention.js); $1 = the start day. Both halves are
// needed: the few unsent bills first (MATERIALIZED), then their own lines
// (LATERAL, OFFSET 0 keeps it a lookup per bill). Postgres misjudges the godown
// join, and either half alone is slower (MATERIALIZED alone took over a second).
export const stuckBillsSql = `WITH bills AS MATERIALIZED (
    SELECT v.id, v.voucher_number, v.voucher_date, v.party_name, v.received_at, v.state
      FROM tally_vouchers v
     WHERE v.state IN ('ok', 'accepted', 'history', 'held') AND ${NOT_SENT})
   SELECT v.id, v.voucher_number AS number, v.voucher_date::text AS date, v.party_name AS party, v.received_at AS since, v.state = 'held' AS held,
          COALESCE(ARRAY_AGG(DISTINCT l.tally_item) FILTER (WHERE i.id IS NULL), '{}') AS items,
          COALESCE(ARRAY_AGG(DISTINCT l.tally_item) FILTER (WHERE i.id IS NOT NULL AND (l.qty <= 0
            OR (i.unit_of_measure IS DISTINCT FROM 'sqft' AND l.qty <> TRUNC(l.qty)))), '{}') AS part_qty
     FROM bills v
     JOIN LATERAL (SELECT x.tally_item, x.godown, x.qty FROM tally_voucher_lines x WHERE x.voucher_id = v.id OFFSET 0) l ON TRUE
     JOIN tally_links g ON g.kind = 'godown' AND g.tally_name = l.godown AND g.meta->>'role' = 'stock'
     JOIN stock_locations s ON s.id = g.target_id AND s.loads_in_app AND s.is_active
     LEFT JOIN tally_links ik ON ik.kind = 'item' AND ik.tally_name = l.tally_item
     LEFT JOIN stock_items i ON i.id = ik.target_id AND i.is_active
    GROUP BY v.id, v.voucher_number, v.voucher_date, v.party_name, v.received_at, v.state
   HAVING v.state = 'held' OR BOOL_OR(i.id IS NULL) OR BOOL_OR(l.qty <= 0 OR (i.unit_of_measure IS DISTINCT FROM 'sqft' AND l.qty <> TRUNC(l.qty)))
    ORDER BY v.voucher_date, v.id`;

/**
 * What holds Tally bills up, one entry per thing to fix.
 * bills: stuckBills' rows; parties: [{ name, bills, since }] with no app customer yet.
 * → [{ kind: 'item' | 'qty' | 'party', name, bills, since }], the most bills first.
 */
export function stuckThings(bills, parties = []) {
  const things = new Map();
  const add = (kind, name, since) => {
    const key = `${kind}|${name}`;
    const thing = things.get(key) ?? { kind, name, bills: 0, since };
    thing.bills += 1;
    if (new Date(since) < new Date(thing.since)) thing.since = since;
    things.set(key, thing);
  };
  for (const bill of bills) {
    for (const name of bill.items) add('item', name, bill.since);
    for (const name of bill.part_qty) add('qty', name, bill.since);
  }
  return [...things.values(), ...parties.map((p) => ({ kind: 'party', ...p }))].sort((a, b) => b.bills - a.bills || a.name.localeCompare(b.name));
}

/** Things whose first waiting bill came in after the last alert: each is told once. */
export const newlyStuck = (things, lastAlertAt) => things.filter((t) => !lastAlertAt || new Date(t.since) > new Date(lastAlertAt));

const many = (n, one, more) => (n ? `${n} ${n === 1 ? one : more}` : '');

/** The alert for them, or '' when there is nothing to say. */
export function stuckMessage(things) {
  if (!things.length) return '';
  const n = (kind) => things.filter((t) => t.kind === kind).length;
  const what = [many(n('item'), 'product to link', 'products to link'), many(n('party'), 'customer to link', 'customers to link'), many(n('qty'), 'quantity to fix', 'quantities to fix')].filter(Boolean);
  const names = things.slice(0, 3).map((t) => t.name.replace(/\s+/g, ' ').trim()).join(', ');
  return `Tally bills are waiting: ${what.join(', ')} (${names}${things.length > 3 ? ` and ${things.length - 3} more` : ''}).`;
}
