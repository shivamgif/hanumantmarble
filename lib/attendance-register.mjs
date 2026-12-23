import { classifyDay, dayOfWeek, monthDates, needsReview, openEntryMinutes } from './attendance.mjs';
import { formatDay } from './dates.mjs';

export function shiftDate(date, days) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function periodDates(date, period) {
  if (period === 'month') return monthDates(date.slice(0, 7));
  if (period === 'week') {
    const monday = shiftDate(date, -((dayOfWeek(date) + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => shiftDate(monday, i));
  }
  return [date];
}

export function adjacentDate(date, period, direction) {
  if (period !== 'month') return shiftDate(date, direction * (period === 'week' ? 7 : 1));
  const first = new Date(date.slice(0, 7) + '-01T00:00:00Z');
  first.setUTCMonth(first.getUTCMonth() + direction);
  return first.toISOString().slice(0, 10);
}

export const displayDate = (date, year = true) => formatDay(date, { year });

export function duration(minutes) {
  if (!minutes) return '—';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h && h + 'h', m && m + 'm'].filter(Boolean).join(' ');
}

// Wire timestamps are IST wall time. Open shifts are estimates for display only.
export function liveMinutes(entry, now) {
  return openEntryMinutes(
    {
      ...entry,
      clock_in_at: entry.clock_in_at + '+05:30',
      break_started_at: entry.break_started_at && entry.break_started_at + '+05:30',
    },
    now
  );
}

// The API orders punches newest first, with id breaking ties. Only the first
// arrival of a work day can be late, matching the calendar and payroll.
export function dailyArrivals(entries, settings) {
  const first = new Map();
  for (const row of entries) first.set(row.user_id + ':' + row.work_date, row);
  return entries.map((row) => {
    const arrival = first.get(row.user_id + ':' + row.work_date) === row;
    const lateMinutes = arrival ? classifyDay(0, row.clock_in_at, settings).lateMinutes : 0;
    return { ...row, lateMinutes, isLate: lateMinutes > 0 };
  });
}

export function buildRegister({ entries, settings, holidays, leave }, employees, dates, today, now) {
  const people = new Map(employees.filter((e) => e.tracksAttendance).map((e) => [e.id, e]));
  const punches = new Map();
  for (const row of entries) {
    // Keep historical records visible even when tracking has since been disabled.
    if (!people.has(row.user_id)) people.set(row.user_id, { id: row.user_id, name: row.user_name });
    const key = row.user_id + ':' + row.work_date;
    if (!punches.has(key)) punches.set(key, []);
    punches.get(key).push(row);
  }

  return Array.from(people.values(), (person) => {
    const absences = leave.filter((l) => Number(l.user_id) === person.id);
    const days = dates.map((date) => {
      const rows = punches.get(person.id + ':' + date) || [];
      const last = rows[0];
      const first = rows.at(-1);
      const closed = rows.reduce((sum, r) => sum + r.workedMinutes, 0);
      const running = last?.isOpen && date === today;
      const review = rows.some(needsReview) || (last?.isOpen && date < today);
      let status;
      if (running) status = last.break_started_at ? 'onBreak' : 'onDuty';
      else if (last?.isOpen) status = 'review';
      else if (first) {
        const verdict = classifyDay(closed, first.clock_in_at, settings);
        status = verdict.status === 'half_day' ? 'halfDay' : verdict.status;
        if (status === 'absent' && date === today) status = 'shortHours';
      } else if (!person.tracksAttendance) status = 'untracked';
      else if (absences.some((l) => l.from_date <= date && date <= l.to_date)) status = 'leave';
      else if (dayOfWeek(date) === settings.weekly_off_dow) status = 'weeklyOff';
      else if (holidays.includes(date)) status = 'holiday';
      else status = date < today ? 'absent' : date === today ? 'noPunch' : 'upcoming';
      return {
        date,
        rows,
        status,
        review,
        running,
        late: first?.lateMinutes || 0,
        clockIn: first?.clock_in_at,
        clockOut: last?.clock_out_at,
        breakMinutes: Math.round(rows.reduce((sum, r) => sum + r.break_seconds, 0) / 60),
        worked: closed + (running ? liveMinutes(last, now) : 0),
      };
    });
    const counts = { allStaff: 1, late: 0, onDuty: 0 };
    let worked = 0;
    for (const day of days) {
      counts[day.status] = (counts[day.status] || 0) + 1;
      if (day.status === 'onBreak') counts.onDuty++;
      if (day.rows.length && !day.rows[0].isOpen) counts.clockedOut = (counts.clockedOut || 0) + 1;
      if (day.late) counts.late++;
      worked += day.worked;
    }
    return { person, days, counts, worked };
  });
}
