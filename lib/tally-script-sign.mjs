// Signed updates for the Tally PC's script (tools/tally-sync/).
//
// A release is tools/tally-sync/release.json: { version, sha256, signature,
// script (base64) }. The signature is RSA-SHA256 (PKCS#1 v1.5) over
// releaseManifest(version, sha256), made by `npm run tally:sign` with a private
// key that lives only on the signer's computer, behind a passphrase. The PC's
// launcher (run.ps1) checks it against update-key.xml, installed by hand, before
// it runs anything new. So the app (or anyone who gets into it) can deliver a
// release but cannot make one.
import { createHash, createPublicKey, verify } from 'node:crypto';

export const releaseManifest = (version, sha256) => `tally-sync.ps1\n${version}\n${sha256}\n`;
export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const scriptVersionOf = (text) => String(text).match(/^\$ScriptVersion = '([^']+)'/m)?.[1] ?? null;

// .NET's RSACryptoServiceProvider (Windows PowerShell 5.1) reads keys as XML.
const toB64 = (b64url) => Buffer.from(b64url, 'base64url').toString('base64');
export function keyToXml(publicKey) {
  const { n, e } = publicKey.export({ format: 'jwk' });
  return `<RSAKeyValue><Modulus>${toB64(n)}</Modulus><Exponent>${toB64(e)}</Exponent></RSAKeyValue>`;
}
export function keyFromXml(xml) {
  const part = (tag) => {
    const m = String(xml).match(new RegExp(`<${tag}>([A-Za-z0-9+/=]+)</${tag}>`));
    if (!m) throw new Error(`update-key.xml has no ${tag}`);
    return Buffer.from(m[1], 'base64').toString('base64url');
  };
  return createPublicKey({ key: { kty: 'RSA', n: part('Modulus'), e: part('Exponent') }, format: 'jwk' });
}

/** Why a release must not be offered, or null when it is sound. */
export function releaseProblem(release, keyXml) {
  if (!release?.version) return 'No signed release.';
  const script = Buffer.from(String(release.script || ''), 'base64');
  if (!script.length) return 'The release has no script.';
  const sha = sha256Hex(script);
  if (sha !== release.sha256) return 'The script does not match its checksum.';
  if (scriptVersionOf(script.toString('utf8')) !== release.version) return 'The script\'s $ScriptVersion is not the release version.';
  let ok = false;
  try {
    ok = verify('sha256', Buffer.from(releaseManifest(release.version, sha)), keyFromXml(keyXml), Buffer.from(String(release.signature || ''), 'base64'));
  } catch {
    ok = false;
  }
  return ok ? null : 'The signature does not match update-key.xml.';
}
