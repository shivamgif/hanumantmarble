// Filling a customer's billing details on the estimate form from their last
// invoice. Pure; tested by lib/customer-fill.test.mjs.

/** A saved estimate's address and GSTIN, as the form's fields. */
export function billingFields(invoice) {
  return {
    billToAddress: invoice.bill_to_address || '',
    billToGstin: invoice.bill_to_gstin || '',
    billToStateCode: invoice.bill_to_state_code || '',
    billToCity: invoice.bill_to_city || '',
    billToPincode: invoice.bill_to_pincode || '',
    // No delivery address saved = delivered to the billing address.
    shipToAddress: invoice.ship_to_address || invoice.bill_to_address || '',
    shipToPincode: invoice.ship_to_pincode || invoice.bill_to_pincode || '',
    sameAddress: !invoice.ship_to_address
      || (invoice.ship_to_address === invoice.bill_to_address && (invoice.ship_to_pincode || invoice.bill_to_pincode) === invoice.bill_to_pincode),
  };
}

const ADDRESS = ['shipToAddress', 'shipToPincode', 'billToAddress', 'billToPincode', 'billToCity', 'billToStateCode'];
const text = (value) => String(value ?? '').trim();

/**
 * The fields to set when the customer changes to one with `details` (null: no
 * saved details). Only boxes nobody typed in are touched: blank, still at the
 * form's default, or still what the previous customer filled (`filled`), so one
 * customer's GSTIN or address never stays behind on another's invoice. The
 * address moves as a whole; half of one and half of another is worse than none.
 */
export function customerFill({ current, defaults = {}, filled = {}, details = null }) {
  const untouched = (key) => ['', text(defaults[key]), text(filled[key])].includes(text(current[key]));
  const next = {};
  if (ADDRESS.every(untouched)) {
    for (const key of ADDRESS) next[key] = text(details?.[key]) || text(defaults[key]);
    next.sameAddress = details ? details.sameAddress !== false : true;
  }
  if (untouched('billToGstin')) {
    // A GSTIN starts with its state: one from another state is not theirs here.
    const state = next.billToStateCode ?? text(current.billToStateCode);
    const gstin = text(details?.billToGstin);
    next.billToGstin = gstin && gstin.startsWith(state) ? gstin : '';
  }
  return next;
}
