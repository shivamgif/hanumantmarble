// Merging a duplicate product into the one kept (Admin hub → Duplicates).
// Asked for by one approver, applied when another approves
// (PATCH /api/stock/change-requests/[id]); the rules are lib/product-merge.mjs.
//
// Applying: every godown balance of the dropped product is added to the kept
// one (moveStock, no movement row: the dropped product's own movements are
// moved across with the rest of its history), then its dispatch and purchase
// lines, stock lots, movements and Tally links point at the kept product, and
// the itemId inside invoices, purchase orders and notes too (what was printed
// stays). The dropped product is made inactive and kept for the record.
import { sql, withTransaction } from './db.js';
import { describeQty } from './location-stock.mjs';
import { lockItems, moveStock } from './location-stock.js';
import { mergeAmounts, mergeRefusal, piecesIntoBox } from './product-merge.mjs';
import { loadSettings, syncTallyDraft } from './tally-drafts.js';

const fail = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode });

const ITEM_COLUMNS = `i.id, i.sku, i.name, i.grade, i.finish, i.unit_of_measure, i.pieces_per_box, i.is_active,
  i.showroom_whole_qty, i.showroom_sqft, i.showroom_installed_whole_qty, i.showroom_installed_sqft,
  (SELECT t.unit_label FROM stock_types t WHERE t.id = i.type_id) AS unit_label`;

async function items(ids) {
  const rows = await sql(`SELECT ${ITEM_COLUMNS} FROM stock_items i WHERE i.id = ANY($1::bigint[])`, [ids]);
  return ids.map((id) => rows.find((row) => Number(row.id) === Number(id)) || null);
}

/** Open counts, moves or merges that name either product: those finish first. */
async function openRequestAbout(ids, exceptId = 0) {
  const [row] = await sql(
    `SELECT request_number FROM stock_change_requests r
      WHERE r.status IN ('pending', 'reviewed') AND r.id <> $2
        AND (EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.requested_changes->'lines') = 'array' THEN r.requested_changes->'lines' ELSE '[]'::jsonb END) l
                      WHERE (l->>'itemId')::bigint = ANY($1::bigint[]))
             OR (r.requested_changes->>'keepId')::bigint = ANY($1::bigint[])
             OR (r.requested_changes->>'dropId')::bigint = ANY($1::bigint[])
             OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.requested_changes->'merges') = 'array' THEN r.requested_changes->'merges' ELSE '[]'::jsonb END) m
                         WHERE (m->>'keepId')::bigint = ANY($1::bigint[]) OR (m->>'dropId')::bigint = ANY($1::bigint[])))
      LIMIT 1`,
    [ids, exceptId]
  );
  return row?.request_number || null;
}

