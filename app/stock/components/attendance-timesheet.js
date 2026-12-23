'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { Download, MapPinOff, Pencil } from 'lucide-react';
import { SwipeAction, SwipeRow } from '@/components/ui/swipe-row';
import { Skeleton } from '@/components/ui/skeleton';
import { formatMinutes, istMonth, istToday, needsReview } from '@/lib/attendance.mjs';
import { displayDate, duration, liveMinutes } from '@/lib/attendance-register.mjs';
import { useAttendanceText } from '@/lib/attendance-i18n';
import { CLASSES, exportToCSV } from '../lib/stock-utils';
import styles from '../attendance/attendance.module.css';

export const STATUS_STYLE = {
  present: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
  half_day: 'bg-amber-500/20 text-amber-900 dark:text-amber-300',
  absent: 'bg-rose-500/10 text-rose-800 dark:text-rose-300',
  paid_leave: 'bg-sky-500/15 text-sky-800 dark:text-sky-300',
  unpaid_leave: 'bg-sky-500/15 text-sky-800 dark:text-sky-300',
  weekly_off: 'bg-muted text-muted-foreground',
  holiday: 'bg-violet-500/15 text-violet-800 dark:text-violet-300',
  upcoming: 'text-muted-foreground ring-1 ring-inset ring-border/60',
};

function PunchSelfies({ row }) {
  const shots = [
    row.in_selfie_key ? { which: 'in', label: 'Clock-in photo' } : null,
    row.out_selfie_key ? { which: 'out', label: 'Clock-out photo' } : null,
  ].filter(Boolean);
  if (!shots.length) return null;

  return (
    <div className="flex shrink-0 -space-x-2">
      {shots.map((shot) => (
        <a
          key={shot.which}
          href={`/api/stock/attendance/selfie/${row.id}?which=${shot.which}`}
          target="_blank"
          rel="noopener noreferrer"
          title={shot.label}
        >
          <Image
            unoptimized
            width={36}
            height={36}
            src={`/api/stock/attendance/selfie/${row.id}?which=${shot.which}`}
            alt={`${shot.label} for ${row.user_name}`}
            loading="lazy"
            className="h-9 w-9 rounded-full border border-background object-cover ring-1 ring-border/60"
          />
        </a>
      ))}
    </div>
  );
}

/** The time part of an IST wall-clock string, without re-parsing it as a Date. */
export function clockTime(value) {
  if (!value) return '—';
  return String(value).slice(11, 16);
}

const COLUMNS = [
  { id: 'work_date', label: 'Date' },
  { id: 'user_name', label: 'Employee' },
  { id: 'in', label: 'In', value: (r) => clockTime(r.clock_in_at) },
  { id: 'out', label: 'Out', value: (r) => clockTime(r.clock_out_at) },
  { id: 'break', label: 'Break (min)', value: (r) => Math.round((r.break_seconds || 0) / 60) },
  { id: 'worked', label: 'Worked', value: (r) => (r.isOpen ? 'Open' : formatMinutes(r.workedMinutes)) },
  { id: 'late', label: 'Late (min)', value: (r) => r.lateMinutes || 0 },
  { id: 'source', label: 'Source' },
];

export function exportPunches(name, rows) {
  exportToCSV('attendance-' + name + '.csv', rows, COLUMNS);
}

// Keep current shifts up to date without replacing the table on each refresh.
// Key the result by query so a previous period can never be exported by mistake.
export function usePunches(query, reloadKey, live) {
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function load() {
      if (busy) return;
      busy = true;
      try {
        const res = await fetch('/api/stock/attendance?' + query, { cache: 'no-store', signal: controller.signal });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load attendance');
        if (!controller.signal.aborted) setResult({ query, data, now: new Date() });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ query, error: error.message });
      } finally {
        busy = false;
      }
    }
    function refresh() {
      if (!document.hidden) load();
    }
    load();
    const timer = live && setInterval(refresh, 60000);
    if (live) document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [query, reloadKey, live, retry]);
  return { ...(result?.query === query ? result : {}), retry: () => setRetry((n) => n + 1) };
}

