// The rewritten list queries must return exactly what the plain ones did.
//
//   npm run check:stock-queries
//
// `before` below is each query as it was; `after` is what the app runs, imported.
// Both run over made-up rows in temporary tables, which hide the real ones, and
// everything is rolled back: no real row is read or written.
import assert from 'node:assert/strict';
import { Client } from '@neondatabase/serverless';
import { PURCHASE_GST_SQL } from '../lib/gst-invoice.mjs';
import { invoiceDayExpr, invoiceDayJoinedExpr, itemLookupCtes, lastTallySaleCte } from '../lib/stock-analytics-sql.mjs';
import { NOT_SENT, stuckBillsSql } from '../lib/tally-attention.mjs';
import { DIVISION_GAPS_SQL, UNLINKED_NAMES_SQL } from '../lib/tally-links.mjs';

// one(n): 1..n at random. Few names and ids, so every join has hits, misses and repeats.
const one = (n) => `(1 + FLOOR(random() * ${n}))::int`;
const maybe = (chance, value) => `(CASE WHEN random() < ${chance} THEN ${value} END)`;
const pick = (...values) => `(ARRAY[${values.map((v) => `'${v}'`).join(',')}])[${one(values.length)}]`;

const TABLES = {
  stock_divisions: `SELECT id::bigint, 'Division ' || id AS name FROM generate_series(1, 4) id`,
  stock_app_users: `SELECT id::bigint, 'Seller ' || id AS name FROM generate_series(1, 6) id`,
  stock_user_divisions: `SELECT DISTINCT ${one(6)}::bigint AS user_id, ${one(4)}::bigint AS division_id FROM generate_series(1, 10)`,
  stock_locations: `SELECT id::bigint, id <> 5 AS is_active, id <> 4 AS loads_in_app FROM generate_series(1, 5) id`,
  stock_items: `SELECT id::bigint, ${maybe(0.9, `${one(4)}::bigint`)} AS division_id, random() < 0.8 AS is_active, ${pick('box', 'bag', 'sqft')} AS unit_of_measure FROM generate_series(1, 60) id`,
  stock_location_stock: `SELECT i::bigint AS item_id, l::bigint AS location_id, ${one(50)} AS whole_qty, ${one(4)} AS piece_remainder, ${one(3)} AS broken_qty, 0 AS broken_piece_remainder, ${one(900)}::numeric / 7 AS sqft
                           FROM generate_series(1, 60) i, generate_series(1, 5) l WHERE random() < 0.4`,
  stock_inbound_shipments: `SELECT id::bigint, ${maybe(0.8, `(ARRAY[0, 5, 18])[${one(3)}]::numeric`)} AS gst_percent FROM generate_series(1, 40) id`,
  stock_inbound_shipment_items: `SELECT id::bigint, ${one(50)}::bigint AS item_id, ${one(40)}::bigint AS inbound_shipment_id, ${maybe(0.5, pick('6x4', '8x4'))} AS slab_size_label,
                                        ${maybe(0.5, pick('6907', '6802'))} AS hsn_code, ${maybe(0.5, `${one(900)}::numeric`)} AS cost_per_sqm FROM generate_series(1, 250) id`,
  stock_sales_invoices: `SELECT id::bigint, DATE '2026-01-01' + ${one(300)} AS invoice_date FROM generate_series(1, 20) id`,
  // Names 1-40 / 1-7 / 1-6 are linked below; higher ones are not. A link may have no target.
  tally_links: `SELECT 'item' AS kind, 'ITEM ' || n AS tally_name, ${maybe(0.9, `${one(60)}::bigint`)} AS target_id, '{}'::jsonb AS meta FROM generate_series(1, 40) n
                UNION ALL SELECT 'godown', 'GODOWN ' || n, ${maybe(0.9, `${one(5)}::bigint`)}, jsonb_build_object('role', CASE WHEN n = 7 THEN 'display' ELSE 'stock' END) FROM generate_series(1, 7) n
                UNION ALL SELECT 'salesman', 'MAN ' || n, ${maybe(0.9, `${one(6)}::bigint`)}, '{}'::jsonb FROM generate_series(1, 6) n
                UNION ALL SELECT 'salesman', 'ITEM 45', 1, '{}'::jsonb`,
  tally_vouchers: `SELECT id::bigint, ${pick('sale', 'sale', 'sale', 'credit_note', 'purchase')} AS kind, 'B-' || id AS voucher_number, CURRENT_DATE - ${one(500)} AS voucher_date, 'Party ' || ${one(30)} AS party_name,
                          NOW() - ${one(500)} * INTERVAL '1 hour' AS received_at, ${pick('ok', 'accepted', 'history', 'held', 'ignored')} AS state, random() < 0.2 AS is_cancelled, random() < 0.9 AS lines_loaded,
                          ${maybe(0.2, 'NOW()')} AS deleted_in_tally_at, ${maybe(0.8, `'MAN ' || ${one(9)}`)} AS salesman_raw FROM generate_series(1, 900) id`,
  tally_voucher_lines: `SELECT id::bigint, ${one(950)}::bigint AS voucher_id, ${maybe(0.95, `'ITEM ' || ${one(46)}`)} AS tally_item, ${maybe(0.95, `'GODOWN ' || ${one(9)}`)} AS godown,
                               (ARRAY[0, 1, 2.5, 7, -1])[${one(5)}]::numeric AS qty FROM generate_series(1, 2000) id`,
  stock_outbound_shipments: `SELECT id::bigint, ${maybe(0.7, `${one(900)}::bigint`)} AS tally_voucher_id, ${maybe(0.4, `${one(20)}::bigint`)} AS sales_invoice_id, ${pick('approved', 'pending', 'draft', 'rejected')} AS approval_status,
                                    ${pick('dispatched', 'dispatched', 'cancelled')} AS status, ${maybe(0.8, pick('someone', 'tally-issue'))} AS created_by,
                                    TIMESTAMP '2026-01-01' + ${one(300)} * INTERVAL '1 day' + ${maybe(0.5, `INTERVAL '20 hours'`)} AS dispatch_date FROM generate_series(1, 400) id`,
};
// Lines always belong to a voucher in the app (foreign key), so the strays go.
const TIDY = `DELETE FROM pg_temp.tally_voucher_lines WHERE voucher_id NOT IN (SELECT id FROM pg_temp.tally_vouchers)`;

