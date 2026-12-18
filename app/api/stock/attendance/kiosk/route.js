import bcrypt from 'bcryptjs';
import { NextResponse } from 'next/server';
import { ensureDatabaseAvailable } from '@/lib/stock-workflow';
import { sql, withTransaction } from '@/lib/db';
import { normalizeCardUid, openEntryMinutes } from '@/lib/attendance.mjs';
import {
  IST_NOW,
  USED_APP_RECENTLY,
  closeStaleEntry,
  isoDate,
  kioskRoute,
  loadSettings,
  logTimeline,
  resolveDevice,
  serializeEntry,
} from '@/lib/attendance-db';

/**
 * Shared-tablet punching. This is the ONE route in the stock app that runs
 * without a session, so everything here is a trust boundary:
 *
 *   - The device must present a paired token cookie. No token, no roster —
 *     the employee list is not public.
 *   - The employee must present their PIN. PIN attempts are rate limited,
 *     because a 4-digit secret on a public URL is otherwise brute-forceable in
 *     minutes.
 *   - Failures never say WHICH half was wrong, so the roster cannot be used to
 *     enumerate valid PINs.
 *   - A kiosk can only punch; it can never read a timesheet, a salary or a
 *     phone number.
 */
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 5 * 60_000;

// ponytail: per-instance in-memory counter. Netlify runs several lambdas, so a
// determined attacker gets MAX_ATTEMPTS per instance rather than globally —
// still a hard cap on throughput, and the DB stays out of the hot path. Move
// to a stock_kiosk_attempts table if the kiosk is ever exposed beyond the LAN.
function attemptState() {
  if (!globalThis._kioskAttempts) globalThis._kioskAttempts = new Map();
  return globalThis._kioskAttempts;
}

function isLockedOut(key) {
  const entry = attemptState().get(key);
  if (!entry) return false;
  if (Date.now() > entry.until) {
    attemptState().delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordFailure(key) {
  const state = attemptState();
  const entry = state.get(key);
  if (!entry || Date.now() > entry.until) {
    state.set(key, { count: 1, until: Date.now() + LOCKOUT_MS });
  } else {
    entry.count += 1;
    entry.until = Date.now() + LOCKOUT_MS;
  }
}

/** Who can punch at this kiosk. Names and ids only — nothing else. */
export const GET = kioskRoute(async function GET(request) {
  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 503 });
  }

  const device = await resolveDevice(request);
  if (!device) {
    return NextResponse.json({ error: 'This device is not paired' }, { status: 403 });
  }

  try {
    // Everyone with a PIN is returned, but this branch's own staff are marked
    // so the tablet can show them first. Staff cover other branches, so a hard
    // filter would leave a visitor unable to punch at all.
    const roster = await sql(
      `SELECT u.id, u.name, u.default_location_id, (e.id IS NOT NULL) AS is_clocked_in
         FROM stock_app_users u
         LEFT JOIN stock_attendance_entries e
           ON e.user_id = u.id AND e.clock_out_at IS NULL AND e.is_active
        WHERE u.status = 'active'
          AND u.tracks_attendance
          AND u.attendance_pin_hash IS NOT NULL
        ORDER BY (u.default_location_id IS DISTINCT FROM $1), u.name`,
      [device.location_id || null]
    );

    await sql(`UPDATE stock_kiosk_devices SET last_seen_at = ${IST_NOW} WHERE id = $1`, [device.id]);

    return NextResponse.json({
      device: { id: Number(device.id), label: device.label, locationName: device.location_name },
      // Deliberately no email, phone, role or salary: a kiosk is a public
      // screen in a showroom.
      employees: roster.map((r) => ({
        id: Number(r.id),
        name: r.name,
        isClockedIn: Boolean(r.is_clocked_in),
        // True when this is their usual branch. Still no email, phone, role or
        // salary — a kiosk is a public screen in a showroom.
        isHomeBranch: device.location_id != null && String(r.default_location_id) === String(device.location_id),
      })),
    });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to load roster', detail: error.message }, { status: 500 });
  }
});

