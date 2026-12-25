// Attendance + payroll arithmetic. Pure — no db/session/React imports — so
// client components, API routes and lib/attendance.test.mjs can all import it.
// Same arrangement as lib/stock-roles.mjs.
//
// Two things bite here and are handled at every boundary:
//   1. NUMERIC columns come back from the Neon driver as STRINGS. Everything
//      numeric is pushed through num() before arithmetic. This is the same
//      reason lib/stock-sqft.js exists.
//   2. Money must not carry float noise into a NUMERIC column, so every rupee
//      figure this module returns is rounded to 2 dp.

export const DEFAULT_SETTINGS = {
  shift_start: '09:30',
  shift_end: '19:00',
  full_day_minutes: 480,
  half_day_minutes: 240,
  grace_minutes: 15,
  weekly_off_dow: 0,
  overtime_multiplier: 1.5,
  geofence_radius_m: 200,
  require_selfie: false,
  device_needs_card: true,
  phone_punch: true,
  require_recent_app: false,
};

// Punch selfies. These two live here, in the pure module, because both the
// Next.js runtime (lib/attendance-selfie.mjs) and the standalone nightly purge
// (netlify/functions/purge-selfies.mjs) need them and neither can import the
// other's world.
export const SELFIE_STORE_NAME = 'attendance-selfies';
// Long enough to settle a payroll dispute, short enough that we are not sitting
// on years of staff photographs.
export const SELFIE_RETENTION_DAYS = 90;

// Stamped into the note of a punch the system closed because nobody clocked
// out. Pure-module so the client can spot these rows and flag them for review.
export const AUTO_CLOSED_NOTE = 'Auto-closed: no clock-out';

/**
 * A card's UID as the device prints it: hex, upper case, no separators. Typed
 * by hand from the device's screen, so spaces and colons are forgiven. Card
 * UIDs are 4, 7 or 10 bytes; anything else is a typo. Null when invalid.
 */
export function normalizeCardUid(value) {
  const hex = String(value ?? '').replace(/[\s:-]/g, '').toUpperCase();
  return /^[0-9A-F]+$/.test(hex) && [8, 14, 20].includes(hex.length) ? hex : null;
}

/** An auto-closed punch nobody has looked at yet — any manager edit clears it. */
export function needsReview(entry) {
  return Boolean(entry && !entry.edited_by && String(entry.note || '').includes(AUTO_CLOSED_NOTE));
}

export function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * A boolean that survives the round trip. The driver hands back a real boolean,
 * but the settings PUT merges raw form values, and Boolean('false') is true —
 * which would silently turn a switch ON when a manager turned it off.
 */
export function bool(value, fallback = false) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'string') return value === 'true' || value === 'on' || value === '1';
  return Boolean(value);
}

export function money(value) {
  return Math.round(num(value) * 100) / 100;
}

/**
 * One shape for a shift time, "HH:MM".
 *
 * A TIME column arrives from the driver as "09:30:00"; an <input type="time">
 * sends "09:30". The settings PUT merges the two — it validates the result of
 * `{ ...loadSettings(), ...body }` — so a manager who saved without retyping
 * both shift times sent the seconds straight back and was rejected by the
 * route's HH:MM check. Settling on one shape here fixes every caller at once.
 *
 * Only a well-formed HH:MM:SS is trimmed. Anything else passes through
 * UNCHANGED rather than falling back to a default: these times drive payroll,
 * and the route is meant to reject a typo, not silently replace it with 09:30.
 */
export function clockValue(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const match = /^(\d{2}:\d{2}):\d{2}$/.exec(String(value));
  return match ? match[1] : String(value);
}

/** Fill in any missing/garbage setting from the defaults, coercing driver strings. */
export function normalizeSettings(settings) {
  const s = settings || {};
  return {
    shift_start: clockValue(s.shift_start, DEFAULT_SETTINGS.shift_start),
    shift_end: clockValue(s.shift_end, DEFAULT_SETTINGS.shift_end),
    full_day_minutes: num(s.full_day_minutes, DEFAULT_SETTINGS.full_day_minutes),
    half_day_minutes: num(s.half_day_minutes, DEFAULT_SETTINGS.half_day_minutes),
    grace_minutes: num(s.grace_minutes, DEFAULT_SETTINGS.grace_minutes),
    weekly_off_dow: num(s.weekly_off_dow, DEFAULT_SETTINGS.weekly_off_dow),
    overtime_multiplier: num(s.overtime_multiplier, DEFAULT_SETTINGS.overtime_multiplier),
    geofence_radius_m: num(s.geofence_radius_m, DEFAULT_SETTINGS.geofence_radius_m),
    require_selfie: bool(s.require_selfie, DEFAULT_SETTINGS.require_selfie),
    device_needs_card: bool(s.device_needs_card, DEFAULT_SETTINGS.device_needs_card),
    phone_punch: bool(s.phone_punch, DEFAULT_SETTINGS.phone_punch),
    require_recent_app: bool(s.require_recent_app, DEFAULT_SETTINGS.require_recent_app),
  };
}