const latest = (column) => `(SELECT isi.${column} FROM stock_inbound_shipment_items isi
  WHERE isi.item_id = i.id AND isi.${column} IS NOT NULL ORDER BY isi.id DESC LIMIT 1) AS ${column}`;
const unlinked = (column, kind) => `COUNT(DISTINCT ${column}) FILTER (WHERE NOT EXISTS (SELECT 1 FROM tally_links k WHERE k.kind = '${kind}' AND k.tally_name = ${column}))::int`;

const CASES = {
  'last Tally sale per product': {
    before: `SELECT k.target_id AS item_id, MAX(v.voucher_date) AS last_day
               FROM tally_voucher_lines l JOIN tally_vouchers v ON v.id = l.voucher_id
               JOIN tally_links k ON k.kind = 'item' AND k.tally_name = l.tally_item
               JOIN tally_links g ON g.kind = 'godown' AND g.tally_name = l.godown AND g.meta->>'role' = 'stock' AND g.target_id IS NOT NULL
              WHERE v.kind = 'sale' AND NOT v.is_cancelled AND v.deleted_in_tally_at IS NULL
              GROUP BY k.target_id`,
    after: `WITH ${lastTallySaleCte()} SELECT * FROM last_tally_sale`,
  },
  'latest purchase details and stock by godown': {
    before: `SELECT i.id, ${latest('slab_size_label')}, ${latest('hsn_code')}, ${latest('cost_per_sqm')}, ${PURCHASE_GST_SQL} AS purchase_gst,
                    (SELECT json_object_agg(ls.location_id, json_build_array(ls.whole_qty, ls.piece_remainder, ls.broken_qty, ls.broken_piece_remainder, ls.sqft))
                       FROM stock_location_stock ls WHERE ls.item_id = i.id)::jsonb AS by_location
               FROM stock_items i`,
    after: `WITH ${itemLookupCtes}
            SELECT i.id, bought.last_slab_size_label AS slab_size_label, bought.hsn_code, bought.cost_per_sqm, bought.purchase_gst, held.by_location::jsonb AS by_location
              FROM stock_items i LEFT JOIN bought ON bought.item_id = i.id LEFT JOIN held ON held.item_id = i.id`,
  },
  'bills held up before To load': {
    params: ['2020-01-01'],
    before: `SELECT v.id, v.voucher_number AS number, v.voucher_date::text AS date, v.party_name AS party, v.received_at AS since, v.state = 'held' AS held,
                    COALESCE(ARRAY_AGG(DISTINCT l.tally_item) FILTER (WHERE i.id IS NULL), '{}') AS items,
                    COALESCE(ARRAY_AGG(DISTINCT l.tally_item) FILTER (WHERE i.id IS NOT NULL AND (l.qty <= 0
                      OR (i.unit_of_measure IS DISTINCT FROM 'sqft' AND l.qty <> TRUNC(l.qty)))), '{}') AS part_qty
               FROM tally_vouchers v JOIN tally_voucher_lines l ON l.voucher_id = v.id
               JOIN tally_links g ON g.kind = 'godown' AND g.tally_name = l.godown AND g.meta->>'role' = 'stock'
               JOIN stock_locations s ON s.id = g.target_id AND s.loads_in_app AND s.is_active
               LEFT JOIN tally_links ik ON ik.kind = 'item' AND ik.tally_name = l.tally_item
               LEFT JOIN stock_items i ON i.id = ik.target_id AND i.is_active
              WHERE v.state IN ('ok', 'accepted', 'history', 'held') AND ${NOT_SENT}
              GROUP BY v.id
             HAVING v.state = 'held' OR BOOL_OR(i.id IS NULL) OR BOOL_OR(l.qty <= 0 OR (i.unit_of_measure IS DISTINCT FROM 'sqft' AND l.qty <> TRUNC(l.qty)))
              ORDER BY v.voucher_date, v.id`,
    after: stuckBillsSql,
    ordered: true,
  },
  'Tally names nobody linked': {
    before: `SELECT ${unlinked('l.tally_item', 'item')} AS items, ${unlinked('l.godown', 'godown')} AS godowns, ${unlinked('v.salesman_raw', 'salesman')} AS salesmen
               FROM tally_vouchers v LEFT JOIN tally_voucher_lines l ON l.voucher_id = v.id`,
    after: `SELECT ${UNLINKED_NAMES_SQL}`,
  },
  'sellers missing a division': {
    before: `SELECT u.id AS user_id, u.name, d.id AS division_id, d.name AS division, COUNT(*)::int AS lines
               FROM tally_voucher_lines l
               JOIN tally_vouchers v ON v.id = l.voucher_id AND v.kind = 'sale' AND v.voucher_date >= CURRENT_DATE - 365
               JOIN tally_links s ON s.kind = 'salesman' AND s.tally_name = v.salesman_raw
               JOIN tally_links k ON k.kind = 'item' AND k.tally_name = l.tally_item
               JOIN stock_items i ON i.id = k.target_id
               JOIN stock_divisions d ON d.id = i.division_id
               JOIN stock_app_users u ON u.id = s.target_id
              WHERE NOT EXISTS (SELECT 1 FROM stock_user_divisions ud WHERE ud.user_id = u.id AND ud.division_id = d.id)
              GROUP BY u.id, u.name, d.id, d.name ORDER BY lines DESC`,
    after: DIVISION_GAPS_SQL,
  },
  'the day a dispatch was billed': {
    before: `SELECT sos.id, (${invoiceDayExpr('sos')})::text AS day FROM stock_outbound_shipments sos`,
    after: `SELECT sos.id, (${invoiceDayJoinedExpr('sos', 'tv', 'si')})::text AS day FROM stock_outbound_shipments sos
              LEFT JOIN stock_sales_invoices si ON si.id = sos.sales_invoice_id LEFT JOIN tally_vouchers tv ON tv.id = sos.tally_voucher_id`,
  },
};

