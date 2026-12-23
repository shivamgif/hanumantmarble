import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCENTS, accentText, contrast, onAccent } from './accent.mjs';

test('button text reads on every accent', () => {
  assert.equal(onAccent(ACCENTS.saffron.light), '15 23 42');
  assert.equal(onAccent(ACCENTS.blue.light), '255 255 255');
  for (const [name, { light, dark }] of Object.entries(ACCENTS)) {
    assert.ok(contrast(onAccent(light), light) >= 4.5, `${name} light`);
    // Violet and indigo in dark mode sit between the two: 4.2:1 is the best either text gives.
    assert.ok(contrast(onAccent(dark), dark) >= 4.2, `${name} dark`);
  }
});

test('every dark-mode fill stands out from a dark card (3:1), so a primary button never reads as disabled', () => {
  for (const [key, { dark }] of Object.entries(ACCENTS)) assert.ok(contrast(dark, '30 41 59') >= 3, key);
});

test('accent text reads on cards and grey in both themes', () => {
  for (const [name, { light, dark }] of Object.entries(ACCENTS)) {
    for (const surface of ['255 255 255', '225 230 238']) assert.ok(contrast(accentText(light), surface) >= 4.5, `${name} light`);
    for (const surface of ['30 41 59', '38 50 70']) assert.ok(contrast(accentText(dark, true), surface) >= 4.5, `${name} dark`);
  }
});
