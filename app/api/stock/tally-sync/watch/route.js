import { createHash, timingSafeEqual } from 'node:crypto';
import { sql, withTenant } from '@/lib/db';
import { approverUserIds, notifyUsers } from '@/lib/stock-workflow';
import { dayOfWeek, istToday } from '@/lib/attendance.mjs';
import { loadSettings } from '@/lib/attendance-db';
import { lateToLoad, tallyStuck } from '@/lib/tally-attention';
import { autoAdd } from '@/lib/tally-auto';
import { newlyStuck, stuckMessage } from '@/lib/tally-attention.mjs';
import { normalizeStockRole } from '@/lib/stock-roles.mjs';

const digest = (value) => createHash('sha256').update(String(value)).digest();
const SILENT_MINUTES = 30;

/** When a kind of alert last went out, or null. */
async function lastAlert(sourceTable) {
  const [row] = await sql('SELECT MAX(created_at) AT TIME ZONE current_setting(\'TimeZone\') AS at FROM stock_notifications WHERE source_table = $1', [sourceTable]);
  return row.at;
}

/** Tells approvers when a product or customer starts holding up bills. All of them are named, as an unread alert is replaced by the next. */
async function alertStuck() {
  const things = await tallyStuck();
  const fresh = newlyStuck(things, await lastAlert('tally_stuck'));
  if (!fresh.length) return 0;
  return (await notifyUsers({ userIds: await approverUserIds(), messageText: stuckMessage([...new Set([...fresh, ...things])]), sourceTable: 'tally_stuck', sourceId: 1, createdBy: 'system' })).length;
}

/** Once each morning: how many bills are over two days old in To load, to approvers and the loaders of those godowns. */
async function alertLate(today) {
  const last = await lastAlert('tally_to_load');
  if (istHour() >= 12 || (last && Date.now() - new Date(last) < 12 * 3600e3)) return 0;
  const { n, oldest } = await lateToLoad(today);
  if (!n) return 0;
  const loaders = (await sql(
    `SELECT u.id, u.role FROM stock_app_users u JOIN stock_locations l ON l.id = u.default_location_id AND l.loads_in_app WHERE u.status = 'active'`
  )).filter((u) => normalizeStockRole(u.role) === 'stock_maintainer').map((u) => Number(u.id));
  return (await notifyUsers({
    userIds: [...await approverUserIds(), ...loaders],
    messageText: `${n} Tally bill${n === 1 ? ' is' : 's are'} over 2 days old in To load, the oldest from ${oldest}.`,
    sourceTable: 'tally_to_load', sourceId: 1, createdBy: 'system',
  })).length;
}

const istHour = () => new Date(Date.now() + 330 * 60e3).getUTCHours();

/**
 * Hourly in office hours (netlify/functions/tally-watch.mjs): tells approvers
 * when a Tally PC has gone quiet for 30 minutes, no Tally answers it, or no
 * company is open, at most once a day per PC; also of Tally names newly holding
 * up bills, and each morning of old bills in To load. Quiet on the weekly off. Nobody is signed in: the
 * caller proves itself with CRON_SECRET.
 */
export async function POST(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeEqual(digest(request.headers.get('authorization')), digest(`Bearer ${secret}`))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const today = istToday();
  const results = [];
  for (const { id } of await sql('SELECT active_tenant_ids() AS id')) {
    try {
      await withTenant(id, async () => {
        if (dayOfWeek(today) === (await loadSettings()).weekly_off_dow) return new Response(null, { status: 200 });
        const quiet = await sql(
          `SELECT s.id, s.label, s.last_seen_at, s.company_open, s.pc_name, s.tally_url,
                  to_char(s.last_seen_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS seen
             FROM tally_sync_sources s
            WHERE s.enabled
              AND (s.last_seen_at IS NULL OR s.last_seen_at < NOW() - INTERVAL '${SILENT_MINUTES} minutes' OR s.company_open = FALSE
                   OR (s.pc_name IS NOT NULL AND s.tally_url IS NULL))
              AND NOT EXISTS (SELECT 1 FROM stock_notifications n WHERE n.source_table = 'tally_watch' AND n.source_id = s.id
                                AND n.created_at > NOW() - INTERVAL '12 hours')`
        );
        for (const s of quiet) {
          const silent = !s.last_seen_at || new Date(s.last_seen_at) < new Date(Date.now() - SILENT_MINUTES * 60e3);
          const sent = await notifyUsers({
            userIds: await approverUserIds(),
            messageText: silent
              ? `Tally sync: "${s.label}" has not been heard from since ${s.seen || 'it was set up'}. Is the PC on and Tally open?`
              : !s.tally_url
                ? `Tally sync: the sync runs on ${s.pc_name} ("${s.label}") but no Tally answers it. Is Tally open, with its server on?`
                : `Tally sync: Tally is running on "${s.label}" but no company is open in it.`,
            sourceTable: 'tally_watch', sourceId: s.id, createdBy: 'system',
          });
          results.push({ tenant: id, source: Number(s.id), sent: sent.length });
        }
        // First what the app can add by itself, so the alert names only what needs a person.
        await autoAdd();
        const [stuck, late] = [await alertStuck(), await alertLate(today)];
        if (stuck || late) results.push({ tenant: id, stuck, late });
        return new Response(null, { status: 200 });
      });
    } catch (error) {
      console.error('[tally-watch]', id, error.message);
      results.push({ tenant: id, error: true });
    }
  }
  return Response.json({ results });
}
