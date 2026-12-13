// Twin products from the bills (rules: lib/product-twins.mjs). Read-only.
import { sql } from './db.js';
import { twinEvidence, twinPairs } from './product-twins.mjs';

// Tally lines at godowns that load in the app, with the product each item links to.
// One sweep of the lines table: ~40 ms on 12-12 prod, where a join per bill took 2.4 s.
const TALLY_LINES = `
SELECT l.voucher_id::int AS vid, l.qty::float AS qty, ik.target_id::int AS a
  FROM tally_voucher_lines l
  JOIN tally_vouchers v ON v.id = l.voucher_id AND v.kind = 'sale'
  JOIN tally_links ik ON ik.kind = 'item' AND ik.tally_name = l.tally_item AND ik.target_id IS NOT NULL
 WHERE l.direction = ''
   AND l.godown IN (SELECT g.tally_name FROM tally_links g JOIN stock_locations loc ON loc.id = g.target_id AND loc.loads_in_app
                     WHERE g.kind = 'godown' AND g.meta->>'role' = 'stock')`;
// Lines of dispatches typed by hand for a Tally bill.
const HAND_LINES = `
SELECT o.tally_voucher_id::int AS vid, x.item_id::int AS b, COALESCE(NULLIF(x.loaded_whole_qty, 0), x.qty_sqft, 0)::float AS qty
  FROM stock_outbound_shipments o JOIN stock_outbound_shipment_items x ON x.outbound_shipment_id = o.id
 WHERE o.tally_voucher_id IS NOT NULL AND o.status <> 'cancelled' AND o.approval_status NOT IN ('draft', 'rejected')
   AND o.created_by IS DISTINCT FROM 'tally-issue' AND o.created_by IS DISTINCT FROM 'tally-sync'`;

/** → [{ keepId, dropId, bills, aBills, group, keep, drop }] with each side's stock and open To load items. */
export async function productTwins() {
  const evidence = twinEvidence(await sql(TALLY_LINES), await sql(HAND_LINES));
  const ids = [...new Set(evidence.flatMap((e) => [Number(e.a), Number(e.b)]))];
  const rows = ids.length ? await sql(
    `SELECT i.id::int, i.name, i.sku, i.unit_of_measure, i.pieces_per_box, i.is_active, i.created_at,
            (SELECT t.unit_label FROM stock_types t WHERE t.id = i.type_id) AS unit_label,
            i.finish, i.grade, i.thickness_mm::float AS thickness_mm, sz.label AS size, br.name AS brand,
            COALESCE(i.current_whole_qty, 0) + COALESCE(i.current_sqft, 0) AS stock,
            (SELECT count(DISTINCT o.id) FROM stock_outbound_shipment_items x JOIN stock_outbound_shipments o ON o.id = x.outbound_shipment_id
              WHERE x.item_id = i.id AND o.status = 'draft' AND o.approval_status = 'draft')::int AS to_load
       FROM stock_items i LEFT JOIN stock_sizes sz ON sz.id = i.size_id LEFT JOIN stock_brands br ON br.id = i.brand_id
      WHERE i.id = ANY($1::bigint[])`,
    [ids]
  ) : [];
  // Pairs already sent: a merge request still waiting names them.
  const asked = new Map((await sql(
    `SELECT r.request_number, (m->>'dropId')::int AS drop_id FROM stock_change_requests r,
            jsonb_array_elements(CASE WHEN jsonb_typeof(r.requested_changes->'merges') = 'array' THEN r.requested_changes->'merges'
                                      ELSE jsonb_build_array(r.requested_changes) END) m
      WHERE r.status IN ('pending', 'reviewed') AND r.requested_changes->>'merge' = 'true'`
  )).map((r) => [r.drop_id, r.request_number]));
  return twinPairs(evidence, new Map(rows.map((r) => [r.id, { ...r, stock: Number(r.stock) }])))
    .map((t) => ({ ...t, asked: asked.get(t.dropId) || asked.get(t.keepId) || null }));
}
