// What in Tally waits for a person: the badge on the Tally menu, the "holding
// up bills" lists and the hourly alert all read it from here, so they agree.
// Names nobody has linked yet that hold up no bill are not in it.
import { sql } from './db.js';
import { loadSettings } from './tally-drafts.js';
import { stuckThings } from './tally-attention.mjs';

const LIVE = "o.approval_status NOT IN ('draft', 'rejected') AND o.status <> 'cancelled'";

/** A sale (v) since the start day ($1) that no truck has taken yet. */
const NOT_SENT = `v.kind = 'sale' AND NOT v.is_cancelled AND v.deleted_in_tally_at IS NULL
  AND v.lines_loaded AND v.voucher_date >= $1::date
  AND NOT EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.tally_voucher_id = v.id AND ${LIVE} AND o.created_by IS DISTINCT FROM 'tally-issue')`;
/** Of those, the ones that could load at a godown switched on in the app. */
export const LOADABLE = `v.state IN ('ok', 'accepted', 'history') AND ${NOT_SENT}`;
export const AT_LOADING = `JOIN tally_voucher_lines l ON l.voucher_id = v.id
  JOIN tally_links g ON g.kind = 'godown' AND g.tally_name = l.godown AND g.meta->>'role' = 'stock'
  JOIN stock_locations s ON s.id = g.target_id AND s.loads_in_app AND s.is_active`;

/** A dispatch (o) whose Tally sale (v) changed after it was sent. */
export const CHANGED = `o.tally_goods_hash IS NOT NULL AND ${LIVE}
  AND (o.tally_goods_hash <> v.goods_hash OR v.deleted_in_tally_at IS NOT NULL OR v.is_cancelled)`;
/** A Tally purchase entered at a godown that follows Tally (a), changed in Tally since. */
export const ARRIVAL_CHANGED = `a.created_by = 'tally-issue' AND a.status <> 'cancelled' AND a.tally_goods_hash IS NOT NULL
  AND (a.tally_goods_hash <> v.goods_hash OR v.deleted_in_tally_at IS NOT NULL OR v.is_cancelled)`;

/**
 * Tally sales that should be in To load and are not: held by a check, a line
 * with no app product, or a quantity the app cannot hold (loadRow in
 * lib/tally-drafts.mjs: only stone takes a fraction). Oldest first.
 * ponytail: godowns that follow Tally list theirs under To review → Not enough stock; add them here once one does.
 */
export async function stuckBills(settings) {
  if (!settings) return [];
  const rows = await sql(
    `SELECT v.id, v.voucher_number AS number, v.voucher_date::text AS date, v.party_name AS party, v.received_at AS since, v.state = 'held' AS held,
            COALESCE(ARRAY_AGG(DISTINCT l.tally_item) FILTER (WHERE i.id IS NULL), '{}') AS items,
            COALESCE(ARRAY_AGG(DISTINCT l.tally_item) FILTER (WHERE i.id IS NOT NULL AND (l.qty <= 0
              OR (i.unit_of_measure IS DISTINCT FROM 'sqft' AND l.qty <> TRUNC(l.qty)))), '{}') AS part_qty
       FROM tally_vouchers v ${AT_LOADING}
       LEFT JOIN tally_links ik ON ik.kind = 'item' AND ik.tally_name = l.tally_item
       LEFT JOIN stock_items i ON i.id = ik.target_id AND i.is_active
      WHERE v.state IN ('ok', 'accepted', 'history', 'held') AND ${NOT_SENT}
      GROUP BY v.id
     HAVING v.state = 'held' OR BOOL_OR(i.id IS NULL) OR BOOL_OR(l.qty <= 0 OR (i.unit_of_measure IS DISTINCT FROM 'sqft' AND l.qty <> TRUNC(l.qty)))
      ORDER BY v.voucher_date, v.id`,
    [settings.loadFrom]
  );
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}

/**
 * Parties with bills in To load and no app customer yet. One with neither a
 * phone nor an earlier dispatch is left out: Customers has nothing to propose
 * for it, so the loader names the customer on the Load sheet.
 */
const partiesToLink = () => sql(
  `SELECT v.party_ledger AS name, COUNT(*)::int AS bills, MIN(v.received_at) AS since
     FROM stock_outbound_shipments d JOIN tally_vouchers v ON v.id = d.tally_voucher_id
    WHERE d.approval_status = 'draft' AND d.status = 'draft'
      AND NOT EXISTS (SELECT 1 FROM tally_links k WHERE k.kind = 'party' AND k.tally_name = v.party_ledger)
      AND (v.data->'phones'->'valid'->>0 IS NOT NULL
        OR EXISTS (SELECT 1 FROM stock_outbound_shipments o JOIN tally_vouchers p ON p.id = o.tally_voucher_id
                    WHERE p.party_ledger = v.party_ledger AND o.customer_id IS NOT NULL AND ${LIVE}))
    GROUP BY 1`
);

/** Products, quantities and customers holding bills up (stuckThings). */
export async function tallyStuck() {
  const [bills, parties] = await Promise.all([loadSettings().then(stuckBills), partiesToLink()]);
  return stuckThings(bills, parties);
}

/**
 * How many Tally decisions wait for a person: the badge. Another firm's books
 * opened on the Tally PC register as a new company with all its series; while
 * they send no bills nothing waits for them, so they are not counted.
 */
export async function tallyAttention() {
  const [[row], stuck] = await Promise.all([
    sql(`SELECT ((SELECT COUNT(*) FROM tally_vouchers WHERE state = 'held')
               + (SELECT COUNT(*) FROM tally_companies c WHERE c.confirmed_at IS NULL
                    AND EXISTS (SELECT 1 FROM tally_vouchers v WHERE v.company_id = c.id))
               + (SELECT COUNT(*) FROM tally_voucher_types t JOIN tally_companies c ON c.id = t.company_id
                   WHERE t.confirmed_at IS NULL AND c.confirmed_at IS NOT NULL)
               + (SELECT COUNT(*) FROM stock_outbound_shipments o JOIN tally_vouchers v ON v.id = o.tally_voucher_id WHERE ${CHANGED})
               + (SELECT COUNT(*) FROM stock_inbound_shipments a JOIN tally_vouchers v ON v.id = a.tally_voucher_id WHERE ${ARRIVAL_CHANGED}))::int AS n`),
    tallyStuck(),
  ]);
  return row.n + stuck.length;
}

/** To load bills dated more than two days back: { n, oldest: '07 Dec' }. */
export async function lateToLoad(today) {
  const [row] = await sql(
    `SELECT COUNT(*)::int AS n, TO_CHAR(MIN(v.voucher_date), 'DD Mon') AS oldest
       FROM stock_outbound_shipments o JOIN tally_vouchers v ON v.id = o.tally_voucher_id
      WHERE o.approval_status = 'draft' AND o.status = 'draft' AND v.voucher_date < $1::date - 2`,
    [today]
  );
  return row;
}
