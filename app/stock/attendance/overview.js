'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  MapPinOff,
  Pencil,
  Plus,
  Search,
} from 'lucide-react';
import { format } from 'date-fns';
import { useAttendanceText } from '@/lib/attendance-i18n';
import { formatMinutes, istMonth, istToday } from '@/lib/attendance.mjs';
import { adjacentDate, buildRegister, displayDate, duration, periodDates } from '@/lib/attendance-register.mjs';
import { Calendar } from '@/components/ui/calendar';
import { MonthPicker } from '@/components/ui/month-picker';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { SwipeAction, SwipeRow } from '@/components/ui/swipe-row';
import {
  AttendanceTimesheet,
  clockTime,
  exportPunches,
  PunchList,
  usePunches,
} from '../components/attendance-timesheet';
import { exportToCSV, segmentClass } from '../lib/stock-utils';
import { Segments } from '../components/tab-track';
import styles from './attendance.module.css';

const PERIODS = ['day', 'week', 'month'];
const TOTALS = ['present', 'halfDay', 'absent', 'leave', 'late'];

function PeriodPicker({ date, dates, period, today, onDate, onPeriod }) {
  const t = useAttendanceText();
  const [open, setOpen] = useState(false);
  const current = dates.includes(today);
  const label = period === 'week' ? displayDate(dates[0], false) + ' – ' + displayDate(dates[6]) : displayDate(date);
  const move = (n) => onDate(adjacentDate(date, period, n));
  return (
    <div className={styles.period}>
      <div className={styles.stepper}>
        <button className={styles.icon} aria-label={t('previous')} onClick={() => move(-1)}>
          <ChevronLeft size={18} />
        </button>
        {period === 'month' ? (
          <MonthPicker
            value={date.slice(0, 7)}
            onChange={(m) => onDate(m + '-01')}
            max={istMonth()}
            className="border-none bg-transparent shadow-none"
          />
        ) : (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button className={styles.date}>
                <CalendarDays size={16} />
                {label}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto rounded-2xl p-0">
              <Calendar
                mode="single"
                selected={new Date(date + 'T12:00')}
                defaultMonth={new Date(date + 'T12:00')}
                today={new Date(today + 'T12:00')}
                disabled={{ after: new Date(today + 'T12:00') }}
                weekStartsOn={1}
                onSelect={(d) => {
                  if (d) onDate(format(d, 'yyyy-MM-dd'));
                  setOpen(false);
                }}
              />
            </PopoverContent>
          </Popover>
        )}
        <button className={styles.icon} disabled={current} aria-label={t('next')} onClick={() => move(1)}>
          <ChevronRight size={18} />
        </button>
      </div>
      <button
        className={styles.today}
        disabled={period === 'day' && current}
        onClick={() => {
          onPeriod('day');
          onDate(today);
        }}
      >
        {t('today')}
      </button>
      <Segments className={styles.segments} aria-label={t('period')}>
        {PERIODS.map((p) => (
          <button key={p} type="button" aria-pressed={period === p} onClick={() => onPeriod(p)} className={segmentClass(period === p)}>
            {t(p)}
          </button>
        ))}
      </Segments>
    </div>
  );
}

function Reviews({ data, today, onEdit }) {
  const t = useAttendanceText();
  const pending = [...data.needsReview, ...data.onDuty.filter((r) => r.work_date < today)];
  if (!pending.length) return null;
  return (
    <details className={styles.reviews}>
      <summary>
        <AlertCircle size={17} />
        {t('reviewCount', { n: pending.length })}
        <ChevronRight size={16} />
      </summary>
      {pending.map((entry) => (
        <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
          <div>
            <strong>{entry.user_name}</strong> · {displayDate(entry.work_date)} · {clockTime(entry.clock_in_at)} –{' '}
            {clockTime(entry.clock_out_at)}
            <p className="text-xs">{t(entry.clock_out_at ? 'autoClosed' : 'missingOut')}</p>
          </div>
          {onEdit && (
            <button className={styles.tool} onClick={() => onEdit(entry)}>
              {t('review')}
            </button>
          )}
        </div>
      ))}
    </details>
  );
}

