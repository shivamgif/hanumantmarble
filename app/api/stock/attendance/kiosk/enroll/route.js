import { NextResponse } from 'next/server';
import { ensureDatabaseAvailable, getRoleFlags } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { normalizeCardUid } from '@/lib/attendance.mjs';
import { IST_NOW, kioskRoute, logTimeline, resolveDevice } from '@/lib/attendance-db';

/**
 * Enrollment at the attendance device. Who is enrolled is chosen in the app
 * (PATCH /api/stock/attendance/employees with `enroll`), because the device has
 * no buttons. A manager taps their own card at the device to run it.
 *
 * Same trust boundary as the kiosk route: paired-device cookie, no session.
 * The manager card is checked on every call, so a staff card cannot finish an
 * enrollment someone else started.
 */

async function managerByCard(raw) {
  const cardUid = normalizeCardUid(raw);
  if (!cardUid) return { error: 'Tap a card', status: 400 };
  const rows = await sql(
    `SELECT id, name, role FROM stock_app_users WHERE attendance_card_uid = $1 AND status = 'active'`,
    [cardUid]
  );
  if (!rows[0]) return { error: 'Unknown card', cardUid, status: 404 };
  if (!getRoleFlags(rows[0].role).canManageAttendance) return { error: 'Place finger first', status: 403 };
  return { manager: rows[0] };
}

async function pendingEnrollment(deviceId) {
  const rows = await sql(
    `SELECT d.enroll_kind AS kind, u.id, u.name, u.attendance_finger_slot AS slot
       FROM stock_kiosk_devices d
       JOIN stock_app_users u ON u.id = d.enroll_user_id
      WHERE d.id = $1 AND d.enroll_expires_at > ${IST_NOW}`,
    [deviceId]
  );
  return rows[0] || null;
}

async function guard(request) {
  if (!(await ensureDatabaseAvailable())) {
    return { response: NextResponse.json({ error: 'Database not configured' }, { status: 503 }) };
  }
  const device = await resolveDevice(request);
  if (!device) return { response: NextResponse.json({ error: 'This device is not paired' }, { status: 403 }) };
  const body = await request.json().catch(() => ({}));
  const check = await managerByCard(body?.managerCardUid);
  if (!check.manager) {
    const { status, ...rest } = check;
    return { response: NextResponse.json(rest, { status }) };
  }
  const pending = await pendingEnrollment(device.id);
  if (!pending) return { response: NextResponse.json({ error: 'Start enrolment in app' }, { status: 404 }) };
  return { device, body, manager: check.manager, pending };
}

/** Manager card tapped: what to enroll, and into which sensor slot. */
export const POST = kioskRoute(async function POST(request) {
  try {
    const g = await guard(request);
    if (g.response) return g.response;
    const { body, pending } = g;

    let slot = pending.slot === null ? null : Number(pending.slot);
    if (pending.kind === 'card' && slot === null) {
      return NextResponse.json({ error: 'No finger yet. Enroll finger first' }, { status: 409 });
    }
    if (slot === null) {
      // The sensor's own capacity (AS608: 162 or 300); the device reports it.
      const capacity = Math.min(Math.max(Number(body?.capacity) || 0, 1), 1000);
      const free = await sql(
        `SELECT s FROM generate_series(1, $1::int) s
          WHERE NOT EXISTS (SELECT 1 FROM stock_app_users WHERE attendance_finger_slot = s)
          ORDER BY s LIMIT 1`,
        [capacity]
      );
      if (!free[0]) return NextResponse.json({ error: 'Sensor is full' }, { status: 409 });
      slot = Number(free[0].s);
    }

    return NextResponse.json({ userId: Number(pending.id), name: pending.name, kind: pending.kind, slot });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to start enrolment', detail: error.message }, { status: 500 });
  }
});

/** Enrollment done at the device: save the finger slot and/or the new card. */
export const PUT = kioskRoute(async function PUT(request) {
  try {
    const g = await guard(request);
    if (g.response) return g.response;
    const { device, body, manager, pending } = g;

    if (Number(body?.userId) !== Number(pending.id)) {
      return NextResponse.json({ error: 'Enrolment changed. Start again' }, { status: 409 });
    }
    const cardUid = normalizeCardUid(body?.cardUid);
    if (!cardUid && pending.kind !== 'finger') return NextResponse.json({ error: 'Tap a card' }, { status: 400 });

    const values = [];
    const set = [];
    if (pending.kind !== 'finger') {
      values.push(cardUid);
      set.push(`attendance_card_uid = $${values.length}`);
    }
    if (pending.kind !== 'card') {
      const slot = Number(body?.fingerSlot);
      if (!Number.isInteger(slot) || slot < 1 || slot > 1000) {
        return NextResponse.json({ error: 'Invalid finger slot' }, { status: 400 });
      }
      values.push(slot);
      set.push(`attendance_finger_slot = $${values.length}`);
    }
    values.push(pending.id);
    await sql(
      `UPDATE stock_app_users SET ${set.join(', ')}, updated_at = ${IST_NOW} WHERE id = $${values.length}`,
      values
    );
    await sql(
      `UPDATE stock_kiosk_devices SET enroll_user_id = NULL, enroll_kind = NULL, enroll_expires_at = NULL WHERE id = $1`,
      [device.id]
    );

    await logTimeline({
      eventType: 'other',
      entityType: 'attendance',
      entityId: Number(pending.id),
      summary:
        `${pending.name}'s ${{ both: 'finger and card enrolled', finger: 'finger enrolled', card: 'card linked' }[pending.kind]}` +
        ` at "${device.label}" by ${manager.name}`,
      details: { action: 'enroll', kind: pending.kind, source: 'kiosk', deviceId: Number(device.id) },
      userId: Number(manager.id),
    });

    return NextResponse.json({ ok: true, name: pending.name });
  } catch (error) {
    if (error?.code === '23505') {
      return NextResponse.json({ error: 'Card used by someone else' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to save enrolment', detail: error.message }, { status: 500 });
  }
});
