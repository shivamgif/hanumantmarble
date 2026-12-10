import { gunzipSync } from 'node:zlib';
import { sql, withTenant } from '@/lib/db';
import { hello, pushItems, pushLines, pushVouchers, reportError, rollcall, sourceTenant } from '@/lib/tally-sync';

// Pushes are gzipped JSON: { kind, ... } with Tally's raw XML inside. Tally's
// XML is mostly empty tags, so 50 invoices (~5 MB) compress to well under 1 MB.
const MAX_COMPRESSED = 5 * 1024 * 1024;
const MAX_UNPACKED = 60 * 1024 * 1024;
const HANDLERS = { hello, vouchers: pushVouchers, lines: pushLines, items: pushItems, rollcall, error: reportError };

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
  if (!handler) return answer(400, { error: `Unknown kind "${read.body?.kind}". Use hello, vouchers, lines, items, rollcall or error.` });

  // Which script copy the PC runs (Settings → Tally flags an old one). Kept even when the push is refused.
  const version = typeof read.body.scriptVersion === 'string' ? read.body.scriptVersion.slice(0, 40) : null;
  let failure = null;
  const response = await withTenant(source.tenantId, async () => {
    try {
      await sql('UPDATE tally_sync_sources SET script_version = $2 WHERE id = $1 AND script_version IS DISTINCT FROM $2', [source.sourceId, version]);
      return answer(200, await handler(source.sourceId, read.body));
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
      await sql('UPDATE tally_sync_sources SET last_error = $2, last_error_at = NOW(), script_version = $3 WHERE id = $1', [source.sourceId, failure.slice(0, 500), version]);
      return new Response(null, { status: 204 });
    }).catch(() => {});
  }
  return response;
}