function ExportMenu({ visible, dates, entries }) {
  const t = useAttendanceText();
  const [open, setOpen] = useState(false);
  const days = visible.flatMap(({ person, days }) =>
    days.filter((d) => !['upcoming', 'untracked'].includes(d.status)).map((day) => ({ ...day, name: person.name }))
  );

  const range = dates.length === 1 ? dates[0] : dates[0] + '-' + dates.at(-1);
  function exportRegister() {
    setOpen(false);
    exportToCSV('register-' + range + '.csv', days, [
      { id: 'name', label: t('employee') },
      { id: 'date', label: t('date') },
      { label: t('status'), value: (d) => t(d.status) },
      { label: t('in'), value: (d) => clockTime(d.clockIn) },
      { label: t('out'), value: (d) => clockTime(d.clockOut) },
      { id: 'breakMinutes', label: 'Break (min)' },
      { id: 'late', label: 'Late (min)' },
      {
        label: t('worked'),
        value: (d) => (d.rows.length && !d.rows.some((e) => e.isOpen) ? formatMinutes(d.worked) : ''),
      },
    ]);
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className={styles.tool} disabled={!days.length} aria-label={t('export')}>
          <Download size={16} />
          <span>{t('export')}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-auto gap-1 rounded-2xl p-2 text-left text-sm">
        <button className="rounded-xl p-3 text-left hover:bg-muted" onClick={exportRegister}>
          {t('registerCSV')}
        </button>
        <button
          className="rounded-xl p-3 text-left hover:bg-muted disabled:opacity-50"
          disabled={!entries.length}
          onClick={() => {
            setOpen(false);
            exportPunches(range, entries);
          }}
        >
          {t('punchCSV')}
        </button>
      </PopoverContent>
    </Popover>
  );
}

const canEditDay = (person, day, onEdit) => Boolean(onEdit) && day.rows.length <= 1 && (day.rows.length > 0 || person.tracksAttendance);

/** Phones: a row each, saying only what is known. Tap for the month, swipe to add or change the day. */
function RegisterList({ visible, daily, onHistory, onEdit }) {
  const t = useAttendanceText();
  return (
    <ul className={styles.list} aria-label={t('title')}>
      {visible.map(({ person, days, worked, counts }) => {
        const day = days[0];
        const punched = days.some((d) => d.rows.length);
        const running = days.some((d) => d.running);
        const review = days.some((d) => d.review);
        const late = daily ? day.late : 0;
        return (
          <SwipeRow
            key={person.id}
            actions={(
              <>
                {daily && canEditDay(person, day, onEdit) ? (
                  <SwipeAction icon={punched ? Pencil : Plus} label={t(punched ? 'edit' : 'addEntry')} name={person.name} tone="primary"
                    onClick={() => onEdit(day.rows[0] || null, person.id, day.date)} />
                ) : null}
                <SwipeAction icon={CalendarClock} label={t('month')} name={person.name} onClick={() => onHistory(person)} />
              </>
            )}
          >
            <button type="button" className={styles.row} onClick={() => onHistory(person)}>
              <span className={styles.name}>
                {person.name}
                {days.some((d) => d.rows.some((r) => r.is_outside_geofence)) && <MapPinOff size={14} aria-label={t('outside')} />}
              </span>
              {punched && (worked || !review) ? (
                <strong>{running ? <span title={t('running')} aria-label={t('running')}>≈ </span> : null}{formatMinutes(worked)}</strong>
              ) : null}
              <span className={`${styles.meta} ${styles.status}`}>
                {daily ? <span data-status={day.status}>{t(day.status)}</span> : null}
                {daily && day.clockIn ? <span className={styles.times}>{clockTime(day.clockIn)}{day.clockOut ? ` – ${clockTime(day.clockOut)}` : ''}</span> : null}
                {late ? <span className={styles.late}>{duration(late)} {t('late')}</span> : null}
                {daily ? null : TOTALS.filter((key) => counts[key]).map((key) => (
                  <span key={key} className={key === 'late' ? styles.late : undefined}>{t(key)} {counts[key]}</span>
                ))}
                {review && (!daily || day.status !== 'review') ? <span className={styles.late}>{t('review')}</span> : null}
              </span>
            </button>
          </SwipeRow>
        );
      })}
    </ul>
  );
}

