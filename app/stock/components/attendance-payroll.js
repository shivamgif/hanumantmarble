'use client';

import { Loading } from '@/components/ui/flower';
import styles from '../attendance/attendance.module.css';
import { toast } from '@/app/stock/components/stock-toast';
import { useEffect, useState } from 'react';
import { BookOpen, Download, Settings2 } from 'lucide-react';
import { SwipeAction, SwipeRow } from '@/components/ui/swipe-row';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useAuthUser } from '@/lib/auth-client';
import { useStockAccess } from '@/hooks/useStockAccess';
import { getRoleFlags } from '@/lib/stock-roles.mjs';
import { MonthPicker } from '@/components/ui/month-picker';
import { formatMinutes, istMonth, paysByQuarter } from '@/lib/attendance.mjs';
import { ErrorBox } from './error-box';
import { NameList } from './name-list';
import { CLASSES, FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS, exportToCSV, FORM_ACTIONS_CLASS } from '../lib/stock-utils';
import { tr } from '@/lib/translations';

const rupees = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const CSV_COLUMNS = [
  { id: 'name', label: 'Employee' },
  { id: 'department', label: 'Department' },
  { id: 'salary', label: 'Monthly Salary' },
  { id: 'workingDays', label: 'Working Days' },
  { id: 'presentDays', label: 'Present' },
  { id: 'halfDays', label: 'Half Days' },
  { id: 'paidLeaveDays', label: 'Paid Leave' },
  { id: 'unpaidLeaveDays', label: 'Unpaid Leave' },
  { id: 'absentDays', label: 'Absent' },
  { id: 'lateDays', label: 'Late Days' },
  { id: 'paidHours', label: 'Paid Hours', value: (r) => (r.paidMinutes / 60).toFixed(2) },
  { id: 'overtimeHours', label: 'Overtime Hours', value: (r) => (r.overtimeMinutes / 60).toFixed(2) },
  { id: 'perDay', label: 'Per Day' },
  { id: 'earnedBase', label: 'Earned' },
  { id: 'overtimePay', label: 'Overtime Pay' },
  { id: 'deductions', label: 'Deductions' },
  { id: 'netPay', label: 'Gross Pay' },
  { id: 'pf', label: 'PF (employee)', value: (r) => r.statutory.pfEmployee },
  { id: 'esi', label: 'ESI (employee)', value: (r) => r.statutory.esiEmployee },
  { id: 'tds', label: 'TDS', value: (r) => r.statutory.tds },
  { id: 'netPayable', label: 'Net Payable', value: (r) => r.statutory.netPayable },
  { id: 'employerCost', label: 'Employer PF+ESI', value: (r) => r.statutory.employerCost },
];

// A month pays by the quarter hour or by the day with overtime, never both.
const csvColumns = (byQuarter) => CSV_COLUMNS.filter((c) => !(byQuarter ? ['overtimeHours', 'overtimePay'] : ['paidHours']).includes(c.id));

// EPFO ECR columns (the portal's text format is these, '#~#'-separated; the CA
// or the uploader converts) and ESIC's monthly contribution columns.
const ECR_COLUMNS = [
  { id: 'uan', label: 'UAN' },
  { id: 'name', label: 'Member Name' },
  { id: 'gross', label: 'Gross Wages', value: (r) => r.statutory.gross },
  { id: 'epfWages', label: 'EPF Wages', value: (r) => r.statutory.pfWages },
  { id: 'epsWages', label: 'EPS Wages', value: (r) => r.statutory.pfWages },
  { id: 'edliWages', label: 'EDLI Wages', value: (r) => r.statutory.pfWages },
  { id: 'ee', label: 'EPF Contribution (EE)', value: (r) => r.statutory.pfEmployee },
  { id: 'eps', label: 'EPS Contribution', value: (r) => r.statutory.eps },
  { id: 'er', label: 'EPF-EPS Difference (ER)', value: (r) => r.statutory.pfEmployerEpf },
  { id: 'ncp', label: 'NCP Days', value: (r) => Math.max(0, Math.round((r.workingDays ?? 0) - r.paidDays)) },
  { id: 'refund', label: 'Refund of Advances', value: () => 0 },
];
const ESI_COLUMNS = [
  { id: 'esiIpNumber', label: 'IP Number' },
  { id: 'name', label: 'IP Name' },
  { id: 'days', label: 'No of Days', value: (r) => Math.round(r.paidDays) },
  { id: 'wages', label: 'Total Monthly Wages', value: (r) => r.statutory.esiWages },
  { id: 'ee', label: 'Employee Contribution', value: (r) => r.statutory.esiEmployee },
  { id: 'er', label: 'Employer Contribution', value: (r) => r.statutory.esiEmployer },
];

