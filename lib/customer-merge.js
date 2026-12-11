// Merges duplicate customers into one, inside the request's transaction:
// every reference moves to the kept customer, its blank fields are filled from
// the duplicates, their numbers join its `phones`, then the duplicates are
// deleted. Returns what an undo needs (the rows before, and which row pointed
// where), for the audit log. scripts/merge-customers.mjs does the same from a
// reviewed plan file.
import { sql } from './db.js';
import { PHONE_KEY } from './stock-customer-match.mjs';

// Every table with a foreign key to stock_customers (NO ACTION, so the final DELETE fails if one is missed).
const REFS = ['stock_outbound_shipments', 'stock_inbound_shipments', 'stock_sales_invoices', 'stock_sales_orders',
  'stock_customer_acknowledgements', 'acc_ledgers', 'acc_notes'];
const FILL = ['company_name', 'phone', 'whatsapp_phone', 'email', 'billing_address', 'shipping_address', 'gst_number', 'notes'];

/** groups: [{ keep, merge: [id] }]. Throws { statusCode: 409 } when a group can't be merged safely. */
export async function mergeCustomers(groups) {
  const dup = groups.flatMap((g) => g.merge.map(Number));
  const keep = groups.flatMap((g) => g.merge.map(() => Number(g.keep)));
  const all = [...new Set([...dup, ...keep])];
  if (new Set(dup).size !== dup.length || dup.some((id) => keep.includes(id))) throw Object.assign(new Error('A customer is in two merges.'), { statusCode: 409 });

  const before = await sql('SELECT * FROM stock_customers WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE', [all]);
  if (before.length !== all.length) throw Object.assign(new Error('A customer to merge is gone: reload the list.'), { statusCode: 409 });
  // Accounts keep one ledger per customer and business: two to join would need a person.
  const [clash] = await sql(
    `SELECT m.keep FROM unnest($1::bigint[], $2::bigint[]) AS m(dup, keep)
       JOIN acc_ledgers a ON a.customer_id IN (m.dup, m.keep)
      GROUP BY m.keep, a.business_id HAVING COUNT(DISTINCT a.customer_id) > 1 LIMIT 1`,
    [dup, keep]
  );
  if (clash) {
    const name = before.find((c) => Number(c.id) === Number(clash.keep))?.name;
    throw Object.assign(new Error(`${name} and an entry to merge each have an accounts ledger: merge them by hand.`), { statusCode: 409 });
  }

  const refs = {};
  for (const t of REFS) {
    refs[t] = await sql(`SELECT id, customer_id FROM ${t} WHERE customer_id = ANY($1::bigint[]) ORDER BY id`, [dup]);
  }
  const links = await sql(`SELECT tally_name, target_id FROM tally_links WHERE kind = 'party' AND target_id = ANY($1::bigint[])`, [dup]);

  const map = 'unnest($1::bigint[], $2::bigint[]) AS m(dup, keep)';
  const firstNonBlank = (c) => `(ARRAY_AGG(d.${c} ORDER BY d.id) FILTER (WHERE NULLIF(trim(d.${c}), '') IS NOT NULL))[1] AS ${c}`;
  await sql(
    `UPDATE stock_customers k SET
       ${FILL.map((c) => `${c} = COALESCE(NULLIF(trim(k.${c}), ''), s.${c})`).join(', ')},
       phones = ARRAY(SELECT DISTINCT x FROM unnest(k.phones || s.phones) AS x
                       WHERE x ~ '^[6-9][0-9]{9}$' AND x <> COALESCE(${PHONE_KEY('k.phone')}, '') ORDER BY x),
       updated_at = NOW()
     FROM (SELECT m.keep, ${FILL.map(firstNonBlank).join(', ')},
                  ARRAY_AGG(${PHONE_KEY('d.phone')}) FILTER (WHERE d.phone ~ '\\d') || COALESCE(ARRAY_AGG(p) FILTER (WHERE p IS NOT NULL), '{}') AS phones
             FROM ${map} JOIN stock_customers d ON d.id = m.dup LEFT JOIN LATERAL unnest(d.phones) AS p ON TRUE
            GROUP BY m.keep) s
     WHERE k.id = s.keep`,
    [dup, keep]
  );
  for (const t of REFS) await sql(`UPDATE ${t} x SET customer_id = m.keep FROM ${map} WHERE x.customer_id = m.dup`, [dup, keep]);
  await sql(`UPDATE tally_links x SET target_id = m.keep FROM ${map} WHERE x.kind = 'party' AND x.target_id = m.dup`, [dup, keep]);
  await sql('DELETE FROM stock_customers WHERE id = ANY($1::bigint[])', [dup]);
  return { customers: before, refs, links };
}
