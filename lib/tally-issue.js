// Phase 4B: a Tally sale at a godown that follows Tally leaves its stock on
// sync, as an approved dispatch (created_by 'tally-issue'). Runs inside the
// request's transaction; each issue in its own savepoint, so a godown short of
// stock moves nothing and the push goes on (the sale is listed under "Not
// enough stock in the app" until a count or a move lets it through).
// Lock order: the Tally voucher (locked by the caller) → stock_items ascending → godown rows.
import { sql, withTransaction } from './db.js';
import { generateReference } from './stock-workflow.js';
import { lockItems, moveStock, stockLocation } from './location-stock.js';
import { isPieceSale } from './stock-piece-balance.js';

/** Godowns following Tally: Map(location id → start day 'YYYY-MM-DD'). */
export async function followingGodowns() {
  const rows = await sql(`SELECT id, tally_start_date::text AS start FROM stock_locations
                           WHERE tally_start_date IS NOT NULL AND is_active AND NOT loads_in_app`);
  return new Map(rows.map((r) => [Number(r.id), r.start]));
}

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
    const go = (qty, suffix, opts = {}) => qty > 0 && moveStock({ item, location, qty: sign * qty, pieces, ...opts, movement: movement(`${++n}-${suffix}`) });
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
