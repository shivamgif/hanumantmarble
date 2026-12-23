import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_CLOSED_NOTE, DEFAULT_SETTINGS } from './attendance.mjs';
import {
  adjacentDate,
  buildRegister,
  dailyArrivals,
  duration,
  liveMinutes,
  periodDates,
} from './attendance-register.mjs';

const today = '2026-12-22';
const staff = [{ id: 1, name: 'A', tracksAttendance: true }];
const now = new Date('2026-12-22T12:15:00+05:30');
const entry = {
  user_id: 1,
  work_date: today,
  clock_in_at: today + 'T10:00:00',
  clock_out_at: today + 'T13:00:00',
  isOpen: false,
  workedMinutes: 180,
  break_seconds: 0,
};

function register(entries, dates = [today], other = {}, employees = staff) {
  return buildRegister(
    {
      entries: dailyArrivals(entries, DEFAULT_SETTINGS),
      holidays: [],
      leave: [],
      settings: DEFAULT_SETTINGS,
      ...other,
    },
    employees,
    dates,
    today,
    now
  );
}

test('weeks span months and years, month navigation does not skip February', () => {
  const week = periodDates('2027-01-01', 'week');
  assert.equal(week[0], '2026-12-28');
  assert.equal(week.at(-1), '2027-01-03');
  assert.equal(adjacentDate(week[0], 'week', 1), '2027-01-04');
  assert.equal(adjacentDate('2024-01-31', 'month', 1), '2024-02-01');
  assert.equal(periodDates('2024-02-03', 'month').length, 29);
  assert.equal(adjacentDate('2027-01-01', 'day', -1), '2026-12-31');
});

test('first arrival per employee sets lateness, split shifts add hours once', () => {
  const afternoon = {
    ...entry,
    clock_in_at: today + 'T14:00:00',
    clock_out_at: today + 'T19:00:00',
    workedMinutes: 300,
  };
  const [person] = register([afternoon, { ...entry, user_id: 2 }, entry]);
  assert.equal(person.worked, 480);
  assert.equal(person.counts.present, 1);
  assert.equal(person.counts.clockedOut, 1);
  assert.equal(person.counts.late, 1);
  assert.deepEqual(
    person.days[0].rows.map((r) => r.lateMinutes),
    [0, 15]
  );
  assert.equal(person.days[0].clockOut, afternoon.clock_out_at);
  assert.equal(duration(612), '10h 12m');
  assert.equal(duration(7), '7m');
});

test('running shifts use IST and pause for breaks, closed totals stay final', () => {
  const open = { ...entry, isOpen: true, clock_out_at: null, workedMinutes: 0, break_seconds: 900 };
  assert.equal(liveMinutes(open, now), 120);
  const [person] = register([{ ...open, break_started_at: today + 'T12:00:00' }]);
  assert.equal(person.days[0].status, 'onBreak');
  assert.equal(person.counts.onDuty, 1);
  assert.equal(person.worked, 105);
  assert.equal(person.days[0].rows[0].workedMinutes, 0);
});

test('approved leave, holidays, days off and pending days are not missing punches', () => {
  const dates = periodDates(today, 'week');
  const [person] = register([], dates, {
    holidays: [dates[3]],
    leave: [{ user_id: '1', from_date: dates[2], to_date: dates[2] }],
  });
  assert.deepEqual(
    person.days.map((d) => d.status),
    ['absent', 'noPunch', 'leave', 'holiday', 'upcoming', 'upcoming', 'weeklyOff']
  );
  assert.equal(person.counts.absent, 1);
  assert.equal(person.counts.noPunch, 1);
  assert.equal(
    register([], [today], { leave: [{ user_id: 1, from_date: dates[0], to_date: dates[2] }] })[0].days[0].status,
    'leave'
  );
});

test('stale clock-ins and automatic closures stay reviewable, without live time', () => {
  const date = '2026-12-21';
  const [person] = register(
    [{ ...entry, work_date: date, isOpen: true, workedMinutes: 0, clock_out_at: null }],
    [date]
  );
  assert.equal(person.days[0].status, 'review');
  assert.equal(person.counts.onDuty, 0);
  assert.equal(person.worked, 0);
  assert.equal(register([{ ...entry, note: AUTO_CLOSED_NOTE }])[0].days[0].review, true);
  assert.equal(register([{ ...entry, note: AUTO_CLOSED_NOTE, edited_by: 1 }])[0].days[0].review, false);
});

test('historical punches survive tracking changes without manufacturing absences', () => {
  const [person] = register([{ ...entry, user_name: 'A' }], ['2026-12-21', today], {}, []);
  assert.equal(person.worked, 180);
  assert.equal(person.days[0].status, 'untracked');
  assert.equal(person.days[1].status, 'shortHours');
});