/** Why the merge cannot be asked for or applied now, or null. */
export async function mergeProblem(keepId, dropId, exceptRequestId = 0) {
  const [keep, drop] = await items([keepId, dropId]);
  const refusal = mergeRefusal(keep, drop);
  if (refusal) return refusal;
  const open = await openRequestAbout([keepId, dropId], exceptRequestId);
  if (open) return `${open} about one of these products is still waiting: approve or reject it first.`;
  // Pieces into boxes: any line or movement of the piece product would be read
  // as boxes once moved across. Only open To load items are allowed: they are rebuilt.
  if (piecesIntoBox(keep, drop)) {
    const [used] = await sql(
      `SELECT EXISTS (SELECT 1 FROM stock_movements WHERE item_id = $1)
           OR EXISTS (SELECT 1 FROM stock_inbound_shipment_items WHERE item_id = $1)
           OR EXISTS (SELECT 1 FROM stock_inventory_lots WHERE item_id = $1)
           OR EXISTS (SELECT 1 FROM stock_outbound_shipment_items x JOIN stock_outbound_shipments o ON o.id = x.outbound_shipment_id
                       WHERE x.item_id = $1 AND NOT (o.status = 'draft' AND o.approval_status = 'draft' AND o.tally_voucher_id IS NOT NULL))
           OR EXISTS (SELECT 1 FROM stock_sales_invoices s, jsonb_array_elements(CASE WHEN jsonb_typeof(s.items) = 'array' THEN s.items ELSE '[]'::jsonb END) e
                       WHERE e->>'itemId' = $1::text)
           OR EXISTS (SELECT 1 FROM stock_purchase_orders s, jsonb_array_elements(CASE WHEN jsonb_typeof(s.items) = 'array' THEN s.items ELSE '[]'::jsonb END) e
                       WHERE e->>'itemId' = $1::text)
           OR EXISTS (SELECT 1 FROM acc_notes s, jsonb_array_elements(CASE WHEN jsonb_typeof(s.items) = 'array' THEN s.items ELSE '[]'::jsonb END) e
                       WHERE e->>'itemId' = $1::text) AS used`,
      [dropId]
    );
    if (used?.used) return `${drop.name} #${drop.id} is counted in pieces and already has dispatches, arrivals or bills of its own: they would read as boxes. Merge it by hand.`;
  }
  const [sheet] = await sql(
    `SELECT s.sheet_number FROM stock_count_sheets s JOIN stock_count_sheet_lines l ON l.sheet_id = s.id
      WHERE s.status = 'open' AND l.item_id = ANY($1::bigint[]) LIMIT 1`,
    [[keepId, dropId]]
  );
  return sheet ? `Count sheet ${sheet.sheet_number} has a count for one of these products: submit or cancel it first.` : null;
}

/** What each product holds and has been used for, for the merge dialog and the approver. */
export async function mergeSummary(ids) {
  const found = (await items(ids)).filter(Boolean);
  const stock = await sql(
    `SELECT ls.*, l.name AS location_name FROM stock_location_stock ls JOIN stock_locations l ON l.id = ls.location_id
      WHERE ls.item_id = ANY($1::bigint[]) ORDER BY l.name`,
    [ids]
  );
  const counts = await sql(
    `SELECT i.id,
       (SELECT count(*) FROM stock_outbound_shipment_items x WHERE x.item_id = i.id)::int AS dispatch_lines,
       (SELECT count(*) FROM stock_inbound_shipment_items x WHERE x.item_id = i.id)::int AS purchase_lines,
       (SELECT count(*) FROM stock_movements x WHERE x.item_id = i.id)::int AS movements,
       (SELECT count(*) FROM tally_links x WHERE x.kind = 'item' AND x.target_id = i.id)::int AS tally_links,
       (SELECT max(x.created_at) FROM stock_movements x WHERE x.item_id = i.id) AS last_moved
     FROM stock_items i WHERE i.id = ANY($1::bigint[])`,
    [ids]
  );
  return found.map((item) => ({
    ...counts.find((row) => Number(row.id) === Number(item.id)),
    id: Number(item.id), sku: item.sku, name: item.name, grade: item.grade, finish: item.finish,
    stock: stock.filter((row) => Number(row.item_id) === Number(item.id)).flatMap((row) => {
      const moves = mergeAmounts(item, row);
      return moves.length ? [{ location: row.location_name, qty: moves.map((move) => describeQty(item, move.qty, move)).join(' + ') }] : [];
    }),
  }));
}

/** Rewrite itemId inside a JSONB items array (invoices, purchase orders, notes), keeping its type. */
const RELINK_JSON = (table) => `
  UPDATE ${table} SET items = (
    SELECT jsonb_agg(CASE WHEN e->>'itemId' = $1::text
      THEN jsonb_set(e, '{itemId}', CASE WHEN jsonb_typeof(e->'itemId') = 'string' THEN to_jsonb($2::text) ELSE to_jsonb($2::bigint) END)
      ELSE e END ORDER BY n)
    FROM jsonb_array_elements(items) WITH ORDINALITY AS x(e, n))
  WHERE jsonb_typeof(items) = 'array' AND EXISTS (SELECT 1 FROM jsonb_array_elements(items) e WHERE e->>'itemId' = $1::text)`;

