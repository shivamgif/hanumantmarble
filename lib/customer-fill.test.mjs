import test from 'node:test';
import assert from 'node:assert/strict';
import { billingFields, customerFill } from './customer-fill.mjs';

const defaults = { billToStateCode: '09', billToCity: 'Lucknow', sameAddress: true };
const ajay = billingFields({
  bill_to_address: '12 Aminabad', bill_to_gstin: '09ABCDE1234F1Z5', bill_to_state_code: '09', bill_to_city: 'Lucknow', bill_to_pincode: '226018',
});
const blank = { ...defaults, billToAddress: '', billToGstin: '', billToPincode: '', shipToAddress: '', shipToPincode: '' };

test('a new estimate takes the whole address and GSTIN', () => {
  const next = customerFill({ current: blank, defaults, details: ajay });
  assert.equal(next.billToGstin, '09ABCDE1234F1Z5');
  assert.equal(next.shipToAddress, '12 Aminabad');
  assert.equal(next.shipToPincode, '226018');
  assert.equal(next.sameAddress, true);
});

test('another customer never keeps the last one’s details', () => {
  const filled = customerFill({ current: blank, defaults, details: ajay });
  const next = customerFill({ current: { ...blank, ...filled }, defaults, filled, details: null });
  assert.deepEqual(
    [next.billToGstin, next.billToAddress, next.shipToAddress, next.billToPincode, next.billToCity, next.billToStateCode],
    ['', '', '', '', 'Lucknow', '09']
  );
});

test('anything typed by hand stays', () => {
  const current = { ...blank, shipToAddress: 'New site, Gomti Nagar' };
  const next = customerFill({ current, defaults, details: ajay });
  assert.equal('shipToAddress' in next, false);
  assert.equal('billToCity' in next, false);
  assert.equal(next.billToGstin, '09ABCDE1234F1Z5');
  assert.equal('billToGstin' in customerFill({ current: { ...blank, billToGstin: '09ZZZZZ9999Z1Z1' }, defaults, details: ajay }), false);
});

test('a GSTIN from another state is not used on an address kept by hand', () => {
  const current = { ...blank, shipToAddress: 'Site in Delhi', billToStateCode: '07' };
  assert.equal(customerFill({ current, defaults, details: ajay }).billToGstin, '');
});