function Register({ visible, daily, onHistory, onEdit }) {
  const t = useAttendanceText();
  const columns = daily ? ['status', 'in', 'out', 'break', 'late'] : TOTALS;
  return (
    <table className={styles.register} data-daily={daily} aria-label={t('title')}>
      <thead>
        <tr>
          <th>
            {t('employee')}
            {!daily && <span className="ml-1 font-normal">· {t('days')}</span>}
          </th>
          {columns.map((key) => (
            <th key={key}>{t(key)}</th>
          ))}
          <th>{t('worked')}</th>
          <th aria-label={t('actions')} />
        </tr>
      </thead>
      <tbody>
        {visible.map(({ person, days, worked, counts }) => {
          const day = days[0];
          const punched = days.some((d) => d.rows.length);
          const running = days.some((d) => d.running);
          const review = days.some((d) => d.review);
          const canEdit = daily && canEditDay(person, day, onEdit);
          const Action = canEdit ? (punched ? Pencil : Plus) : ChevronRight;
          const history = () => onHistory(person);
          const status = day.status;
          return (
            <tr key={person.id} onClick={history} data-daily={daily}>
              <th scope="row">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    history();
                  }}
                >
                  {person.name}
                  {days.some((d) => d.rows.some((r) => r.is_outside_geofence)) && (
                    <MapPinOff size={14} aria-label={t('outside')} />
                  )}
                </button>
                {review && (!daily || status !== 'review') && <small className={styles.late}>{t('review')}</small>}
              </th>
              {daily ? (
                <>
                  <td className={styles.status}>
                    <span data-status={status}>{t(status)}</span>
                  </td>
                  <td className={styles.clockIn} data-empty={!day.clockIn}>
                    {clockTime(day.clockIn)}
                  </td>
                  <td className={styles.clockOut} data-empty={!day.clockOut}>
                    {clockTime(day.clockOut)}
                  </td>
                  <td data-empty={!day.breakMinutes}>{duration(day.breakMinutes)}</td>
                  <td className={day.late ? styles.late : styles.emptyLate}>
                    {duration(day.late)}
                  </td>
                </>
              ) : (
                TOTALS.map((key) => (
                  <td
                    key={key}
                    data-empty={!counts[key]}
                    className={key === 'late' && counts.late ? styles.late : undefined}
                  >
                    {counts[key] || '—'}
                  </td>
                ))
              )}
              <td className={styles.worked} data-empty={!(punched && (worked || !review))}>
                {running && (
                  <span title={t('running')} aria-label={t('running')}>
                    ≈{' '}
                  </span>
                )}
                {punched && (worked || !review) ? formatMinutes(worked) : '—'}
              </td>
              <td className={styles.action}>
                {canEdit ? (
                  <button
                    className={styles.icon}
                    aria-label={t(punched ? 'edit' : 'addEntry') + ' · ' + person.name}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit(day.rows[0] || null, person.id, day.date);
                    }}
                  >
                    <Action size={16} />
                  </button>
                ) : (
                  <ChevronRight size={16} aria-hidden="true" />
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function AttendanceOverview({ employees, initialPeriod, reloadKey, onEdit }) {
  const t = useAttendanceText();
  const [today, setToday] = useState(istToday);
  const [anchor, setAnchor] = useState(null);
  const [period, setPeriod] = useState(initialPeriod);
  const [filter, setFilter] = useState('allStaff');
  const [showPunches, setShowPunches] = useState(false);
  const [search, setSearch] = useState('');
  const [person, setPerson] = useState(null);
  const [month, setMonth] = useState(istMonth);
  const date = anchor || today;
  const dates = periodDates(date, period);
  const daily = period === 'day';
  const currentDay = daily && date === today;
  const query = 'userId=all&period=' + period + '&date=' + dates[0];
  const { data, error, retry, now } = usePunches(query, reloadKey, dates.includes(today));

  useEffect(() => {
    const timer = setInterval(() => setToday(istToday()), 60000);
    return () => clearInterval(timer);
  }, []);

  const metrics = currentDay
    ? ['allStaff', 'onDuty', 'clockedOut', 'noPunch', 'late', 'leave']
    : ['allStaff', ...TOTALS];
  const selected = metrics.includes(filter) ? filter : 'allStaff';
  const roster = data && employees ? buildRegister(data, employees, dates, today, now) : [];
  const matches = roster.filter(({ person }) => person.name.toLowerCase().includes(search.trim().toLowerCase()));
  const visible = matches.filter((r) => r.counts[selected]);
  const ids = new Set(visible.map((r) => r.person.id));
  const entries = data?.entries.filter((entry) => ids.has(entry.user_id)) || [];
  const closedMinutes = entries.reduce((sum, r) => sum + r.workedMinutes, 0);
  const listOpen = showPunches && entries.length > 0;
  if (daily) {
    // Group exceptions first, then active staff, then finished shifts.
    const rank = ({ days: [d] }) => (d.review ? 0 : d.running ? 1 : d.rows.length ? 2 : 3);
    visible.sort((a, b) => rank(a) - rank(b) || a.person.name.localeCompare(b.person.name));
  }
  function onHistory(employee) {
    setMonth(date.slice(0, 7));
    setPerson(employee);
  }
  function selectDate(d) {
    setAnchor(d >= today ? null : d);
    setFilter('allStaff');
    setShowPunches(false);
  }

  return (
    <>
      <div className={styles.toolbar}>
        <PeriodPicker
          {...{ date, dates, period, today }}
          onDate={selectDate}
          onPeriod={(p) => {
            setPeriod(p);
            setFilter('allStaff');
            setShowPunches(false);
          }}
        />
        <div className={styles.actions}>
          <label className={styles.search}>
            <Search size={16} />
            <input
              type="search"
              value={search}
              placeholder={t('employee')}
              aria-label={t('searchName')}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <ExportMenu visible={visible} dates={dates} entries={entries} />
          {onEdit && (
            <button
              className={styles.primary}
              aria-keyshortcuts="N"
              disabled={!employees}
              onClick={() => onEdit(null, undefined, daily ? date : undefined)}
            >
              <Plus size={17} />
              {t('addEntry')}
            </button>
          )}
        </div>
      </div>
      {data && <Reviews data={data} today={today} onEdit={onEdit} />}
      <section className={styles.surface}>
        {error ? (
          <p role="alert" className="p-6">
            {error}{' '}
            <button className="underline" onClick={retry}>
              {t('tryAgain')}
            </button>
          </p>
        ) : !data || !employees ? (
          <div className="space-y-4 p-5" aria-busy="true">
            <Skeleton className="h-16" />
            {Array.from({ length: 7 }, (_, i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        ) : (
          <>
            {!daily && <p className="px-4 pt-3 text-xs font-medium text-muted-foreground sm:px-6">{t('periodUnits')}</p>}
            <div className={styles.metrics} role="group" aria-label={t('filterStaff')}>
              {metrics.map((key) => (
                <button
                  key={key}
                  aria-pressed={selected === key}
                  onClick={() => {
                    setFilter(selected === key ? 'allStaff' : key);
                    setShowPunches(false);
                  }}
                >
                  <span>{t(key)}</span>
                  <strong>{matches.filter((r) => r.counts[key]).length}</strong>
                </button>
              ))}
            </div>
            {entries.length > 0 && (
              <div className={styles.summary}>
                <span>
                  {t('entryCount', { n: entries.length })} · {t('closedHours', { time: formatMinutes(closedMinutes) })}
                </span>
                <button type="button" aria-pressed={listOpen} onClick={() => setShowPunches(!listOpen)}>
                  {t(listOpen ? 'showRegister' : 'showPunches')} <ChevronRight size={14} />
                </button>
              </div>
            )}
            {listOpen ? (
              <PunchList rows={entries} now={now} team onEdit={onEdit} />
            ) : visible.length ? (
              <>
                <Register {...{ daily, visible, onEdit, onHistory }} />
                <RegisterList {...{ daily, visible, onEdit, onHistory }} />
              </>
            ) : (
              <div className="p-8 text-center text-sm text-muted-foreground" role="status">
                {t(roster.length ? 'noResults' : 'noStaff')}
                {(search || selected !== 'allStaff') && (
                  <button
                    className="ml-2 underline"
                    onClick={() => {
                      setSearch('');
                      setFilter('allStaff');
                    }}
                  >
                    {t('reset')}
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </section>
      <Sheet
        open={!!person}
        onOpenChange={(open) => {
          if (!open) setPerson(null);
        }}
      >
        <SheetContent className={styles.sheet}>
          <SheetHeader className="pr-6 text-left">
            <SheetTitle>{person?.name}</SheetTitle>
            <SheetDescription asChild>
              <div>
                <MonthPicker value={month} max={istMonth()} onChange={setMonth} className="rounded-full" />
              </div>
            </SheetDescription>
          </SheetHeader>
          {person && (
            <div className="mt-6">
              <AttendanceTimesheet month={month} userId={person.id} onEdit={onEdit} reloadKey={reloadKey} />
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
