import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { pcStatus, TALLY_SCRIPT_VERSION } from './tally-display.mjs';
import { keyFromXml, keyToXml, releaseManifest, releaseProblem, scriptVersionOf, sha256Hex } from './tally-script-sign.mjs';

const file = (name) => new URL(`../tools/tally-sync/${name}`, import.meta.url);
const script = readFileSync(file('tally-sync.ps1'), 'utf8');

test('the Tally PC script and the app agree on the script version', () => {
  assert.equal(scriptVersionOf(script), TALLY_SCRIPT_VERSION, 'bump both together');
});

test('the PC scripts stay plain ASCII and send export requests only', () => {
  for (const name of ['tally-sync.ps1', 'run.ps1', 'install.ps1']) {
    assert.doesNotMatch(readFileSync(file(name), 'utf8'), /[^\x09\x0a\x0d\x20-\x7e]/, `${name}: Windows PowerShell 5.1 reads a BOM-less file as ANSI`);
  }
  for (const [, kind] of script.matchAll(/<TALLYREQUEST>(\w+)<\/TALLYREQUEST>/g)) assert.equal(kind, 'Export');
});

test('a PC is online, quiet or offline by when it last checked in', () => {
  const now = Date.parse('2026-12-10T10:00:00Z');
  const ago = (min) => new Date(now - min * 60e3).toISOString();
  assert.equal(pcStatus(ago(19), now), 'online');
  assert.equal(pcStatus(ago(40), now), 'quiet');
  assert.equal(pcStatus(ago(61), now), 'offline');
  assert.equal(pcStatus(null, now), 'offline');
});

test('a signed release verifies, and any change to it is refused', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const keyXml = keyToXml(publicKey);
  assert.match(keyXml, /^<RSAKeyValue><Modulus>[A-Za-z0-9+/=]+<\/Modulus><Exponent>AQAB<\/Exponent><\/RSAKeyValue>$/);
  assert.equal(keyToXml(keyFromXml(keyXml)), keyXml, 'the XML key reads back');

  const body = Buffer.from("$ScriptVersion = '2026-12-11'\nWrite-Host 'hello'\n");
  const signed = (bytes, version = '2026-12-11') => ({
    version,
    sha256: sha256Hex(bytes),
    signature: sign('sha256', Buffer.from(releaseManifest(version, sha256Hex(bytes))), privateKey).toString('base64'),
    script: bytes.toString('base64'),
  });
  const good = signed(body);
  assert.equal(releaseProblem(good, keyXml), null);

  const swapped = Buffer.from("$ScriptVersion = '2026-12-11'\nWrite-Host 'evil'\n");
  assert.match(releaseProblem({ ...good, script: swapped.toString('base64') }, keyXml), /checksum/);
  assert.match(releaseProblem({ ...good, script: swapped.toString('base64'), sha256: sha256Hex(swapped) }, keyXml), /signature/);
  assert.match(releaseProblem({ ...signed(body, '2026-12-12') }, keyXml), /ScriptVersion/);
  assert.match(releaseProblem({ ...good, version: '2099-01-01' }, keyXml), /ScriptVersion|signature/);

  const other = keyToXml(generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey);
  assert.match(releaseProblem(good, other), /signature/, 'signed with another key');
  assert.equal(releaseProblem({ version: null }, keyXml), 'No signed release.');
});

test('the committed release is signed with the committed key and is this script', () => {
  const release = JSON.parse(readFileSync(file('release.json'), 'utf8'));
  if (!release.version) return; // nothing signed yet: the app offers no update
  assert.ok(existsSync(file('update-key.xml')), 'update-key.xml must be committed with a release');
  assert.equal(releaseProblem(release, readFileSync(file('update-key.xml'), 'utf8')), null);
  assert.equal(Buffer.from(release.script, 'base64').toString('utf8'), script, 'tally-sync.ps1 changed since it was signed: raise $ScriptVersion and run npm run tally:sign');
});
