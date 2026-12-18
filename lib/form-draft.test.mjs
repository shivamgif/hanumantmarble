import test from 'node:test';
import assert from 'node:assert/strict';
import { addEstimateLine, packDraft, unpackDraft } from './form-draft.mjs';

test('a draft comes back as typed, without ID numbers or the matched trip', () => {
  const text = packDraft({ customerName: 'Ramesh', advanceIdProof: 'ABCDE1234F', tripId: '7', tripChoice: 'separate', items: [{ itemId: '3' }] }, 1000);
  assert.ok(!text.includes('ABCDE1234F'));
  assert.deepEqual(unpackDraft(text, 2000), { customerName: 'Ramesh', items: [{ itemId: '3' }] });
});

test('a draft lasts a day, and junk is ignored', () => {
  const text = packDraft({ customerName: 'Ramesh' }, 0);
  assert.ok(unpackDraft(text, 23 * 3600 * 1000));
  assert.equal(unpackDraft(text, 25 * 3600 * 1000), null);
  assert.equal(unpackDraft(null), null);
  assert.equal(unpackDraft('{bad'), null);
});

test('adding a stock line preserves negotiated and partial lines and reuses only a blank slot', () => {
  const blank = { itemId: '', rate: '', unit: 'box' };
  const line = { itemId: '4', rate: '30' };
  const draft = [{ itemId: 4, rate: '25' }];
  assert.equal(addEstimateLine(draft, line, blank), draft);
  assert.deepEqual(addEstimateLine([blank], line, blank), [line]);
  const partial = { ...blank, rate: '18' };
  assert.deepEqual(addEstimateLine([partial], line, blank), [partial, line]);
});