const client = new Client(process.env.DATABASE_URL);
await client.connect();
try {
  await client.query('BEGIN');
  for (const seed of [0.1, 0.5, 0.9]) {
    // One trip for the lot. The key is what lets the old GROUP BY v.id stand.
    await client.query([
      `SELECT setseed(${seed})`,
      ...Object.entries(TABLES).flatMap(([name, rows]) => [`DROP TABLE IF EXISTS pg_temp.${name}`, `CREATE TEMP TABLE ${name} AS ${rows}`]),
      'ALTER TABLE pg_temp.tally_vouchers ADD PRIMARY KEY (id)',
      TIDY,
    ].join(';\n'));
    for (const [name, { before, after, params, ordered }] of Object.entries(CASES)) {
      const run = async (text) => {
        const rows = (await client.query(text, params)).rows.map((row) => JSON.stringify(row));
        return ordered ? rows : rows.sort();
      };
      const was = await run(before);
      assert.ok(was.length > 0 && !/^\{("\w+":0,?)+\}$/.test(was[0]), `${name}: the made-up rows must give it something to find`);
      assert.deepEqual(await run(after), was, `${name} (seed ${seed})`);
      console.log(`ok  ${name}: ${was.length} rows match (seed ${seed})`);
    }
  }
} finally {
  await client.query('ROLLBACK');
  await client.end();
}