export function AttendanceTimesheet({ month, userId, onEdit, reloadKey }) {
  const t = useAttendanceText();
  const query = 'month=' + month + (userId ? '&userId=' + userId : '');
  const { data, error, retry, now } = usePunches(query, reloadKey, month === istMonth());
  const rows = data?.entries || [];
  const total = rows.reduce((sum, row) => sum + row.workedMinutes, 0);

  return (
    <section className={userId ? '' : CLASSES.card}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className={CLASSES.title}>{t('punchHistory')}</h2>
          {data && (
            <p className="mt-1 text-xs text-muted-foreground">{t('closedHours', { time: formatMinutes(total) })}</p>
          )}
        </div>
        <button
          type="button"
          className={styles.tool}
          disabled={!rows.length}
          onClick={() => exportPunches(month, rows)}
        >
          <Download size={16} />
          {t('export')}
        </button>
      </div>
      {error ? (
        <p role="alert">
          {error}{' '}
          <button onClick={retry} className="underline">
            {t('tryAgain')}
          </button>
        </p>
      ) : !data ? (
        <Skeleton className="h-32" />
      ) : !rows.length ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t('noEntries')}</p>
      ) : (
        <div className="-mx-4"><PunchList rows={rows} now={now} userId={userId} onEdit={onEdit} /></div>
      )}
    </section>
  );
}

export function PunchList({ rows, now, userId, team, onEdit }) {
  const t = useAttendanceText();
  const today = istToday();
  return (
    <div className={styles.history}>
      {rows.map((row) => {
        const running = row.isOpen && row.work_date === today;
        const review = needsReview(row) || (row.isOpen && !running);
        return (
          <SwipeRow key={row.id} as="div" className={styles.punchRow} actions={onEdit ? (
            <SwipeAction icon={Pencil} label={t('edit')} name={displayDate(row.work_date) + ' ' + clockTime(row.clock_in_at)} onClick={() => onEdit(row)} />
          ) : null}>
          <div className={styles.punch}>
            <div>
              <strong>
                {team && row.user_name + ' · '}
                {displayDate(row.work_date)}
              </strong>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span>
                  {clockTime(row.clock_in_at)} –{' '}
                  {row.isOpen
                    ? t(!running ? 'missingOut' : row.break_started_at ? 'onBreak' : 'onDuty')
                    : clockTime(row.clock_out_at)}
                </span>
                {row.clock_out_at?.slice(0, 10) > row.work_date && (
                  <span>{displayDate(row.clock_out_at.slice(0, 10), false)}</span>
                )}
                {row.isLate && (
                  <span className={styles.late}>
                    {duration(row.lateMinutes)} {t('late')}
                  </span>
                )}
                {review && <span className={styles.late}>{t('review')}</span>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="capitalize">{row.source}</span>
              {!!row.break_seconds && (
                <span>
                  {t('break')} {duration(Math.round(row.break_seconds / 60))}
                </span>
              )}
              {row.is_outside_geofence && <MapPinOff size={15} aria-label={t('outside')} />}
              {(team || userId) && <PunchSelfies row={row} />}
            </div>
            <strong>
              {running
                ? '≈ ' + formatMinutes(liveMinutes(row, now))
                : row.isOpen
                  ? '—'
                  : formatMinutes(row.workedMinutes)}
            </strong>
            {onEdit && (
              <button
                type="button"
                className={`${styles.icon} max-md:hidden`}
                aria-label={t('edit') + ' ' + displayDate(row.work_date) + ' ' + clockTime(row.clock_in_at)}
                onClick={() => onEdit(row)}
              >
                <Pencil size={16} />
              </button>
            )}
          </div>
          </SwipeRow>
        );
      })}
    </div>
  );
}
