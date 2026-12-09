// Proposes which Tally sale each existing app dispatch belongs to (Phase 1,
// back-links). Nothing is linked here: a person confirms every proposal.
import { normaliseBillNo } from './gst-returns.mjs';

const WINDOW_DAYS = 7;
const day = (iso) => Date.parse(`${iso}T00:00:00Z`) / 864e5;
const fyOf = (iso) => {
  const [y, m] = String(iso).split('-').map(Number);
  return m >= 4 ? y : y - 1;
};

/**
 * dispatches: [{ id, invoiceNumber, date }]  — app dispatches with no Tally link yet
 * vouchers:   [{ id, kind, number, date }]   — stored Tally vouchers; only sales are used
 *
 * The Tally number typed at dispatch is compared after normaliseBillNo, which
 * keeps the series prefix (BHM/12 → BHM12, plain 12 → 12), so series never mix.
 * The dates must be within 7 days and in the same financial year (numbering
 * restarts each year). Returns { exact: [{dispatchId, voucherId}],
 * choose: [{dispatchId, voucherIds}], none: [dispatchId] }.
 */
export function matchDispatches(dispatches, vouchers) {
  const byNumber = new Map();
  for (const v of vouchers) {
    if (v.kind !== 'sale' || !v.number || !v.date) continue;
    const key = normaliseBillNo(v.number);
    if (!byNumber.has(key)) byNumber.set(key, []);
    byNumber.get(key).push(v);
  }
  const out = { exact: [], choose: [], none: [] };
  for (const d of dispatches) {
    const key = normaliseBillNo(d.invoiceNumber);
    const found = !key || !d.date ? [] : (byNumber.get(key) || [])
      .filter((v) => fyOf(v.date) === fyOf(d.date) && Math.abs(day(v.date) - day(d.date)) <= WINDOW_DAYS);
    if (found.length === 1) out.exact.push({ dispatchId: d.id, voucherId: found[0].id });
    else if (found.length) out.choose.push({ dispatchId: d.id, voucherIds: found.map((v) => v.id) });
    else out.none.push(d.id);
  }
  return out;
}
