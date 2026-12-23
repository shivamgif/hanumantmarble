'use client';

import { toast } from '@/app/stock/components/stock-toast';
import { useEffect, useState } from 'react';
import styles from '../attendance/attendance.module.css';
import { displayDate } from '@/lib/attendance-register.mjs';
import { tr } from '@/lib/translations';
import { Trash2 } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { AUTO_CLOSED_NOTE } from '@/lib/attendance.mjs';
import { FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS, FORM_ACTIONS_CLASS, PILL_DANGER_CLASS } from '../lib/stock-utils';
import { SelectField } from '@/components/ui/select';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import { DateInput } from '@/components/ui/date-input';

// Entries cross the wire as IST wall-clock "YYYY-MM-DDTHH:MM:SS" (see
// serializeEntry), which is exactly what <input type="datetime-local"> wants
// minus the seconds — no Date parsing, so no browser timezone in the way.
const toInput = (value) => (value ? String(value).slice(0, 16) : '');

function draftFrom(entry, employeeId = '', workDate = '') {
  return {
    workDate,
    endDate: '',
    userId: entry ? String(entry.user_id) : String(employeeId),
    clockInAt: toInput(entry?.clock_in_at),
    clockOutAt: toInput(entry?.clock_out_at),
    breakMinutes: entry ? String(Math.round((entry.break_seconds || 0) / 60)) : '0',
    note: entry?.note || '',
  };
}

/**
 * Manager correction of one attendance entry, or a new manual one when `entry`
 * is null. Drives the existing PATCH/DELETE /api/stock/attendance/[id] and
 * POST /api/stock/attendance routes; every save stamps edited_by server-side,
 * which is also what clears an auto-closed punch from "Needs review".
 */
