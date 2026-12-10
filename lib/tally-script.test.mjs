import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scriptOutdated, TALLY_SCRIPT_VERSION } from './tally-display.mjs';

const script = readFileSync(new URL('../tools/tally-sync/tally-sync.ps1', import.meta.url), 'utf8');

test('the Tally PC script and the app agree on the script version', () => {
  assert.equal(script.match(/^\$ScriptVersion = '([^']+)'/m)?.[1], TALLY_SCRIPT_VERSION, 'bump both together');
  assert.equal(scriptOutdated(TALLY_SCRIPT_VERSION), false);
  assert.equal(scriptOutdated('2026-12-09'), true);
  assert.equal(scriptOutdated(null), true, 'copies from before versions');
});

test('the script stays plain ASCII and sends export requests only', () => {
  assert.doesNotMatch(script, /[^\x09\x0a\x0d\x20-\x7e]/, 'Windows PowerShell 5.1 reads a BOM-less file as ANSI');
  for (const [, kind] of script.matchAll(/<TALLYREQUEST>(\w+)<\/TALLYREQUEST>/g)) assert.equal(kind, 'Export');
});
