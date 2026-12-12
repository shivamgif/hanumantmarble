// Phase 4B: a Tally sale at a godown that follows Tally leaves its stock on
// sync, as an approved dispatch (created_by 'tally-issue'); a Tally purchase
// there enters it, as an approved arrival (same marker). Runs inside the
// request's transaction; each issue in its own savepoint, so a godown short of
// stock moves nothing and the push goes on (the sale is listed under "Not
// enough stock in the app" until a count or a move lets it through).
// Lock order: the Tally voucher (locked by the caller) → stock_items ascending → godown rows.
import { sql, withTransaction } from './db.js';
import { generateReference } from './stock-workflow.js';
import { lockItems, moveStock, stockLocation } from './location-stock.js';
import { isPieceSale } from './stock-piece-balance.js';

/** Godowns following Tally: Map(location id → { start: 'YYYY-MM-DD', openingAt }) (lib/tally-drafts.mjs followsBill). */
export async function followingGodowns() {
  const rows = await sql(`SELECT id, tally_start_date::text AS start, tally_opening_at AS opening_at FROM stock_locations
                           WHERE tally_start_date IS NOT NULL AND is_active AND NOT loads_in_app`);
  return new Map(rows.map((r) => [Number(r.id), { start: r.start, openingAt: r.opening_at }]));
}

/** followsBill in SQL, for v (tally_vouchers) and loc (stock_locations). */
export const FOLLOWS_BILL = `CASE WHEN loc.tally_opening_at IS NOT NULL THEN v.received_at > loc.tally_opening_at
  ELSE v.voucher_date >= loc.tally_start_date END`;

/** Move form-shaped rows out of (sign -1) or into (sign 1) a godown, each logged. */
export async function moveRows(rows, location, sign, movement) {
  const ids = [...new Set(rows.map((r) => Number(r.itemId)))].sort((a, b) => a - b);
  await lockItems(ids);
  const items = new Map((await sql('SELECT id, sku, unit_of_measure, pieces_per_box FROM stock_items WHERE id = ANY($1::bigint[])', [ids]))
    .map((i) => [Number(i.id), i]));
  let n = 0;
  for (const row of rows) {
    const item = items.get(Number(row.itemId));
    const pieces = isPieceSale(row.sellUnit, item.pieces_per_box);
    const go = (qty, suffix, opts = {}) => qty > 0 && moveStock({ item, location, qty: sign * qty, pieces, ...opts, movement: movement(`${++n}-${suffix}`, row) });
    if (row.itemCategory === 'stone') await go(Number(row.qtySqft), 'S');
    else if (row.itemCategory === 'bag') await go(Number(row.qtyBags), 'W');
    else {
      await go(Number(row.loadedWholeQty), 'W');
      await go(Number(row.loadedBrokenQty), 'B', { broken: true });
    }
  }
}

/**
 * Issue a sale's part at a following godown. voucher: the locked row from
 * syncTallyDraft. → 'issued', 'short' (not enough stock: nothing moved) or 'done' (already issued).
 */
export async function issuePart(voucher, step, insertLines) {
  try {
    return await withTransaction(async () => {
      const [made] = await sql(
        `INSERT INTO stock_outbound_shipments (shipment_number, customer_id, salesperson_user_id, invoice_number, approval_status, status,
           dispatch_date, created_by, source_location_id, tally_voucher_id, tally_goods_hash, approved_at, notes)
         VALUES ($1, $2, $3, $4, 'approved', 'dispatched', $5::date, 'tally-issue', $6, $7, $8, NOW(), 'From Tally: left the godown on sync')
         ON CONFLICT (tenant_id, tally_voucher_id, source_location_id) WHERE created_by = 'tally-issue' AND status <> 'cancelled' DO NOTHING
         RETURNING id, shipment_number`,
        [generateReference('DSP'), voucher.customer_id, voucher.salesperson_user_id, voucher.voucher_number, voucher.voucher_date,
          step.locationId, voucher.id, voucher.goods_hash]
      );
      if (!made) return 'done';
      await insertLines(made.id, step.rows);
      const location = await stockLocation(step.locationId);
      await moveRows(step.rows, location, -1, (suffix) => ({
        number: `MOV-${made.shipment_number}-${suffix}`, type: 'sale_issue', sourceType: 'tally_sale', sourceId: made.id,
        reference: voucher.voucher_number, notes: `Tally sale ${voucher.voucher_number}`, createdBy: 'tally-issue',
      }));
      return 'issued';
    });
  } catch (error) {
    if (error.statusCode === 409) return 'short';
    throw error;
  }
}

