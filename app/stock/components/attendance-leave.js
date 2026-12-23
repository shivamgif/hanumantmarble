'use client';

import { displayDate } from '@/lib/attendance-register.mjs';
import { toast } from '@/app/stock/components/stock-toast';
import { StockSessionContext } from '@/lib/auth-client';
import { useContext, useCallback, useEffect, useRef, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { Check, X } from 'lucide-react';
import { useAttendanceText } from '@/lib/attendance-i18n';
import { CLASSES, FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { SelectField } from '@/components/ui/select';
import { ReasonDialog } from '@/components/ui/reason-dialog';

const LEAVE_TYPES = ['paid', 'unpaid', 'sick', 'casual'];

const STATUS_STYLE = {
  pending: 'bg-muted text-amber-600',
  approved: 'bg-muted text-emerald-600',
  rejected: 'bg-muted text-rose-600',
};

export function AttendanceLeave({ canManage = false, employees = [], currentUserId = null, pendingOnly, onPendingChange }) {
  const t = useAttendanceText();
  const [requests, setRequests] = useState([]);
  const { refreshWaiting } = useContext(StockSessionContext) || {};
  const pending = requests.filter((request) => request.status === 'pending');
  const visible = pendingOnly ? pending : requests;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [form, setForm] = useState({ userId: '', fromDate: '', toDate: '', leaveType: 'paid', reason: '' });

  const latest = useRef(0);
  const load = useCallback(() => {
    const request = ++latest.current;
    setLoading(true);
    setError('');
    const params = canManage ? '?scope=all' + (pendingOnly ? '&status=pending' : '') : '';
    fetch(`/api/stock/attendance/leave${params}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load leave requests');
        return json;
      })
      .then((json) => { if (request === latest.current) setRequests(json.leaveRequests || []); })
      .catch((err) => { if (request === latest.current) setError(err.message); })
      .finally(() => { if (request === latest.current) setLoading(false); });
  }, [canManage, pendingOnly]);

  useEffect(load, [load]);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/stock/attendance/leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, userId: form.userId || undefined }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to submit');
      setForm({ userId: '', fromDate: '', toDate: '', leaveType: 'paid', reason: '' });
      refreshWaiting?.();
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function decide(id, status) {
    setError('');
    try {
      const res = await fetch(`/api/stock/attendance/leave/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update');
      refreshWaiting?.();
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function withdraw(req) {
    setError('');
    try {
      const res = await fetch(`/api/stock/attendance/leave/${req.id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to withdraw');
      refreshWaiting?.();
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <ReasonDialog request={confirm} onClose={() => setConfirm(null)} />
      <form onSubmit={submit} className={CLASSES.card}>
        <h2 className={CLASSES.title}>{canManage ? t('recordLeave') : t('requestLeave')}</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {canManage ? (
            <div>
              <label className={FORM_LABEL_CLASS} htmlFor="leave-employee">{t('employee')}</label>
              <SelectField
                id="leave-employee"
                value={form.userId}
                onChange={(e) => setForm((f) => ({ ...f, userId: e.target.value }))}
                className={FORM_INPUT_CLASS}
              >
                <option value="">{t('myself')}</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.name}</option>
                ))}
              </SelectField>
            </div>
          ) : null}
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="leave-from">{t('from')}</label>
            {/* Native date input: no picker library needed, and it is the
                better mobile experience on the phones staff actually use. */}
            <input
              id="leave-from"
              type="date"
              required
              value={form.fromDate}
              onChange={(e) => setForm((f) => ({ ...f, fromDate: e.target.value }))}
              className={FORM_INPUT_CLASS}
            />
          </div>
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="leave-to">{t('to')}</label>
            <input
              id="leave-to"
              type="date"
              required
              min={form.fromDate || undefined}
              value={form.toDate}
              onChange={(e) => setForm((f) => ({ ...f, toDate: e.target.value }))}
              className={FORM_INPUT_CLASS}
            />
          </div>
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="leave-type">{t('type')}</label>
            <SelectField
              id="leave-type"
              value={form.leaveType}
              onChange={(e) => setForm((f) => ({ ...f, leaveType: e.target.value }))}
              className={FORM_INPUT_CLASS}
            >
              {LEAVE_TYPES.map((type) => (
                <option key={type} value={type}>{t(`leave_${type}`)}</option>
              ))}
            </SelectField>
          </div>
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="leave-reason">{t('reason')}</label>
            <input
              id="leave-reason"
              value={form.reason}
              onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
              className={FORM_INPUT_CLASS}
              placeholder={t('optional')}
            />
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button type="submit" disabled={saving} className={PILL_PRIMARY_BUTTON_CLASS}>
            {saving ? t('saving') : t('submit')}
          </button>
        </div>
        {error ? <p className="mt-2 text-xs font-bold text-rose-500">{error}</p> : null}
      </form>

      <div className={`${CLASSES.card} ${pendingOnly ? 'order-first' : ''}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={CLASSES.title}>{canManage ? t(pendingOnly ? 'status_pending' : 'allRequests') : t('myRequests')} {pendingOnly && !loading && `· ${pending.length}`}</h2>
          {canManage && <button type="button" aria-pressed={pendingOnly} onClick={() => onPendingChange(!pendingOnly)}
            className="rounded-full border border-border px-4 py-2 text-sm font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground focus-ring">
            {pendingOnly ? t('allRequests') : t('status_pending')} {!pendingOnly && !loading && `· ${pending.length}`}
          </button>}
        </div>
        <div className="mt-4 space-y-2">
          {loading ? (
            <div className="space-y-2" aria-busy="true">
              {[0, 1, 2].map((i) => <Skeleton key={i} className="h-14 rounded-lg" />)}
            </div>
          ) : !visible.length ? (
            <p className="py-8 text-center text-xs font-bold text-slate-500">{t('noRequests')}</p>
          ) : (
            visible.map((req) => (
              <article
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 p-4"
              >
                <div>
                  <p className="text-xs font-bold">
                    {req.user_name}
                    <span className="ml-2 text-xs font-medium text-slate-500">{t(`leave_${req.leave_type}`)}</span>
                  </p>
                  <p className="mt-1 text-[11px] font-bold tabular-nums text-slate-500">
                    {displayDate(req.from_date)}{req.from_date !== req.to_date && ' – ' + displayDate(req.to_date)}
                    {req.reason ? ` · ${req.reason}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-lg px-2 py-1 text-xs font-semibold ${
                      STATUS_STYLE[req.status] || STATUS_STYLE.pending
                    }`}
                  >
                    {t(`status_${req.status}`)}
                  </span>
                  {req.status === 'pending' && currentUserId != null && Number(req.user_id) === Number(currentUserId) ? (
                    <button
                      type="button"
                      onClick={() => setConfirm({
                        title: t('withdrawConfirm', { date: displayDate(req.from_date) }),
                        inputType: 'none',
                        confirmText: t('withdraw'),
                        tone: 'rose',
                        onSubmit: () => withdraw(req),
                      })}
                      className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 transition hover:text-rose-600"
                    >
                      {t('withdraw')}
                    </button>
                  ) : null}
                  {canManage && req.status === 'pending' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => decide(req.id, 'approved')}
                        className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted p-2 text-emerald-600 transition hover:bg-border"
                        aria-label={`Approve leave for ${req.user_name}`}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => decide(req.id, 'rejected')}
                        className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted p-2 text-rose-600 transition hover:bg-border"
                        aria-label={`Reject leave for ${req.user_name}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </>
                  ) : null}
                </div>
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
