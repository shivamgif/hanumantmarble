import { gunzipSync } from 'node:zlib';
import { sql, withTenant } from '@/lib/db';
import { hello, pushItems, pushLines, pushStock, pushVouchers, reportError, rollcall, sourceTenant } from '@/lib/tally-sync';
import release from '@/tools/tally-sync/release.json';

// Pushes are gzipped JSON: { kind, ... } with Tally's raw XML inside. Tally's
// XML is mostly empty tags, so 50 invoices (~5 MB) compress to well under 1 MB.
const MAX_COMPRESSED = 5 * 1024 * 1024;
const MAX_UNPACKED = 60 * 1024 * 1024;
// update: the signed release (npm run tally:sign). The PC's run.ps1 checks the
// signature before installing it, so this only passes it on.
const update = async () => {
  if (!release.version) throw Object.assign(new Error('There is no signed release to send.'), { statusCode: 404 });
  return { version: release.version, sha256: release.sha256, signature: release.signature, script: release.script };
};
const HANDLERS = { hello, vouchers: pushVouchers, lines: pushLines, items: pushItems, stock: pushStock, rollcall, error: reportError, update };

// What the PC says about itself with every push (kept even when the push is refused).
const REPORT_SQL = `UPDATE tally_sync_sources SET script_version = $2,
    pc_name = CASE WHEN $3 THEN $4 ELSE pc_name END, tally_url = CASE WHEN $3 THEN $5 ELSE tally_url END`;

const answer = (status, body) => Response.json(body, { status });

async function readBody(request) {
  const raw = Buffer.from(await request.arrayBuffer());
  // Decide by the gzip magic bytes, not Content-Encoding: the hosting layer may
  // already have unpacked the body and left the header on.
  const gzipped = raw[0] === 0x1f && raw[1] === 0x8b;
  if (raw.length > (gzipped ? MAX_COMPRESSED : MAX_UNPACKED)) return { status: 413, error: `Push too large (${raw.length} bytes): send fewer vouchers at a time.` };
  let text;
  try {
    text = gzipped ? gunzipSync(raw, { maxOutputLength: MAX_UNPACKED }).toString('utf8') : raw.toString('utf8');
  } catch (error) {
    return { status: /maxOutputLength|buffer/i.test(error.message) ? 413 : 400, error: `Could not unpack the push: ${error.message}` };
  }
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { status: 400, error: 'The push is not JSON.' };
  }
}

/**
 * The Tally PC's script pushes here (tools/tally-sync/). No session: the script
 * proves itself with its own token (Settings → Tally → New connection). Each
 * push is one transaction: stored whole, or (any 4xx/5xx) not at all.
 */
export async function POST(request) {
  const token = String(request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const source = await sourceTenant(token);
  if (!source) return answer(401, { error: 'Unauthorized' });

  const read = await readBody(request);
  if (read.error) return answer(read.status, { error: read.error });
  const handler = HANDLERS[read.body?.kind];
  if (!handler) return answer(400, { error: `Unknown kind "${read.body?.kind}". Use hello, vouchers, lines, items, rollcall, error or update.` });

  // Which script copy the PC runs, its name and the Tally that answered (copies before 2026-12-10 send none of them).
  const text = (value, max) => (typeof value === 'string' && value ? value.slice(0, max) : null);
  const version = text(read.body.scriptVersion, 40);
  const report = [source.sourceId, version, 'pc' in read.body, text(read.body.pc, 80), text(read.body.tally, 200)];
  const offer = read.body.kind !== 'update' && release.version && (!version || release.version > version);
  let failure = null;
  const response = await withTenant(source.tenantId, async () => {
    try {
      await sql(`${REPORT_SQL} WHERE id = $1`, report);
      const result = await handler(source.sourceId, read.body);
      return answer(200, offer ? { ...result, update: { version: release.version } } : result);
    } catch (error) {
      if (!error.statusCode) throw error;
      failure = error.message;
      return answer(error.statusCode, { error: error.message });
    }
  }).catch((error) => {
    console.error('[tally-sync]', error);
    failure = 'The app could not store this push. Nothing was changed.';
    return answer(500, { error: failure });
  });

  // The push rolled back; keep why, so Settings → Tally can show it.
  if (response.status >= 400 && response.status !== 401) {
    failure ||= `The app could not save this push (${response.status}). Nothing was changed.`;
    await withTenant(source.tenantId, async () => {
      await sql(`${REPORT_SQL}, last_error = $6, last_error_at = NOW() WHERE id = $1`, [...report, failure.slice(0, 500)]);
      return new Response(null, { status: 204 });
    }).catch(() => {});
  }
  return response;
}
