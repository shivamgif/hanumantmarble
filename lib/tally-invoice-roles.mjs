// Who sees Tally's own invoices among the app's (Invoices page, the Tally
// invoice page). A salesperson sees only the sales whose Tally salesman tag is
// linked to them (Settings → Tally → Names), or whose dispatch is theirs.
export const TALLY_INVOICE_ROLES = ['admin', 'manager', 'read_only_admin', 'salesperson'];

/**
 * Where a dispatch's invoice opens: its Tally invoice when linked (the Tally
 * number is the true one) and the role sees Tally's, else the app invoice; null
 * when it has neither. Takes a row with tally_voucher_id / sales_invoice_id.
 */
export function invoiceHref(row, role) {
  if (row?.tally_voucher_id && TALLY_INVOICE_ROLES.includes(role)) return `/stock/invoices/tally/${row.tally_voucher_id}`;
  return row?.sales_invoice_id ? `/stock/invoices/${row.sales_invoice_id}` : null;
}

/** That same invoice's WhatsApp send route; null when there is none or the role only reads. */
export function whatsappApi(row, role) {
  if (role === 'read_only_admin') return null;
  if (row?.tally_voucher_id && TALLY_INVOICE_ROLES.includes(role)) return `/api/stock/tally-invoices/${row.tally_voucher_id}/whatsapp`;
  return row?.sales_invoice_id ? `/api/stock/sales-invoices/${row.sales_invoice_id}/whatsapp` : null;
}
