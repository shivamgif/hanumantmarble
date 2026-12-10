// Signs the Tally PC script so PCs can update themselves (lib/tally-script-sign.mjs).
//
//   npm run tally:keygen   once: makes the signing key (asks for a passphrase)
//                          and writes its public half to tools/tally-sync/update-key.xml
//   npm run tally:sign     each release: signs tools/tally-sync/tally-sync.ps1
//                          into tools/tally-sync/release.json (asks for the passphrase)
//
// The private key stays outside the repo (default ~/.tally-sign/key.pem),
// encrypted with the passphrase. Keep a copy of it and the passphrase in a
// password manager. Lost or leaked: run keygen again and reinstall the PCs by
// hand with the new update-key.xml (a signed update cannot change the key).
// Both commands read the passphrase from the terminal only, never from an
// argument or the environment, so nothing but a person at the keyboard can sign.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keyToXml, releaseManifest, releaseProblem, scriptVersionOf, sha256Hex } from '../lib/tally-script-sign.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(repo, 'tools/tally-sync');
const [command, keyArg] = process.argv.slice(2);
const keyPath = resolve(keyArg || join(homedir(), '.tally-sign/key.pem'));

function ask(question) {
  if (!process.stdin.isTTY) throw new Error('Run this in a terminal: it asks for the passphrase.');
  process.stdout.write(question);
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdin.resume();
  let text = '';
  return new Promise((done, cancel) => {
    const stop = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', read); process.stdout.write('\n'); };
    const read = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') { stop(); done(text); return; }
        if (ch === '\u0003') { stop(); cancel(new Error('Cancelled.')); return; }
        text = ch === '\u007f' ? text.slice(0, -1) : text + ch;
      }
    };
    process.stdin.on('data', read);
  });
}

async function keygen() {
  if (keyPath.startsWith(repo + '/')) throw new Error('Keep the key outside the repo.');
  if (existsSync(keyPath)) throw new Error(`${keyPath} exists already. Move it away first if you really mean to replace it (every PC then needs the new update-key.xml by hand).`);
  const passphrase = await ask('New passphrase (12+ characters): ');
  if (passphrase.length < 12) throw new Error('Use at least 12 characters.');
  if ((await ask('Same passphrase again: ')) !== passphrase) throw new Error('The two did not match.');
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 3072,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 });
  writeFileSync(keyPath, privateKey, { mode: 0o600, flag: 'wx' });
  writeFileSync(join(dir, 'update-key.xml'), keyToXml(createPublicKey(createPrivateKey({ key: privateKey, passphrase }))) + '\n');
  console.log(`Key: ${keyPath} (back it up with the passphrase).\nPublic half: tools/tally-sync/update-key.xml (commit it; it goes on each PC).`);
}

async function signRelease() {
  const script = readFileSync(join(dir, 'tally-sync.ps1'));
  const version = scriptVersionOf(script.toString('utf8'));
  if (!version) throw new Error('tally-sync.ps1 has no $ScriptVersion line.');
  const releaseFile = join(dir, 'release.json');
  const previous = JSON.parse(readFileSync(releaseFile, 'utf8'));
  const sha = sha256Hex(script);
  if (previous.version && previous.sha256 === sha) { console.log(`Version ${version} is signed already.`); return; }
  // PCs install only a higher version, so the same version with new content would never arrive.
  if (previous.version && version <= previous.version) throw new Error(`Raise $ScriptVersion (and TALLY_SCRIPT_VERSION) above ${previous.version} first.`);
  const pem = readFileSync(keyPath, 'utf8');
  const passphrase = await ask('Passphrase: ');
  let privateKey;
  try {
    privateKey = createPrivateKey({ key: pem, passphrase });
  } catch {
    throw new Error('Wrong passphrase (or not the signing key).');
  }
  const release = {
    version,
    sha256: sha,
    signature: sign('sha256', Buffer.from(releaseManifest(version, sha)), privateKey).toString('base64'),
    script: script.toString('base64'),
  };
  const problem = releaseProblem(release, readFileSync(join(dir, 'update-key.xml'), 'utf8'));
  if (problem) throw new Error(`${problem} (is update-key.xml from this key?)`);
  writeFileSync(releaseFile, JSON.stringify(release, null, 2) + '\n');
  console.log(`Signed ${version}. Commit tools/tally-sync/release.json; after the deploy, PCs install it at their next check-in (within 20 minutes).`);
}

const commands = { keygen, sign: signRelease };
if (!commands[command]) {
  console.log('Use: node scripts/tally-sign.mjs keygen|sign [path to key.pem]');
  process.exit(1);
}
commands[command]().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
