// Settings → Tally → Suppliers (Phase 4B part 3): which app supplier each Tally
// supplier ledger is. Pure: the route gathers each ledger's facts, this
// proposes; a person confirms. A supplier is a firm with a GSTIN, so the GSTIN
// on its purchase invoices matches first, then the name.
import { tidyName, tidyParty } from './tally-display.mjs';
import { isValidGstin } from './gst-invoice.mjs';
import { addressOf } from './tally-customers.mjs';

const SUFFIX = /\b(m\s*\/\s*s|messrs|pvt|private|ltd|limited|llp|co|company|and|&)\b\.?/gi;
/** "M/S KAJARIA CERAMICS PVT. LTD." and "Kajaria Ceramics" → the same key. */
export const supplierKey = (v) => String(v || '').toLowerCase().replace(SUFFIX, ' ').replace(/[^a-z0-9]/g, '');
const gstinOf = (v) => { const g = String(v || '').trim().toUpperCase(); return isValidGstin(g) ? g : null; };

/**
 * agg: { ledger, gstin, addressLines }; suppliers: [{ id, name, gst_number, address }].
 * → { state: 'match', id } | { state: 'check', id, why } | { state: 'create', fields: { name, gstin, address } }
 */
export function proposeSupplier(agg, suppliers) {
  const gstin = gstinOf(agg.gstin);
  if (gstin) {
    const same = suppliers.find((s) => gstinOf(s.gst_number) === gstin);
    if (same) return { state: 'match', id: same.id };
  }
  const { name, locality } = tidyParty(agg.ledger);
  const key = supplierKey(name || agg.ledger);
  const named = key.length >= 3 ? suppliers.find((s) => supplierKey(s.name) === key) : null;
  if (named) {
    const theirs = gstinOf(named.gst_number);
    return theirs && gstin && theirs !== gstin
      ? { state: 'check', id: named.id, why: `Same name, but its GSTIN is ${theirs} and Tally's is ${gstin}.` }
      : { state: 'match', id: named.id };
  }
  return { state: 'create', fields: { name: name || tidyName(agg.ledger), gstin, address: addressOf(agg.addressLines) || locality || null } };
}

/** What an existing supplier lacks that Tally has: filled on link, never overwritten. */
export function supplierFills(supplier, agg) {
  const fill = {};
  const gstin = gstinOf(agg.gstin);
  if (!String(supplier.gst_number || '').trim() && gstin) fill.gstin = gstin;
  const address = addressOf(agg.addressLines);
  if (!String(supplier.address || '').trim() && address) fill.address = address;
  return fill;
}
