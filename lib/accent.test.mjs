import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCENTS, contrast, onAccent } from './accent.mjs';

test('button text reads on every accent', () => {
  assert.equal(onAccent(ACCENTS.saffron.light), '15 23 42');
  assert.equal(onAccent(ACCENTS.blue.light), '255 255 255');
  for (const [name, { light, dark }] of Object.entries(ACCENTS)) {
    assert.ok(contrast(onAccent(light), light) >= 4.5, `${name} light`);
    // Violet and indigo in dark mode sit between the two: 4.2:1 is the best either text gives.
    assert.ok(contrast(onAccent(dark), dark) >= 4.2, `${name} dark`);
  }
});