/** One pair: drop goes into keep. Throws a message with statusCode on refusal. */
async function mergePair(keepId, dropId, requestId) {
  await lockItems([keepId, dropId]);
  const problem = await mergeProblem(keepId, dropId, requestId);
  if (problem) throw fail(problem);
  const [keep, drop] = await items([keepId, dropId]);

  const balances = await sql(
    `SELECT ls.*, l.name FROM stock_location_stock ls JOIN stock_locations l ON l.id = ls.location_id WHERE ls.item_id = $1 ORDER BY ls.location_id FOR UPDATE OF ls`,
    [dropId]
  );
  for (const balance of balances) {
    const location = { id: balance.location_id, name: balance.name };
    for (const move of mergeAmounts(drop, balance)) {
      await moveStock({ item: drop, location, ...move, qty: -move.qty });
      await moveStock({ item: keep, location, ...move });
    }
  }
  await sql('DELETE FROM stock_location_stock WHERE item_id = $1', [dropId]);

  for (const table of ['stock_outbound_shipment_items', 'stock_inbound_shipment_items', 'stock_inventory_lots']) {
    await sql(`UPDATE ${table} SET item_id = $2 WHERE item_id = $1`, [dropId, keepId]);
  }
  // Movements from before stock per godown carry no godown, and a changed movement must name one:
  // they were all at the default godown (the 3b cut-over put every box there), so they say so as they move.
  await sql(
    `UPDATE stock_movements SET item_id = $2,
            location_id = COALESCE(location_id, (SELECT id FROM stock_locations WHERE is_stock_default LIMIT 1))
      WHERE item_id = $1`,
    [dropId, keepId]
  );
  await sql(`UPDATE tally_links SET target_id = $2 WHERE kind = 'item' AND target_id = $1`, [dropId, keepId]);
  for (const table of ['stock_sales_invoices', 'stock_purchase_orders', 'acc_notes']) {
    await sql(RELINK_JSON(table), [dropId, keepId]);
  }
  await sql('UPDATE stock_items SET is_active = false, updated_at = NOW() WHERE id = $1', [dropId]);
  return balances.length;
}

/** Open To load items that now carry a kept product, rebuilt: a leftover that was only the twin's name goes. */
async function resyncToLoad(keepIds) {
  const ctx = await loadSettings();
  if (!ctx) return;
  const rows = await sql(
    `SELECT DISTINCT o.tally_voucher_id AS id FROM stock_outbound_shipments o JOIN stock_outbound_shipment_items x ON x.outbound_shipment_id = o.id
      WHERE o.status = 'draft' AND o.approval_status = 'draft' AND o.tally_voucher_id IS NOT NULL AND x.item_id = ANY($1::bigint[])`,
    [keepIds]
  );
  for (const { id } of rows) await syncTallyDraft(id, ctx);
}

/** Apply an approved merge (a change request row). Throws a message with statusCode on refusal. */
export async function applyMerge(row) {
  const { keepId, dropId } = row.requested_changes;
  const godowns = await mergePair(keepId, dropId, row.id);
  await resyncToLoad([keepId]);
  return { ...row.requested_changes, mergedAt: new Date().toISOString(), godowns };
}

/**
 * Apply an approved batch ({ merges: [{ keepId, dropId, … }] }): each pair in its own
 * savepoint, so a pair refused now (stock moved, a count opened) is skipped and named.
 */
export async function applyMerges(row) {
  const merges = [];
  for (const pair of row.requested_changes.merges) {
    try {
      await withTransaction(() => mergePair(pair.keepId, pair.dropId, row.id));
      merges.push({ ...pair, merged: true });
    } catch (error) {
      if (!error.statusCode) throw error;
      merges.push({ ...pair, merged: false, skipped: error.message });
    }
  }
  const done = merges.filter((m) => m.merged);
  if (done.length) await resyncToLoad(done.map((m) => m.keepId));
  return { ...row.requested_changes, merges, mergedAt: new Date().toISOString() };
}