/**
 * Worked minutes for one entry. An entry that is still open counts 0 — an
 * in-progress shift is not yet worked time, and letting it accrue would make
 * every report depend on when it was run.
 */
export function entryMinutes(entry) {
  if (!entry || !entry.clock_in_at || !entry.clock_out_at) return 0;

  const inAt = new Date(entry.clock_in_at).getTime();
  const outAt = new Date(entry.clock_out_at).getTime();
  if (!Number.isFinite(inAt) || !Number.isFinite(outAt) || outAt <= inAt) return 0;

  const gross = (outAt - inAt) / 60000;
  const breaks = num(entry.break_seconds) / 60;
  return Math.max(0, Math.round(gross - breaks));
}

/** Minutes elapsed on a still-open entry, for the live "you have been in for..." counter. */
export function openEntryMinutes(entry, now = new Date()) {
  if (!entry || !entry.clock_in_at || entry.clock_out_at) return 0;

  const inAt = new Date(entry.clock_in_at).getTime();
  if (!Number.isFinite(inAt)) return 0;

  let breaks = num(entry.break_seconds);
  if (entry.break_started_at) {
    const breakAt = new Date(entry.break_started_at).getTime();
    if (Number.isFinite(breakAt)) breaks += Math.max(0, (now.getTime() - breakAt) / 1000);
  }
  return Math.max(0, Math.round((now.getTime() - inAt) / 60000 - breaks / 60));
}

function minutesIntoDay(date) {
  const d = new Date(date);
  return Number.isFinite(d.getTime()) ? d.getHours() * 60 + d.getMinutes() : null;
}

function parseClock(hhmm) {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''));
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Classify one day's worked minutes against the company-wide rules.
 * Late is measured from shift_start plus the grace period; overtime from
 * full_day_minutes. Both are reported in minutes so the caller can format.
 */
export function classifyDay(minutes, clockInAt, settings) {
  const cfg = normalizeSettings(settings);
  const worked = Math.max(0, num(minutes));

  let status = 'absent';
  if (worked >= cfg.full_day_minutes) status = 'present';
  else if (worked >= cfg.half_day_minutes) status = 'half_day';

  const shiftStart = parseClock(cfg.shift_start);
  const arrived = clockInAt ? minutesIntoDay(clockInAt) : null;
  const lateMinutes =
    shiftStart !== null && arrived !== null
      ? Math.max(0, arrived - shiftStart - cfg.grace_minutes)
      : 0;

  return {
    status,
    isLate: lateMinutes > 0,
    lateMinutes,
    overtimeMinutes: Math.max(0, worked - cfg.full_day_minutes),
    workedMinutes: worked,
  };
}

/**
 * A coordinate that is actually present. Number(null) and Number('') are both
 * 0, which is a real place in the Gulf of Guinea — coercing a missing reading
 * that way would flag every GPS-denied punch as outside the fence.
 */
