import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainError } from './plain-error.mjs';

test('browser and server errors read as plain language', () => {
  for (const raw of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.']) {
    assert.match(plainError(raw), /Check your internet/);
  }
  assert.match(plainError('Unauthorized'), /sign in again/);
  assert.match(plainError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON"), /Try again in a minute/);
  assert.match(plainError('Insufficient stock for K1. Race condition detected.'), /Reload the page/);
  assert.match(plainError('Unauthorized', 'hi'), /साइन/);
});

test('messages already written for people pass through', () => {
  assert.equal(plainError('Invoice HM/1 has nothing left to send.'), 'Invoice HM/1 has nothing left to send.');
  assert.equal(plainError('Failed to fetch details'.replace('fetch', 'save')), 'Failed to save details');
  assert.equal(plainError(null), '');
});
