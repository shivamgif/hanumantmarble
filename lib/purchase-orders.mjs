// Orders to suppliers. Pure; tested by lib/purchase-orders.test.mjs.
export const itemKind = (item) => (item.unit_of_measure === 'sqft' ? 'stone' : item.unit_of_measure === 'bag' ? 'bag' : 'tile');
export const KIND_UNIT = { tile: 'boxes', bag: 'bags', stone: 'sqft' };
/** An order line's unit: counted goods in their own (pc, pcs, pac…), else the kind's. */
export const lineUnit = (item) => (item.kind === 'bag' && item.unit) || KIND_UNIT[item.kind];

/** The form's rows with `items` ({ itemId, qty }) added: what is already there keeps its typed quantity, unpicked rows go. */
export function addMissing(rows, items) {
  const kept = rows.filter((row) => row.itemId);
  const have = new Set(kept.map((row) => String(row.itemId)));
  return [...kept, ...items.filter((item) => !have.has(String(item.itemId)))];
}

/** The order's lines with what is still to come; `received`: [{ itemId, qty }] from its purchases. */
export function leftToReceive(items, received = []) {
  const got = new Map((received || []).map((row) => [Number(row.itemId), Number(row.qty) || 0]));
  return items
    .map((item) => ({ ...item, qty: Math.round((Number(item.qty) - (got.get(Number(item.itemId)) || 0)) * 1000) / 1000 }))
    .filter((item) => item.qty > 0);
}

/** 'cancelled' | 'received' | 'part' | 'ordered'. Closing an order by hand also makes it received. */
export function orderState(order) {
  if (['cancelled', 'received'].includes(order.status)) return order.status;
  if (!leftToReceive(order.items, order.received).length) return 'received';
  return (order.received || []).some((row) => Number(row.qty) > 0) ? 'part' : 'ordered';
}

/** The WhatsApp message a supplier gets. */
export const orderMessage = (order, company) => [
  `Order ${order.po_number} from ${company}`,
  ...order.items.map((item, i) => `${i + 1}. ${item.name} (${item.sku}): ${item.qty} ${lineUnit(item)}`),
  ...(order.notes ? [order.notes] : []),
].join('\n');