export function AttendanceEntrySheet({ open, entry = null, employeeId, workDate, employees = [], onClose, onSaved }) {
  const isNew = !entry;
  const [draft, setDraft] = useState(() => draftFrom(entry, employeeId, workDate));
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(null);

  useEffect(() => {
    if (open) {
      setDraft(draftFrom(entry, employeeId, workDate));
    }
  }, [open, entry, employeeId, workDate]);

  const set = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.value }));

  async function send(url, method, body) {
    setSaving(true);
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Save failed');
      onSaved?.();
    } catch (err) {
      toast.error(tr(err.message));
    } finally {
      setSaving(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (isNew) {
      send('/api/stock/attendance', 'POST', {
        userId: Number(draft.userId),
        workDate: draft.workDate,
        clockInAt: draft.workDate + 'T' + draft.clockInAt,
        clockOutAt: (draft.endDate || draft.workDate) + 'T' + draft.clockOutAt,
        breakMinutes: Number(draft.breakMinutes || 0),
        note: draft.note || null,
      });
      return;
    }

    // Only what changed: resending an untouched break would round its seconds
    // to whole minutes, and an untouched note would drop nothing but still count.
    const initial = draftFrom(entry);
    const body = {};
    if (draft.clockInAt !== initial.clockInAt) body.clockInAt = draft.clockInAt;
    if (draft.clockOutAt !== initial.clockOutAt) body.clockOutAt = draft.clockOutAt || null;
    if (draft.breakMinutes !== initial.breakMinutes) body.breakMinutes = Number(draft.breakMinutes || 0);
    if (draft.note !== initial.note) body.note = draft.note;
    // Saving an auto-closed punch untouched is how a manager signs it off.
    if (!Object.keys(body).length) body.note = draft.note;
    send(`/api/stock/attendance/${entry.id}`, 'PATCH', body);
  }

  function remove() {
    setConfirm({
      title: tr('Remove attendance entry'),
      description: tr('It will no longer count toward payroll.'),
      inputType: 'none',
      confirmText: tr('Remove'),
      tone: 'rose',
      onSubmit: () => send(`/api/stock/attendance/${entry.id}`, 'DELETE'),
    });
  }

  const autoClosed = String(entry?.note || '').includes(AUTO_CLOSED_NOTE);
  // Clock-in stays on its work date: PATCH does not move work_date.
  const dayBounds = entry ? { min: `${entry.work_date}T00:00`, max: `${entry.work_date}T23:59` } : {};

  return (
    <Sheet open={open} onOpenChange={(next) => (!next ? onClose?.() : null)}>
      <SheetContent side="right" className={styles.sheet}>
        <SheetHeader>
          <SheetTitle>
            {isNew ? tr('Add attendance entry') : `${entry.user_name} · ${displayDate(entry.work_date)}`}
          </SheetTitle>
          <SheetDescription>
            {isNew
              ? tr('For someone who could not punch. The shift must have a clock-out.')
              : autoClosed
                ? tr('Closed automatically at shift end because nobody clocked out. Set the real clock-out time, or save as-is to confirm it.')
                : tr('Correct the times, break or note. Your name is recorded on the change.')}
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={submit} className="mt-6 space-y-4">
          {isNew ? (
            <div>
              <label className={FORM_LABEL_CLASS} htmlFor="entry-employee">
                {tr('Employee')}
              </label>
              <SelectField
                id="entry-employee"
                required
                value={draft.userId}
                onChange={set('userId')}
                className={FORM_INPUT_CLASS}
              >
                <option value="">{tr('Select…')}</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name}
                  </option>
                ))}
              </SelectField>
            </div>
          ) : null}

          {isNew ? (
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] gap-3">
              <label className={FORM_LABEL_CLASS}>
                {tr('Start date')}
                <DateInput required
                  value={draft.workDate}
                  onChange={set('workDate')} className="mt-2" />
              </label>
              <label className={FORM_LABEL_CLASS}>
                {tr('Clock in')}
                <input
                  type="time"
                  required
                  value={draft.clockInAt}
                  onChange={set('clockInAt')}
                  className={`${FORM_INPUT_CLASS} mt-2`}
                />
              </label>
              <label className={FORM_LABEL_CLASS}>
                {tr('End date')}
                <DateInput required
                  min={draft.workDate}
                  value={draft.endDate || draft.workDate}
                  onChange={set('endDate')} className="mt-2" />
              </label>
              <label className={FORM_LABEL_CLASS}>
                {tr('Clock out')}
                <input
                  type="time"
                  required
                  value={draft.clockOutAt}
                  onChange={set('clockOutAt')}
                  className={`${FORM_INPUT_CLASS} mt-2`}
                />
              </label>
            </div>
          ) : (
            <>
              <div>
                <label className={FORM_LABEL_CLASS} htmlFor="entry-in">
                  {tr('Clock in')}
                </label>
                <input
                  id="entry-in"
                  type="datetime-local"
                  required
                  value={draft.clockInAt}
                  onChange={set('clockInAt')}
                  {...dayBounds}
                  className={FORM_INPUT_CLASS}
                />
              </div>

              <div>
                <label className={FORM_LABEL_CLASS} htmlFor="entry-out">
                  {tr('Clock out')}
                </label>
                <input
                  id="entry-out"
                  type="datetime-local"
                  min={draft.clockInAt || undefined}
                  value={draft.clockOutAt}
                  onChange={set('clockOutAt')}
                  className={FORM_INPUT_CLASS}
                />
              </div>
            </>
          )}

          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="entry-break">
              {tr('Break (minutes)')}
            </label>
            <input
              id="entry-break"
              type="number"
              min="0"
              inputMode="numeric"
              value={draft.breakMinutes}
              onChange={set('breakMinutes')}
              className={FORM_INPUT_CLASS}
            />
          </div>

          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="entry-note">
              {tr('Note')}
            </label>
            <input
              id="entry-note"
              value={draft.note}
              onChange={set('note')}
              placeholder={tr('Optional')}
              className={FORM_INPUT_CLASS}
            />
          </div>

          <div className={`${FORM_ACTIONS_CLASS} pt-2`}>
            {isNew ? null : (
              <button type="button" onClick={remove} disabled={saving} className={`${PILL_DANGER_CLASS} sm:mr-auto`}><Trash2 /> {tr('Remove')}</button>
            )}
            <button type="button" onClick={onClose} disabled={saving} className={PILL_BUTTON_CLASS}>{tr('Cancel')}</button>
            <button type="submit" disabled={saving} className={PILL_PRIMARY_BUTTON_CLASS}>{saving ? tr('Saving…') : tr('Save')}</button>
          </div>
        </form>
        <ReasonDialog request={confirm} onClose={() => setConfirm(null)} />
      </SheetContent>
    </Sheet>
  );
}