function coord(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Great-circle distance in metres, or null if any coordinate is missing. */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const a1 = coord(lat1);
  const o1 = coord(lng1);
  const a2 = coord(lat2);
  const o2 = coord(lng2);
  if ([a1, o1, a2, o2].some((v) => v === null)) return null;

  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(a2 - a1);
  const dLng = toRad(o2 - o1);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a1)) * Math.cos(toRad(a2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

/**
 * A latitude/longitude that a browser actually reported. Rejects out-of-range
 * and non-numeric values before they reach a NUMERIC(9,6) column, rounds to the
 * column's precision, and treats a missing reading as missing rather than 0,0.
 * Note 0 IS a valid coordinate, so the check is for absence, not falsiness.
 */
export function readCoordinate(value, limit) {
  const n = coord(value);
  if (n === null || Math.abs(n) > limit) return null;
  return Math.round(n * 1e6) / 1e6;
}

export function readLatLng(body) {
  return {
    lat: readCoordinate(body?.lat, 90),
    lng: readCoordinate(body?.lng, 180),
  };
}

/**
 * The anchored location closest to a GPS fix, as { location, distance }.
 *
 * This is how a punch gets attributed once there is more than one site: the
 * employee never picks a branch, their coordinates do. Locations with no
 * coordinates are skipped — an un-anchored site cannot be "nearest" to
 * anything, and including it would silently swallow punches.
 *
 * Returns null when there is no fix or nothing anchored to compare against.
 * Being far from the nearest site is NOT an error: the punch is attributed
 * there and flagged, which is what a manager needs to see.
 */
export function nearestLocation(lat, lng, locations = []) {
  let best = null;

  for (const location of locations) {
    const distance = haversineMeters(lat, lng, location?.latitude, location?.longitude);
    if (distance === null) continue;
    if (!best || distance < best.distance) best = { location, distance };
  }

  return best;
}

/**
 * Whether this branch can be geofenced at all — i.e. somebody anchored it to a
 * coordinate. An un-anchored location has nothing to measure against.
 */
export function hasGeofence(location) {
  return coord(location?.latitude) !== null && coord(location?.longitude) !== null;
}

/**
 * Whether a punch must be REFUSED because no position was supplied.
 *
 * Missing coordinates used to be treated as "cannot prove anything" and waved
 * through, which made declining the browser's location prompt the easiest way
 * to punch: one tap on Block and a punch from another continent was recorded
 * with is_outside_geofence = false, indistinguishable from standing in the
 * showroom. A silent bypass is worse than a blocked punch somebody can retry.
 *
 * The rule is narrow on purpose. It bites ONLY when the branch has coordinates
 * to check against — an un-anchored location, or a punch that could not be
 * attributed to any branch, is still recorded, because refusing there would
 * block people over configuration they cannot see or fix.
 *
 * Note this covers a MISSING position, not a distant one. A punch from far away
 * still succeeds and is flagged: a real coordinate is evidence a manager can
 * act on, and there are legitimate reasons to be off-site. An absent one is not
 * evidence of anything.
 */
export function isMissingRequiredPosition(lat, lng, location) {
  if (!hasGeofence(location)) return false;
  return coord(lat) === null || coord(lng) === null;
}

/**
 * Outside the fence only when we can actually prove it. Missing coordinates on
 * either side (location not configured, un-anchored branch) is NOT a violation
 * — those punches are recorded and flagged, never blocked. A punch that is
 * missing a position at an ANCHORED branch never reaches here; see
 * isMissingRequiredPosition above.
 */
export function isOutsideGeofence(lat, lng, location, settings) {
  const distance = haversineMeters(lat, lng, location?.latitude, location?.longitude);
  if (distance === null) return false;
  return distance > normalizeSettings(settings).geofence_radius_m;
}

/**
 * A DATE column as "YYYY-MM-DD". The pg driver hands back a Date built at LOCAL
 * midnight, so two wrong answers are easy here:
 *   String(date)        -> "Fri Sep 01 2026 …", which slices to "Fri Sep 01"
 *   date.toISOString()  -> shifts back a day anywhere east of UTC (IST is +5:30,
 *                          so local midnight on the 1st is 18:30 UTC on Aug 31)
 * Read the local calendar fields instead. Strings pass through untouched.
 */
export function toIsoDate(value) {
  if (!value) return '';
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return String(value).slice(0, 10);
}

/**
 * The business day in IST as "YYYY-MM-DD" — what work_date holds. Not the
 * browser's or server's local date (a day off for anyone travelling), and not
 * toISOString(), which is still yesterday until 05:30 IST.
 */
export function istToday(now = new Date()) {
  const ist = new Date(now.getTime() + 330 * 60000);
  return ist.toISOString().slice(0, 10);
}

/** The current IST month, "YYYY-MM". */
export function istMonth(now = new Date()) {
  return istToday(now).slice(0, 7);
}

/** "YYYY-MM" -> { year, month } (month 1-12), or null if malformed. */
export function parseMonth(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!match) return null;
  const year = Number(match[1]);
  const mon = Number(match[2]);
  if (mon < 1 || mon > 12) return null;
  return { year, month: mon };
}

/** All "YYYY-MM-DD" dates in a month, in order. */
export function monthDates(month) {
  const parsed = parseMonth(month);
  if (!parsed) return [];

  const days = new Date(Date.UTC(parsed.year, parsed.month, 0)).getUTCDate();
  const mm = String(parsed.month).padStart(2, '0');
  return Array.from({ length: days }, (_, i) => `${parsed.year}-${mm}-${String(i + 1).padStart(2, '0')}`);
}

/** Day of week for a "YYYY-MM-DD" string, 0=Sunday. Parsed as UTC so the
 *  server's timezone cannot shift a date across a boundary. */
export function dayOfWeek(isoDate) {
  return new Date(`${isoDate}T00:00:00Z`).getUTCDay();
}

/**
 * Payroll denominator: calendar days minus the weekly off minus holidays.
 * A holiday that lands on the weekly off is not subtracted twice.
 */
export function workingDaysInMonth(month, holidays = [], settings) {
  const cfg = normalizeSettings(settings);
  const holidaySet = new Set((holidays || []).map((h) => toIsoDate(h?.holiday_date ?? h)));

  return monthDates(month).filter(
    (date) => dayOfWeek(date) !== cfg.weekly_off_dow && !holidaySet.has(date)
  ).length;
}

/** Every "YYYY-MM-DD" covered by an approved leave request, clipped to the month. */
export function leaveDatesInMonth(month, leaveRequests = []) {
  const dates = new Set(monthDates(month));
  const paid = new Set();
  const unpaid = new Set();

  for (const request of leaveRequests || []) {
    if (request?.status !== 'approved') continue;

    const from = toIsoDate(request.from_date);
    const to = toIsoDate(request.to_date);
    if (!from || !to) continue;

    const bucket = request.leave_type === 'unpaid' ? unpaid : paid;
    for (const date of dates) {
      if (date >= from && date <= to) bucket.add(date);
    }
  }

  // Paid wins if a date is somehow covered by both.
  for (const date of paid) unpaid.delete(date);
  return { paid, unpaid };
}

// From December 2026 a day pays for the time worked, in full 15-minute blocks,
// up to a full day; there is no overtime and a half day is only a label.
// Earlier months keep the rule they were paid by: payroll is recomputed on
// every read, so changing them would rewrite pay already given.
const QUARTER_PAY_FROM = '2026-12';

/** Whether a "YYYY-MM" month is paid by the quarter hour, without overtime. */
export function paysByQuarter(month) {
  return String(month) >= QUARTER_PAY_FROM;
}

/** Minutes one day pays for: full 15-minute blocks, and never more than a full day. */
export function paidDayMinutes(worked, settings) {
  const full = normalizeSettings(settings).full_day_minutes;
  const minutes = Math.max(0, num(worked));
  return minutes >= full ? full : Math.floor(minutes / 15) * 15;
}

/**
 * Monthly pay from a monthly salary, prorated by days actually worked.
 *
 *   perDay  = salary / workingDaysInMonth
 *   base    = perDay x (presentDays + paidLeaveDays + halfDays/2)
 *   otRate  = (perDay / fullDayHours) x overtimeMultiplier, per hour
 *
 * A half day earns half. A month paid by the quarter hour (paysByQuarter)
 * passes its paid time as a fraction of days in presentDays, with no half days
 * and no overtime. Unpaid leave and absences simply do not earn, so
 * "deductions" is reported for the payslip rather than subtracted twice.
 */
export function monthlyPay({
  salary,
  workingDays,
  presentDays = 0,
  halfDays = 0,
  paidLeaveDays = 0,
  overtimeMinutes = 0,
  settings,
} = {}) {
  const cfg = normalizeSettings(settings);
  const monthlySalary = num(salary);
  const divisor = num(workingDays);

  if (divisor <= 0 || monthlySalary <= 0) {
    return { perDay: 0, paidDays: 0, earnedBase: 0, overtimePay: 0, deductions: 0, netPay: 0 };
  }

  const perDay = monthlySalary / divisor;
  const paidDays = num(presentDays) + num(paidLeaveDays) + num(halfDays) / 2;

  const fullDayHours = cfg.full_day_minutes / 60;
  const overtimeRate = fullDayHours > 0 ? (perDay / fullDayHours) * cfg.overtime_multiplier : 0;
  const overtimePay = (num(overtimeMinutes) / 60) * overtimeRate;

  const earnedBase = perDay * paidDays;

  return {
    perDay: money(perDay),
    paidDays: Math.round(paidDays * 100) / 100,
    earnedBase: money(earnedBase),
    overtimePay: money(overtimePay),
    // What the absent/unpaid days cost them, for the payslip line.
    deductions: money(Math.max(0, monthlySalary - earnedBase)),
    netPay: money(earnedBase + overtimePay),
  };
}

/**
 * Roll a month of entries for ONE employee into the payroll inputs.
 * Entries are grouped by work_date first: two sessions in a day are one day.
 *
 * `today` ("YYYY-MM-DD", optional) is the cutoff for a month in progress: days
 * after it — and today itself until a shift has closed — are 'upcoming', not
 * absent, and do not count toward absentDays or deductions. Omit it (or pass a
 * date past the month's end) and every day counts, as for a finished month.
 * Pay is unaffected either way; it only ever counts what was earned.
 */
export function summarizeMonth({ month, entries = [], leaveRequests = [], holidays = [], settings, salary, today = null } = {}) {
  const cfg = normalizeSettings(settings);
  const byQuarter = paysByQuarter(month);
  const byDate = new Map();

  for (const entry of entries) {
    if (entry?.is_active === false) continue;
    const date = toIsoDate(entry?.work_date);
    if (!date) continue;

    const existing = byDate.get(date) || { minutes: 0, firstIn: null };
    existing.minutes += entryMinutes(entry);
    if (!existing.firstIn || new Date(entry.clock_in_at) < new Date(existing.firstIn)) {
      existing.firstIn = entry.clock_in_at;
    }
    byDate.set(date, existing);
  }

  const { paid: paidLeave, unpaid: unpaidLeave } = leaveDatesInMonth(month, leaveRequests);
  const workingDays = workingDaysInMonth(month, holidays, cfg);
  const holidaySet = new Set((holidays || []).map((h) => toIsoDate(h?.holiday_date ?? h)));

  const days = [];
  let presentDays = 0;
  let halfDays = 0;
  let lateDays = 0;
  let overtimeMinutes = 0;
  let workedMinutes = 0;
  let paidMinutes = 0;
  // The absentDays arithmetic below, restricted to days that have happened.
  let elapsedWorkingDays = 0;
  let elapsedLeaveDays = 0;
  // Leave earns (or costs) only working days actually taken as leave: a
  // Sunday or holiday inside a leave is paid anyway through the working-day
  // divisor, and a leave day someone came in for is already a present day.
  let paidLeaveDays = 0;
  let unpaidLeaveDays = 0;

  for (const date of monthDates(month)) {
    const day = byDate.get(date);
    const isWeeklyOff = dayOfWeek(date) === cfg.weekly_off_dow;
    const isHoliday = holidaySet.has(date);
    const verdict = classifyDay(day?.minutes || 0, day?.firstIn, cfg);
    if (byQuarter) verdict.overtimeMinutes = 0;
    const pending = Boolean(today) && (date > today || (date === today && !(day?.minutes > 0)));

    let status = verdict.status;
    if (!day || pending) {
      if (paidLeave.has(date)) status = 'paid_leave';
      else if (unpaidLeave.has(date)) status = 'unpaid_leave';
      else if (isWeeklyOff) status = 'weekly_off';
      else if (isHoliday) status = 'holiday';
      else if (pending) status = 'upcoming';
    }

    const workingDay = !isWeeklyOff && !isHoliday;
    if (workingDay && status === 'paid_leave') paidLeaveDays += 1;
    if (workingDay && status === 'unpaid_leave') unpaidLeaveDays += 1;
    if (!pending && workingDay) {
      elapsedWorkingDays += 1;
      if (status === 'paid_leave' || status === 'unpaid_leave') elapsedLeaveDays += 1;
    }

    if (status === 'present') presentDays += 1;
    if (status === 'half_day') halfDays += 1;
    if (verdict.isLate && day) lateDays += 1;
    overtimeMinutes += verdict.overtimeMinutes;
    workedMinutes += verdict.workedMinutes;
    paidMinutes += paidDayMinutes(verdict.workedMinutes, cfg);

    // verdict carries its own `status`; spread it FIRST so the leave/weekly-off
    // status computed above wins.
    days.push({ ...verdict, date, status });
  }

  const pay = monthlyPay({
    salary,
    workingDays,
    presentDays: byQuarter ? paidMinutes / cfg.full_day_minutes : presentDays,
    halfDays: byQuarter ? 0 : halfDays,
    paidLeaveDays,
    overtimeMinutes,
    settings: cfg,
  });

  return {
    month,
    workingDays,
    presentDays,
    halfDays,
    lateDays,
    absentDays: Math.max(0, elapsedWorkingDays - presentDays - halfDays - elapsedLeaveDays),
    paidLeaveDays,
    unpaidLeaveDays,
    workedMinutes,
    // Time that earned pay; null in a month paid by the day.
    paidMinutes: byQuarter ? paidMinutes : null,
    overtimeMinutes,
    days,
    ...pay,
    // What the days so far cost them. A finished month keeps monthlyPay's own
    // figure; a month in progress prorates the salary to the days elapsed.
    deductions:
      elapsedWorkingDays >= workingDays || workingDays <= 0
        ? pay.deductions
        : money(Math.max(0, (num(salary) * elapsedWorkingDays) / workingDays - pay.earnedBase)),
  };
}

/** "7h 30m" for display. */
export function formatMinutes(minutes) {
  const total = Math.max(0, Math.round(num(minutes)));
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`;
}
