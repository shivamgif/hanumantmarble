// A linked Tally party's numbers, added to its app customer (stock_customers.phones).
// One Tally party is one customer; the numbers on its invoices are that
// customer's. A number on two parties is left out (a person decides, from
// "Shared numbers"), and so are our own staff's numbers. Numbers are only
// ever added, never removed, and `phone` (the main number) is never changed.
import { sql } from './db.js';
import { PHONE_KEY } from './stock-customer-match.mjs';

// ponytail: each call scans every sale's phones (~20k invoices a year) to find shared numbers; keep a phone→party table if it gets slow.
const PARTY_PHONES = `
  lp AS (
    SELECT DISTINCT v.party_ledger AS ledger, ${PHONE_KEY('p.phone')} AS k
      FROM tally_vouchers v,
           jsonb_array_elements_text(CASE WHEN jsonb_typeof(v.data->'phones'->'valid') = 'array' THEN v.data->'phones'->'valid' ELSE '[]'::jsonb END) AS p(phone)
     WHERE v.kind = 'sale' AND v.deleted_in_tally_at IS NULL AND COALESCE(v.party_ledger, '') <> ''),
  shared AS (SELECT k FROM lp GROUP BY k HAVING COUNT(*) > 1),
  staff AS (SELECT ${PHONE_KEY('phone')} AS k FROM stock_app_users WHERE phone ~ '\\d')`;

// Per linked customer, the numbers it lacks (`$1`: only these parties, or all).
const WANT = `${PARTY_PHONES},
  want AS (
    SELECT c.id, ARRAY_AGG(DISTINCT lp.k ORDER BY lp.k) AS ks
      FROM lp
      JOIN tally_links pk ON pk.kind = 'party' AND pk.tally_name = lp.ledger
      JOIN stock_customers c ON c.id = pk.target_id
     WHERE lp.k ~ '^[6-9][0-9]{9}$'
       AND lp.k NOT IN (SELECT k FROM shared) AND lp.k NOT IN (SELECT k FROM staff)
       AND lp.k <> COALESCE(${PHONE_KEY('c.phone')}, '') AND NOT lp.k = ANY(c.phones)
       AND ($1::text[] IS NULL OR lp.ledger = ANY($1::text[]))
     GROUP BY c.id)`;

/** How many linked customers would gain numbers, and how many numbers. */
export async function partyPhonesToAdd() {
  const [row] = await sql(`WITH ${WANT} SELECT COUNT(*)::int AS customers, COALESCE(SUM(cardinality(ks)), 0)::int AS numbers FROM want`, [null]);
  return row;
}

/** Adds the numbers; `ledgers`: only these Tally parties (a push, a link), else every linked party. */
export async function addPartyPhones(ledgers = null) {
  const list = ledgers ? [...new Set(ledgers)].filter(Boolean) : null;
  if (list && !list.length) return { customers: 0, numbers: 0 };
  const rows = await sql(
    `WITH ${WANT}
     UPDATE stock_customers c SET phones = c.phones || w.ks, updated_at = NOW()
       FROM want w WHERE c.id = w.id
     RETURNING cardinality(w.ks) AS n`,
    [list]
  );
  return { customers: rows.length, numbers: rows.reduce((s, r) => s + Number(r.n), 0) };
}

/** Numbers on more than one Tally party: kept off every customer. */
export async function sharedNumbers() {
  return sql(
    `WITH ${PARTY_PHONES}
     SELECT lp.k AS phone, ARRAY_AGG(lp.ledger ORDER BY lp.ledger) AS ledgers,
            ARRAY_AGG(c.name ORDER BY lp.ledger) FILTER (WHERE c.id IS NOT NULL) AS customers,
            lp.k IN (SELECT k FROM staff) AS staff
       FROM lp
       LEFT JOIN tally_links pk ON pk.kind = 'party' AND pk.tally_name = lp.ledger
       LEFT JOIN stock_customers c ON c.id = pk.target_id
      WHERE lp.k IN (SELECT k FROM shared) AND lp.k ~ '^[6-9][0-9]{9}$'
      GROUP BY lp.k ORDER BY COUNT(*) DESC, lp.k`
  );
}
