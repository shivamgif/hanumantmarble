'use client';

import { PhoneNew } from '@/components/stock/layout/StockTopbar';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarOff, Clock, Settings, Users, Wallet } from 'lucide-react';
import { useAuthUser } from '@/lib/auth-client';
import { useStockAccess } from '@/hooks/useStockAccess';
import { getRoleFlags } from '@/lib/stock-roles.mjs';
import { istMonth } from '@/lib/attendance.mjs';
import { useAttendanceText } from '@/lib/attendance-i18n';
import { MonthPicker } from '@/components/ui/month-picker';
import { Skeleton } from '@/components/ui/skeleton';
import { TabTrack } from '../components/tab-track';
import { AttendanceClock } from '../components/attendance-clock';
import { AttendanceTimesheet } from '../components/attendance-timesheet';
import { AttendanceLeave } from '../components/attendance-leave';
import { AttendancePayroll } from '../components/attendance-payroll';
import { AttendanceSettings } from '../components/attendance-settings';
import { AttendanceOverview } from './overview';
import { AttendanceEntrySheet } from '../components/attendance-entry-sheet';
import { AttendanceMonth } from '../components/attendance-month';
import { tabButtonClass } from '../lib/stock-utils';
import styles from './attendance.module.css';

const TABS = [
  { id: 'overview', label: 'overview', needs: 'canViewAllAttendance', icon: Users },
  { id: 'me', label: 'tabMe', icon: Clock },
  { id: 'leave', label: 'tabLeave', icon: CalendarOff },
  { id: 'payroll', label: 'tabPayroll', needs: 'canViewAllAttendance', icon: Wallet },
  { id: 'settings', label: 'tabSettings', needs: 'canManageAttendance', icon: Settings },
];

function AttendanceSkeleton() {
  return (
    <div className={styles.page} role="status" aria-busy="true" aria-label="Loading attendance">
      <Skeleton className="h-12 w-full max-w-xl" />
      <Skeleton className="mt-4 h-96 rounded-3xl" />
    </div>
  );
}

function MyTime({ reloadKey, onPunched }) {
  const [month, setMonth] = useState(istMonth);
  const t = useAttendanceText();
  return (
    <>
      <AttendanceClock onPunched={onPunched} />
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">{t('myMonth')}</h2>
        <MonthPicker value={month} onChange={setMonth} max={istMonth()} className="rounded-full" />
      </div>
      <AttendanceMonth month={month} reloadKey={reloadKey} />
      <AttendanceTimesheet month={month} reloadKey={reloadKey} />
    </>
  );
}

function AttendancePageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuthUser();
  const t = useAttendanceText();
  const { accessRole, accessLoading, accessUser } = useStockAccess(user);
  const flags = getRoleFlags(accessRole);
  const tabs = TABS.filter((tab) => !tab.needs || flags[tab.needs]);
  const requested = searchParams.get('view');
  // Old Team and Timesheets links still land in the corresponding time range.
  const view = tabs.find((tab) => tab.id === requested)?.id || tabs[0].id;
  const [employees, setEmployees] = useState(null);
  const [employeeError, setEmployeeError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState({ open: false });
  const openEntry = flags.canManageAttendance
    ? (entry, employeeId, workDate) => setEditing({ open: true, entry, employeeId, workDate })
    : undefined;

  const loadEmployees = useCallback(async () => {
    if (!flags.canViewAllAttendance) return;
    setEmployeeError(false);
    try {
      const res = await fetch('/api/stock/attendance/employees', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      setEmployees((await res.json()).employees);
    } catch {
      setEmployeeError(true);
    }
  }, [flags.canViewAllAttendance]);

  useEffect(() => {
    loadEmployees();
  }, [loadEmployees]);

  if (accessLoading) return <AttendanceSkeleton />;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>{t('title')}</h1>
        <PhoneNew />
        <TabTrack aria-label={t('title')} role="group">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={view === id || undefined}
              onClick={() =>
                router.replace(id === tabs[0].id ? '/stock/attendance' : '/stock/attendance?view=' + id, {
                  scroll: false,
                })
              }
              className={tabButtonClass(view === id)}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {t(label)}
            </button>
          ))}
        </TabTrack>
      </header>
      <div key={view} className={styles.panel}>
        {employeeError && view !== 'me' && view !== 'payroll' && (
          <p role="alert">
            {t('rosterError')}{' '}
            <button className="underline" onClick={loadEmployees}>
              {t('tryAgain')}
            </button>
          </p>
        )}
        {view === 'me' && <MyTime reloadKey={reloadKey} onPunched={() => setReloadKey((k) => k + 1)} />}
        {view === 'overview' && !employeeError && (
          <AttendanceOverview
            employees={employees}
            reloadKey={reloadKey}
            onEdit={openEntry}
            initialPeriod={requested === 'timesheets' ? 'month' : 'day'}
          />
        )}
        {view === 'leave' && (
          <AttendanceLeave
            pendingOnly={flags.canManageAttendance && searchParams.get('pending') === '1'}
            onPendingChange={(only) => router.replace('/stock/attendance?view=leave' + (only ? '&pending=1' : ''), { scroll: false })}
            canManage={flags.canManageAttendance}
            employees={employees || []}
            currentUserId={accessUser?.id}
          />
        )}
        {view === 'payroll' && <AttendancePayroll />}
        {view === 'settings' && <AttendanceSettings employees={employees || []} onEmployeesChanged={loadEmployees} />}
      </div>
      {openEntry && (
        <AttendanceEntrySheet
          {...editing}
          employees={(employees || []).filter((emp) => emp.tracksAttendance)}
          onClose={() => setEditing((e) => ({ ...e, open: false }))}
          onSaved={() => {
            setEditing((e) => ({ ...e, open: false }));
            setReloadKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}

export default function AttendancePage() {
  return (
    <Suspense fallback={<AttendanceSkeleton />}>
      <AttendancePageInner />
    </Suspense>
  );
}