export const POST = kioskRoute(async function POST(request) {
  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 503 });
  }

  const device = await resolveDevice(request);
  if (!device) {
    return NextResponse.json({ error: 'This device is not paired' }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const settings = await loadSettings();
    let user;

    if (body?.fingerSlot !== undefined) {
      // The attendance device: the sensor matched a finger to a slot, then a
      // card was tapped. The finger names the person; the card must be theirs.
      // With device_needs_card off the finger alone is enough: the device then
      // sends no card, and learns which it is from needsCard in the replies.
      const fingerSlot = Number(body.fingerSlot);
      const noCard = body.cardUid === undefined;
      const cardUid = normalizeCardUid(body.cardUid);
      if (!Number.isInteger(fingerSlot) || fingerSlot <= 0 || (!noCard && !cardUid)) {
        return NextResponse.json({ error: 'Place finger, then tap card' }, { status: 400 });
      }
      const lockKey = `${device.id}:slot${fingerSlot}`;
      if (isLockedOut(lockKey)) {
        return NextResponse.json({ error: 'Too many tries. Ask a manager.' }, { status: 429 });
      }
      const rows = await sql(
        `SELECT id, name, attendance_card_uid, ${USED_APP_RECENTLY} AS used_app
           FROM stock_app_users u
          WHERE attendance_finger_slot = $1 AND status = 'active' AND tracks_attendance`,
        [fingerSlot]
      );
      user = rows[0];
      if (!user) return NextResponse.json({ error: 'Finger not linked' }, { status: 404 });
      if (settings.device_needs_card) {
        if (!user.attendance_card_uid) {
          return NextResponse.json({ error: 'No card linked. Ask a manager', needsCard: true }, { status: 409 });
        }
        if (noCard) return NextResponse.json({ error: 'Tap your card', needsCard: true }, { status: 428 });
        if (user.attendance_card_uid !== cardUid) {
          recordFailure(lockKey);
          return NextResponse.json({ error: 'Card does not match', needsCard: true }, { status: 401 });
        }
      }
      attemptState().delete(lockKey);
    } else {
      const pinUserId = Number(body?.userId);
      const pin = String(body?.pin || '');

      if (!Number.isInteger(pinUserId) || pinUserId <= 0 || !pin) {
        return NextResponse.json({ error: 'Select your name and enter your PIN' }, { status: 400 });
      }

      const lockKey = `${device.id}:${pinUserId}`;
      if (isLockedOut(lockKey)) {
        return NextResponse.json(
          { error: 'Too many attempts. Try again in a few minutes or ask a manager.' },
          { status: 429 }
        );
      }

      const rows = await sql(
        `SELECT id, name, attendance_pin_hash, ${USED_APP_RECENTLY} AS used_app
           FROM stock_app_users u
          WHERE id = $1 AND status = 'active' AND tracks_attendance`,
        [pinUserId]
      );
      user = rows[0];

      // One message for "no such employee", "no PIN set" and "wrong PIN", so the
      // kiosk cannot be used to work out who exists or who has a PIN.
      const pinOk = user?.attendance_pin_hash ? await bcrypt.compare(pin, user.attendance_pin_hash) : false;
      if (!pinOk) {
        recordFailure(lockKey);
        return NextResponse.json({ error: 'Incorrect PIN' }, { status: 401 });
      }
      attemptState().delete(lockKey);
    }
    const userId = Number(user.id);

    // "Use the app to punch": someone who has not opened the app for a week is
    // turned away here, after proving who they are, so a stranger learns nothing.
    if (settings.require_recent_app && !user.used_app) {
      return NextResponse.json(
        { error: 'Open the app first', name: user.name, needsCard: settings.device_needs_card },
        { status: 403 }
      );
    }

    // Toggle: whichever state they are in, do the other. A kiosk user should
    // not have to choose "in" or "out" — the system knows.
    let stale = null;
    const result = await withTransaction(async (tx) => {
      const openRows = await tx(
        `SELECT * FROM stock_attendance_entries
          WHERE user_id = $1 AND clock_out_at IS NULL AND is_active
          LIMIT 1
          FOR UPDATE`,
        [userId]
      );
      // A shift forgotten open on an earlier day is closed at its shift end, and
      // this tap becomes today's clock-in — someone at the kiosk the next
      // morning is arriving, not leaving a 24-hour shift.
      // A second scan within a minute is the same person tapping twice, not
      // leaving: punching straight back out would erase their arrival.
      const recent = await tx(
        `SELECT 1 FROM stock_attendance_entries
          WHERE user_id = $1 AND is_active
            AND (clock_in_at > ${IST_NOW} - INTERVAL '60 seconds'
              OR clock_out_at > ${IST_NOW} - INTERVAL '60 seconds')
          LIMIT 1`,
        [userId]
      );
      if (recent.length) return { action: 'repeat' };

      stale = await closeStaleEntry(tx, openRows[0] || null, settings);
      const open = stale ? null : openRows[0] || null;

      if (open) {
        const closed = await tx(
          `UPDATE stock_attendance_entries
              SET clock_out_at = ${IST_NOW},
                  break_seconds = break_seconds + CASE
                    WHEN break_started_at IS NULL THEN 0
                    ELSE GREATEST(0, EXTRACT(EPOCH FROM (${IST_NOW} - break_started_at))::int)
                  END,
                  break_started_at = NULL,
                  updated_at = ${IST_NOW}
            WHERE id = $1 RETURNING *`,
          [open.id]
        );
        return { action: 'out', entry: closed[0] };
      }

      const opened = await tx(
        `INSERT INTO stock_attendance_entries
           (user_id, work_date, clock_in_at, source, location_id)
         VALUES ($1, ${IST_NOW}::date, ${IST_NOW}, 'kiosk', $2)
         RETURNING *`,
        [userId, device.location_id || null]
      );
      return { action: 'in', entry: opened[0] };
    });

    if (result.action === 'repeat') {
      return NextResponse.json(
        { error: 'Already punched just now', name: user.name, needsCard: settings.device_needs_card },
        { status: 409 }
      );
    }

    if (stale) {
      await logTimeline({
        eventType: 'other',
        entityType: 'attendance',
        entityId: stale.id,
        summary: `${user.name}'s punch from ${isoDate(stale.work_date)} was auto-closed (no clock-out)`,
        details: { action: 'auto_close', source: 'kiosk', deviceId: Number(device.id) },
        userId: null,
      });
    }

    await logTimeline({
      eventType: 'other',
      entityType: 'attendance',
      entityId: result.entry.id,
      summary: `${user.name} punched ${result.action} at kiosk "${device.label}"`,
      details: { source: 'kiosk', deviceId: Number(device.id) },
      // A kiosk is not an app user; recorded_by_user_id is BIGINT and the
      // acting device is already recorded in details above.
      userId: null,
    });

    return NextResponse.json({
      action: result.action,
      name: user.name,
      needsCard: settings.device_needs_card,
      entry: serializeEntry(result.entry),
      elapsedMinutes: openEntryMinutes(result.entry),
    });
  } catch (error) {
    if (error?.code === '23505') {
      return NextResponse.json({ error: 'Already clocked in' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to record punch', detail: error.message }, { status: 500 });
  }
});