/** A Tally purchase's rows as arrival lines: quantity and cost as an app purchase records them. */
export async function insertArrivalLines(shipmentId, rows) {
  for (const r of rows) {
    const stone = r.itemCategory === 'stone';
    // ponytail: pieces bought singly are moved but not costed, and a broken piece saves as a piece (both rare on purchases).
    const qty = stone ? r.qtySqft : r.itemCategory === 'bag' ? r.qtyBags : r.sellUnit === 'piece' ? 0 : r.loadedWholeQty + r.loadedBrokenQty;
    await sql(
      `INSERT INTO stock_inbound_shipment_items (inbound_shipment_id, item_id, ordered_qty, received_whole_qty, received_broken_qty,
         unit_cost, landed_cost, total_cost, received_qty_sqft, cost_per_sqft, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10)`,
      [shipmentId, r.itemId, stone ? 0 : qty, stone ? 0 : r.itemCategory === 'bag' ? r.qtyBags : r.sellUnit === 'piece' ? 0 : r.loadedWholeQty,
        r.itemCategory === 'tile' && r.sellUnit !== 'piece' ? r.loadedBrokenQty : 0, r.ratePerUnit, Math.round(qty * r.ratePerUnit * 100) / 100,
        stone ? r.qtySqft : 0, stone ? r.ratePerUnit : null, r.sellUnit === 'piece' ? `${r.loadedWholeQty + r.loadedBrokenQty} pieces` : null]
    );
  }
  // Totals as an app purchase keeps them: boxes without bags, and the value without GST (Tally's rates).
  await sql(
    `UPDATE stock_inbound_shipments a SET grand_total = t.value, total_whole_qty = t.whole, total_broken_qty = t.broken
       FROM (SELECT COALESCE(SUM(l.total_cost), 0) AS value,
                    COALESCE(SUM(l.received_whole_qty) FILTER (WHERE i.unit_of_measure NOT IN ('bag', 'sqft')), 0) AS whole,
                    COALESCE(SUM(l.received_broken_qty) FILTER (WHERE i.unit_of_measure NOT IN ('bag', 'sqft')), 0) AS broken
               FROM stock_inbound_shipment_items l JOIN stock_items i ON i.id = l.item_id WHERE l.inbound_shipment_id = $1) t
      WHERE a.id = $1`,
    [shipmentId]
  );
}

/**
 * Enter a Tally purchase's part at a godown that follows Tally: an approved,
 * received arrival (created_by 'tally-issue') and its stock in, at Tally's rate
 * without GST. No books posting and no rate update: Tally keeps the books.
 * → 'issued' or 'done' (already entered).
 */
export async function receivePart(voucher, step) {
  return withTransaction(async () => {
    const [made] = await sql(
      `INSERT INTO stock_inbound_shipments (shipment_number, supplier_id, invoice_number, invoice_date, arrival_date, received_date,
         approval_status, status, created_by, destination_location_id, tally_voucher_id, tally_goods_hash, approved_at, notes)
       VALUES ($1, $2, $3, $4::date, $4::date, NOW(), 'approved', 'received', 'tally-issue', $5, $6, $7, NOW(), $8)
       ON CONFLICT (tenant_id, tally_voucher_id, destination_location_id) WHERE created_by = 'tally-issue' AND status <> 'cancelled' DO NOTHING
       RETURNING id, shipment_number`,
      [generateReference('PUR'), voucher.supplier_id, voucher.voucher_number, voucher.voucher_date, step.locationId, voucher.id,
        voucher.goods_hash, `From Tally: entered on sync. Supplier in Tally: ${voucher.party_ledger || '-'}`]
    );
    if (!made) return 'done';
    await insertArrivalLines(made.id, step.rows);
    await moveRows(step.rows, await stockLocation(step.locationId), 1, (suffix, row) => ({
      number: `MOV-${made.shipment_number}-${suffix}`, type: 'purchase_receive', sourceType: 'inbound_shipment', sourceId: made.id,
      reference: voucher.voucher_number, notes: `Tally purchase ${voucher.voucher_number}`, createdBy: 'tally-issue', unitCost: row.ratePerUnit,
    }));
    return 'issued';
  });
}
