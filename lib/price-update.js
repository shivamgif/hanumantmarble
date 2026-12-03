// The price list follows what goods cost: after a purchase changes, its items
// are re-priced from their latest approved bill. Rules in lib/price-list.mjs.
import { sql } from '@/lib/db';
import { PURCHASE_GST_SQL, saleGstRate } from '@/lib/gst-invoice.mjs';
import { purchaseNoteItems } from '@/lib/notes.mjs';
import { isDoubtfulRate, markUp } from '@/lib/price-list.mjs';
import { approverUserIds, notifyUsers } from '@/lib/stock-workflow';

/** Re-price a purchase's items. Does nothing for a company without tenants.settings.markup. */
export async function updateRatesFromPurchase(shipmentId) {
  const [tenant] = await sql("SELECT settings->'markup' AS markup FROM tenants WHERE id = app_tenant()");
  if (!tenant?.markup) return;

  // Each item's latest approved bill, by bill date: approving an old one late changes nothing.
  const items = await sql(
    `SELECT DISTINCT ON (i.id) i.id, i.name, i.list_rate, i.min_rate, x.id AS line_id, x.inbound_shipment_id AS shipment_id, ${PURCHASE_GST_SQL} AS purchase_gst
     FROM stock_items i
     JOIN stock_inbound_shipment_items x ON x.item_id = i.id AND x.total_cost > 0
     JOIN stock_inbound_shipments s ON s.id = x.inbound_shipment_id AND s.approval_status = 'approved'
     WHERE NOT i.rates_locked AND i.id IN (SELECT item_id FROM stock_inbound_shipment_items WHERE inbound_shipment_id = $1)
     ORDER BY i.id, COALESCE(s.invoice_date, s.arrival_date::date) DESC, s.id DESC, x.id DESC`,
    [shipmentId]
  );
  if (!items.length) return;

  // Whole bills: a shipment discount is shared across every line on it.
  const lines = await sql(
    `SELECT x.*, i.sku, i.name, i.unit_of_measure,
            s.discount_amount AS ship_discount, s.fuel_cost_percent, s.handling_cost_percent, s.gst_percent
     FROM stock_inbound_shipment_items x
     JOIN stock_inbound_shipments s ON s.id = x.inbound_shipment_id
     JOIN stock_items i ON i.id = x.item_id
     WHERE x.inbound_shipment_id = ANY($1::bigint[]) ORDER BY x.id`,
    [[...new Set(items.map((item) => item.shipment_id))]]
  );
  const costs = new Map();
  for (const id of new Set(lines.map((line) => line.inbound_shipment_id))) {
    const bill = lines.filter((line) => line.inbound_shipment_id === id);
    const shipment = { ...bill[0], discount_amount: bill[0].ship_discount };
    purchaseNoteItems({ shipment, items: bill, claimItc: true }).forEach((row, i) => costs.set(String(bill[i].id), row.ratePerUnit));
  }

  const doubtful = [];
  for (const item of items) {
    const next = markUp(costs.get(String(item.line_id)), saleGstRate(item.purchase_gst), tenant.markup);
    if (!next || (Number(item.list_rate) === next.list && Number(item.min_rate) === next.min)) continue;
    if (isDoubtfulRate(item.list_rate, next.list)) {
      // Said once, about the purchase that caused it.
      if (Number(item.shipment_id) === Number(shipmentId)) doubtful.push(`${item.name}: ₹${Number(item.list_rate)} would become ₹${next.list}`);
      continue;
    }
    await sql('UPDATE stock_items SET list_rate = $2, min_rate = $3, updated_at = NOW() WHERE id = $1', [item.id, next.list, next.min]);
  }
  if (doubtful.length) {
    await notifyUsers({
      userIds: await approverUserIds(),
      messageText: `Selling rate kept, check the purchase price. ${doubtful.slice(0, 3).join('; ')}${doubtful.length > 3 ? `; and ${doubtful.length - 3} more` : ''}.`,
      sourceTable: 'stock_inbound_shipments',
      sourceId: shipmentId,
      createdBy: 'system',
    });
  }
}
