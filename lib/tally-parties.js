// A Tally party's facts and its app customer: read and written by the
// Customers tab (a person decides) and lib/tally-auto.js (the strict rules do).
// Runs inside the caller's tenant transaction.
import { findOrCreateCustomer } from './stock-workflow.js';
import { sql } from './db.js';
import { phoneKey } from './stock-customer-match.mjs';
import { newCustomerFields } from './tally-customers.mjs';

const live = (v = '') => `${v}kind = 'sale' AND ${v}deleted_in_tally_at IS NULL AND COALESCE(${v}party_ledger, '') <> ''`;
const ARRAY = (e) => `CASE WHEN jsonb_typeof(${e}) = 'array' THEN ${e} ELSE '[]'::jsonb END`;

/** Every Tally ledger's facts (or only these ledgers'), as proposeParty reads them. */
export async function ledgerFacts(only = null) {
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

export async function customers(ids = null) {
  const rows = await sql(
    `SELECT id, name, phone, phones, gst_number, billing_address FROM stock_customers WHERE is_active ${ids ? 'AND id = ANY($1::bigint[])' : ''}`,
    ids ? [ids] : []
  );
  return rows.map((c) => ({ ...c, id: Number(c.id) }));
}

/** Map(phone → [customer]), every number of each customer. */
export function customersByPhone(all) {
  const byPhone = new Map();
  for (const c of all) {
    for (const k of new Set([phoneKey(c.phone), ...(c.phones || [])])) {
      if (/^[6-9]\d{9}$/.test(k)) byPhone.set(k, [...(byPhone.get(k) || []), c]);
    }
  }
  return byPhone;
}

// Fills what customers lack from Tally (ids[i] gets fields[i]); the SQL checks again that each field is still empty.
// A customer listed twice gets the first non-empty value for each field.
export async function fill(ids, fields) {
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

export const saveLink = (ledger, customerId, userId) => sql(
  `INSERT INTO tally_links (kind, tally_name, target_id, confirmed_by_user_id) VALUES ('party', $1, $2, $3)
   ON CONFLICT (tenant_id, kind, tally_name) DO UPDATE SET target_id = EXCLUDED.target_id,
     confirmed_by_user_id = EXCLUDED.confirmed_by_user_id, confirmed_at = NOW()`,
  [ledger, customerId, userId]
);

/**
 * One app customer for a party: the one saved under that name and phone, else a new one.
 * GSTIN and address come from Tally; fill() leaves a reused customer's own values alone.
 */
export async function makeCustomer(facts, name, phone) {
  const c = await findOrCreateCustomer(name, phone, { db: sql });
  const id = Number(c.customer_id);
  const { gstin, address } = newCustomerFields(facts);
  await fill([id], [{ gstin, address }]);
  return { id, name: c.customer_name };
}