async function readJson(response) {
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error || json.detail || tr('Request failed'));
  return json;
}

/** One person's PF/ESI/TDS details. */
function StatutorySheet({ row, onClose, onSaved }) {
  const [form, setForm] = useState(null);
  const [state, setState] = useState({ busy: false, error: '' });
  useEffect(() => {
    if (row) setForm({ pfApplicable: row.pfApplicable, esiApplicable: row.esiApplicable, uan: row.uan || '', esiIpNumber: row.esiIpNumber || '', tdsMonthly: String(row.tdsMonthly || '') });
  }, [row]);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  return (
    <Sheet open={Boolean(row)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className={styles.sheet}>
        <SheetHeader className="border-b border-border pb-4">
          <SheetTitle className="text-base">{tr`${row?.name}: PF, ESI & TDS`}</SheetTitle>
          <SheetDescription className="text-xs">{tr('PF is 12% of wages up to ₹15,000; ESI applies while the monthly salary is ₹21,000 or less. Off by default.')}</SheetDescription>
        </SheetHeader>
        {form ? (
          <form className="mt-4 space-y-4" onSubmit={async (e) => {
            e.preventDefault();
            setState({ busy: true, error: '' });
            try {
              await readJson(await fetch('/api/stock/attendance/payroll', {
                method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: row.userId, ...form }),
              }));
              onSaved();
            } catch (err) {
              setState({ busy: false, error: '' });
              toast.error(err.message);
            }
          }}>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.pfApplicable} onChange={(e) => set({ pfApplicable: e.target.checked })} />{tr(' PF applies')}</label>
            <label className="block"><span className={FORM_LABEL_CLASS}>{tr('UAN (12 digits)')}</span>
              <input value={form.uan} inputMode="numeric" maxLength={12} onChange={(e) => set({ uan: e.target.value })} className={FORM_INPUT_CLASS} /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.esiApplicable} onChange={(e) => set({ esiApplicable: e.target.checked })} />{tr(' ESI applies')}</label>
            <label className="block"><span className={FORM_LABEL_CLASS}>{tr('ESI IP number (10 digits)')}</span>
              <input value={form.esiIpNumber} inputMode="numeric" maxLength={10} onChange={(e) => set({ esiIpNumber: e.target.value })} className={FORM_INPUT_CLASS} /></label>
            <label className="block"><span className={FORM_LABEL_CLASS}>{tr('Salary TDS per month (section 192, ₹)')}</span>
              <input type="number" min="0" step="1" value={form.tdsMonthly} onChange={(e) => set({ tdsMonthly: e.target.value })} className={FORM_INPUT_CLASS} /></label>
            <div className={FORM_ACTIONS_CLASS}><button type="submit" disabled={state.busy} className={PILL_PRIMARY_BUTTON_CLASS}>{tr('Save')}</button></div>
          </form>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

export function AttendancePayroll() {
  const [month, setMonth] = useState(istMonth);
  const [loaded, setLoaded] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [editing, setEditing] = useState(null);
  const [businesses, setBusinesses] = useState([]);
  const { user } = useAuthUser();
  const { accessRole } = useStockAccess(user);
  const isApprover = getRoleFlags(accessRole).canApprove;

  useEffect(() => {
    if (!isApprover) return;
    fetch('/api/stock/businesses', { cache: 'no-store' }).then(readJson)
      .then((json) => setBusinesses((json.businesses || []).filter((b) => b.isActive)))
      .catch(() => setBusinesses([]));
  }, [isApprover]);

  async function postToBooks(businessId) {
    try {
      const json = await readJson(await fetch('/api/stock/attendance/payroll', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ month, businessId }),
      }));
      toast.success(json.voucher ? tr`Posted ${json.voucher.voucher_number} for ${json.staff} staff. Posting again replaces it.` : tr('Nothing to post for this month.'));
    } catch (err) {
      toast.error(err.message);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetch(`/api/stock/attendance/payroll?month=${month}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || tr('Failed to build payroll'));
        return json;
      })
      .then((json) => {
        if (!cancelled) setLoaded({ ...json, forMonth: month });
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [month, refreshKey]);

  // Figures, exports and posting are for the month on screen only: another month's never stand in while one loads or fails.
  const data = loaded?.forMonth === month ? loaded : null;
  const byQuarter = paysByQuarter(month);
  const columns = byQuarter ? 13 : 14;
  const rows = (data?.rows || []).map((row) => ({ ...row, workingDays: data?.workingDays }));

  return (
    <div className={CLASSES.card}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className={CLASSES.title}>{tr('Payroll')}</h2>
          <p className="mt-1 text-xs font-bold text-slate-500">
            {data ? tr`${data.workingDays} working days · ${rupees(data.totals?.netPay)} gross · ${rupees(data.totals?.netPayable)} to pay` : '—'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MonthPicker value={month} onChange={setMonth} max={istMonth()} />
          <button
            type="button"
            onClick={() => exportToCSV(`payroll-${month}.csv`, rows, csvColumns(byQuarter))}
            disabled={!rows.length}
            className={PILL_BUTTON_CLASS}
          >
            <Download className="h-3.5 w-3.5" />
            {tr('Export CSV')}
          </button>
          <button type="button" onClick={() => exportToCSV(`ecr-${month}.csv`, rows.filter((r) => r.pfApplicable), ECR_COLUMNS)} disabled={!rows.some((r) => r.pfApplicable)} className={PILL_BUTTON_CLASS}>
            <Download className="h-3.5 w-3.5" />{tr(' PF ECR')}
          </button>
          <button type="button" onClick={() => exportToCSV(`esi-${month}.csv`, rows.filter((r) => r.statutory?.esiCovered), ESI_COLUMNS)} disabled={!rows.some((r) => r.statutory?.esiCovered)} className={PILL_BUTTON_CLASS}>
            <Download className="h-3.5 w-3.5" />{tr(' ESI')}
          </button>
          {isApprover && businesses.length ? businesses.map((b) => (
            <button key={b.id} type="button" onClick={() => postToBooks(b.id)} disabled={!rows.length} className={PILL_BUTTON_CLASS} title={tr`Post this month's payroll to ${b.legalName}'s books`}>
              <BookOpen className="h-3.5 w-3.5" />{tr` Post to books${businesses.length > 1 ? ` (${b.legalName})` : ''}`}
            </button>
          )) : null}
        </div>
      </div>

      {error ? <div className="mb-4"><ErrorBox error={error} onRetry={() => setRefreshKey((k) => k + 1)} /></div> : null}

      {data?.missingSalary?.length ? (
        <NameList className="mb-4 rounded-lg bg-muted px-4 py-1" title={tr('No salary set, so paid ₹0')} names={data.missingSalary} />
      ) : null}

      <div className="-mx-4 hidden overflow-x-auto border-t border-border sm:-mx-6 md:block">
        <table className="list-table min-w-[900px]">
          <thead>
            <tr>
              {[tr('Employee'), tr('Present'), tr('Half'), tr('Leave'), tr('Absent'), byQuarter ? tr('Paid time') : 'OT', tr('Per day'), tr('Earned'), ...(byQuarter ? [] : [tr('OT pay')]), tr('Gross'), 'PF', 'ESI', 'TDS', tr('Net payable')].map((label) => (
                <th
                  key={label}
                  className={label === tr('Employee') ? undefined : 'text-right'}
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={columns} className="px-4 py-4">
                  <Loading className="h-32" />
                </td>
              </tr>
            ) : error && !data ? null : !rows.length ? (
              <tr>
                <td colSpan={columns} className="px-4 py-8 text-center text-sm text-muted-foreground">
                  {tr('No tracked employees.')}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.userId}>
                  <td className="font-medium">
                    {row.name}
                    {!row.hasLogin ? (
                      <span className="ml-2 text-xs font-medium text-slate-500">{tr('no login')}</span>
                    ) : null}
                    {isApprover ? (
                      <button type="button" onClick={() => setEditing(row)} className="ml-2 inline-flex items-center gap-1 rounded-lg px-1 text-[11px] font-medium text-slate-500 hover:text-foreground" aria-label={tr`PF, ESI and TDS for ${row.name}`}>
                        <Settings2 className="h-3 w-3" /> {[row.pfApplicable && 'PF', row.esiApplicable && 'ESI'].filter(Boolean).join('+') || tr('Statutory')}
                      </button>
                    ) : null}
                  </td>
                  <td className="text-right tabular-nums">{row.presentDays}</td>
                  <td className="text-right tabular-nums">{row.halfDays || '—'}</td>
                  <td className="text-right tabular-nums">{row.paidLeaveDays || '—'}</td>
                  <td className="text-right tabular-nums text-rose-700 dark:text-rose-300">{row.absentDays || '—'}</td>
                  <td className="text-right tabular-nums">
                    {(byQuarter ? row.paidMinutes : row.overtimeMinutes) ? formatMinutes(byQuarter ? row.paidMinutes : row.overtimeMinutes) : '—'}
                  </td>
                  <td className="text-right tabular-nums">{rupees(row.perDay)}</td>
                  <td className="text-right tabular-nums">{rupees(row.earnedBase)}</td>
                  {byQuarter ? null : <td className="text-right tabular-nums">{row.overtimePay ? rupees(row.overtimePay) : '—'}</td>}
                  <td className="text-right tabular-nums">{rupees(row.netPay)}</td>
                  <td className="text-right tabular-nums">{row.statutory.pfEmployee ? rupees(row.statutory.pfEmployee) : '—'}</td>
                  <td className="text-right tabular-nums">{row.statutory.esiEmployee ? rupees(row.statutory.esiEmployee) : '—'}</td>
                  <td className="text-right tabular-nums">{row.statutory.tds ? rupees(row.statutory.tds) : '—'}</td>
                  <td className="text-right font-semibold tabular-nums">{rupees(row.statutory.netPayable)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ul className="-mx-4 divide-y divide-border border-t border-border md:hidden">
        {rows.map((row) => (
          <SwipeRow key={row.userId} actions={isApprover ? <SwipeAction icon={Settings2} label={tr('Statutory')} name={row.name} onClick={() => setEditing(row)} /> : null}>
            <div className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-4 text-sm">
                <span className="font-medium">{row.name}</span>
                <span className="font-semibold tabular-nums">{rupees(row.statutory?.netPayable ?? row.netPay)}</span>
              </div>
              <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                {byQuarter
                  ? tr`${row.presentDays} present · ${row.absentDays} absent · ${formatMinutes(row.paidMinutes)} paid`
                  : tr`${row.presentDays} present · ${row.absentDays} absent · ${formatMinutes(row.overtimeMinutes)} OT`}
              </p>
            </div>
          </SwipeRow>
        ))}
      </ul>

      <StatutorySheet row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setRefreshKey((k) => k + 1); }} />
    </div>
  );
}
