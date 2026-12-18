import { NextResponse } from 'next/server';
import { ensureDatabaseAvailable, getRoleFlags, getStockContext, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { IST_NOW, USED_APP_RECENTLY } from '@/lib/attendance-db';
import { normalizeCardUid } from '@/lib/attendance.mjs';

/**
 * The employee picker for the attendance screens. Separate from
 * /api/stock/users because that route is manager-only, while an admin or a
 * read_only_admin also needs to pick a name to view a timesheet.
 *
 * Salary is included only for canManageAttendance — the same pattern as the
 * canSeeRevenue flag in /api/stock/product-sales.
 */
export const GET = stockRoute(async function GET(request) {
  const { session, appUser } = await getStockContext(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 503 });
  }
  if (!appUser) return NextResponse.json({ error: 'No employee record for this account' }, { status: 403 });

  const flags = getRoleFlags(appUser.role);
  if (!flags.canViewAllAttendance) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    const rows = await sql(
      `SELECT u.id, u.name, u.role, u.department, u.status, u.has_login,
              u.tracks_attendance, u.salary, u.default_location_id, loc.name AS default_location_name,
              (u.attendance_pin_hash IS NOT NULL) AS has_pin,
              u.attendance_card_uid, u.attendance_finger_slot,
              (e.id IS NOT NULL) AS is_clocked_in, ${USED_APP_RECENTLY} AS used_app,
              e.clock_in_at
         FROM stock_app_users u
         LEFT JOIN stock_locations loc ON loc.id = u.default_location_id
         LEFT JOIN stock_attendance_entries e
           ON e.user_id = u.id AND e.clock_out_at IS NULL AND e.is_active
        WHERE u.status = 'active'
        ORDER BY u.name`,
      []
    );

    return NextResponse.json({
      employees: rows.map((r) => ({
        id: Number(r.id),
        name: r.name,
        role: r.role,
        department: r.department,
        hasLogin: r.has_login !== false,
        tracksAttendance: r.tracks_attendance !== false,
        hasPin: Boolean(r.has_pin),
        // The attendance device: finger then card. The UID is only shown to
        // managers, who type it in to link a card.
        hasFinger: r.attendance_finger_slot !== null,
        hasCard: r.attendance_card_uid !== null,
        cardUid: flags.canManageAttendance ? r.attendance_card_uid : null,
        isClockedIn: Boolean(r.is_clocked_in),
        usedAppRecently: Boolean(r.used_app),
        defaultLocationId: r.default_location_id === null ? null : Number(r.default_location_id),
        defaultLocationName: r.default_location_name,
        // Never expose a hash, and only expose pay to someone who manages pay.
        salary: flags.canManageAttendance && r.salary !== null ? Number(r.salary) : null,
      })),
      canManage: flags.canManageAttendance,
    });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to load employees', detail: error.message }, { status: 500 });
  }
});

/**
 * Toggle whether someone is tracked, set their monthly salary and home branch,
 * link a card by UID, unlink the device, or start an enrollment at a device.
 */
export const PATCH = stockRoute(async function PATCH(request) {
  const { session, appUser } = await getStockContext(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 503 });
  }
  if (!getRoleFlags(appUser?.role).canManageAttendance) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const userId = Number(body?.userId);
    if (!Number.isInteger(userId) || userId <= 0) {
      return NextResponse.json({ error: 'Invalid userId' }, { status: 400 });
    }

    const updates = [];
    const values = [];
    if (body.tracksAttendance !== undefined) {
      values.push(Boolean(body.tracksAttendance));
      updates.push(`tracks_attendance = $${values.length}`);
    }
    if (body.salary !== undefined) {
      const salary = body.salary === null || body.salary === '' ? null : Number(body.salary);
      if (salary !== null && (!Number.isFinite(salary) || salary < 0)) {
        return NextResponse.json({ error: 'Salary must be a positive number' }, { status: 400 });
      }
      values.push(salary);
      updates.push(`salary = $${values.length}`);
    }
    if (body.defaultLocationId !== undefined) {
      // Clearing it is valid: someone with no fixed branch falls back to GPS.
      const locId =
        body.defaultLocationId === null || body.defaultLocationId === '' ? null : Number(body.defaultLocationId);
      if (locId !== null && (!Number.isInteger(locId) || locId <= 0)) {
        return NextResponse.json({ error: 'Invalid defaultLocationId' }, { status: 400 });
      }
      values.push(locId);
      updates.push(`default_location_id = $${values.length}`);
    }

    if (body.cardUid !== undefined) {
      // Typed from the device's screen ("Unknown card A1B2C3D4"); how the first
      // manager card gets linked. Empty clears it.
      const uid = body.cardUid === null || body.cardUid === '' ? null : normalizeCardUid(body.cardUid);
      if (body.cardUid && !uid) return NextResponse.json({ error: 'Card UID should be 8, 14 or 20 hex characters' }, { status: 400 });
      values.push(uid);
      updates.push(`attendance_card_uid = $${values.length}`);
    }
    if (body.unlinkDevice) {
      // The template stays on the sensor until the slot is reused, which
      // overwrites it; with no slot here it can never match anyone.
      updates.push('attendance_card_uid = NULL', 'attendance_finger_slot = NULL');
    }

    if (body.enroll !== undefined) {
      // Run at the device after a manager taps their card; expires so a
      // forgotten request cannot be picked up days later.
      const kind = body.enroll?.kind;
      const deviceId = Number(body.enroll?.deviceId);
      if (!['both', 'card', 'finger'].includes(kind) || !Number.isInteger(deviceId) || deviceId <= 0) {
        return NextResponse.json({ error: 'Pick a device' }, { status: 400 });
      }
      const set = await sql(
        `UPDATE stock_kiosk_devices
            SET enroll_user_id = $1, enroll_kind = $2, enroll_expires_at = ${IST_NOW} + INTERVAL '10 minutes'
          WHERE id = $3 AND is_active
            AND EXISTS (SELECT 1 FROM stock_app_users WHERE id = $1 AND status = 'active')
          RETURNING id`,
        [userId, kind, deviceId]
      );
      if (!set[0]) return NextResponse.json({ error: 'Device or employee not found' }, { status: 404 });
      if (!updates.length) return NextResponse.json({ ok: true });
    }

    if (!updates.length) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });

    values.push(userId);
    const rows = await sql(
      `UPDATE stock_app_users SET ${updates.join(', ')}, updated_at = ${IST_NOW}
        WHERE id = $${values.length}
        RETURNING id, name, tracks_attendance, salary, default_location_id, attendance_card_uid, attendance_finger_slot`,
      values
    );
    if (!rows[0]) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });

    return NextResponse.json({
      employee: {
        id: Number(rows[0].id),
        name: rows[0].name,
        tracksAttendance: rows[0].tracks_attendance !== false,
        salary: rows[0].salary === null ? null : Number(rows[0].salary),
        defaultLocationId: rows[0].default_location_id === null ? null : Number(rows[0].default_location_id),
        hasFinger: rows[0].attendance_finger_slot !== null,
        hasCard: rows[0].attendance_card_uid !== null,
        cardUid: rows[0].attendance_card_uid,
      },
    });
  } catch (error) {
    if (error?.code === '23505') {
      return NextResponse.json({ error: 'That card is already linked to someone else' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to update employee', detail: error.message }, { status: 500 });
  }
});
