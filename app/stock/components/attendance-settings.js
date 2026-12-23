'use client';

import { displayDate } from '@/lib/attendance-register.mjs';
import { toast } from '@/app/stock/components/stock-toast';
import { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { CLASSES, FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { NameList } from './name-list';
import { BranchesPanel } from './branches-panel';
import { SelectField } from '@/components/ui/select';
import { tr } from '@/lib/translations';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const FIELDS = [
  { key: 'shift_start', label: 'Shift start', type: 'time' },
  { key: 'shift_end', label: 'Shift end', type: 'time' },
  { key: 'full_day_minutes', label: 'Full day (minutes)', type: 'number' },
  { key: 'half_day_minutes', label: 'Half day (minutes)', type: 'number' },
  { key: 'grace_minutes', label: 'Late grace (minutes)', type: 'number' },
  { key: 'overtime_multiplier', label: 'Overtime multiplier', type: 'number', step: '0.1' },
  { key: 'geofence_radius_m', label: 'Geofence radius (m)', type: 'number' },
];

export function AttendanceSettings({ employees = [], onEmployeesChanged }) {
  const [settings, setSettings] = useState(null);
  const [holidays, setHolidays] = useState([]);
  const [devices, setDevices] = useState([]);
  const [error, setError] = useState('');
  const [newToken, setNewToken] = useState('');
  const [holidayForm, setHolidayForm] = useState({ date: '', name: '' });
  const [deviceForm, setDeviceForm] = useState({ label: '', locationId: '' });
  const [locations, setLocations] = useState([]);
  const [pinForm, setPinForm] = useState({ userId: '', pin: '' });
  const [staffForm, setStaffForm] = useState({ name: '', phone: '', defaultLocationId: '' });
  const [enrollDeviceId, setEnrollDeviceId] = useState('');

  const load = useCallback(() => {
    setError('');
    Promise.all([
      fetch('/api/stock/attendance/settings', { cache: 'no-store' }).then((r) => r.json()),
      fetch('/api/stock/attendance/devices', { cache: 'no-store' }).then((r) => r.json()),
    ])
      .then(([settingsJson, devicesJson]) => {
        if (settingsJson.error) throw new Error(settingsJson.error);
        setSettings(settingsJson.settings);
        setHolidays(settingsJson.holidays || []);
        if (!devicesJson.error) {
          setDevices(devicesJson.devices || []);
          setLocations(devicesJson.locations || []);
        }
      })
      .catch((err) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  // Replies are toasts, so a rejected PIN is never reported off-screen.
  // ponytail: `scope` is unused now; callers still pass it.
  async function post(url, options, onDone, scope = '') {
    setError('');
    try {
      const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json' },
        ...options,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Request failed'));
      onDone?.(json);
      return json;
    } catch (err) {
      toast.error(err.message);
      return null;
    }
  }

  const say = (_scope, message) => toast.success(message);

  const patchEmployee = (emp, body, message) =>
    post(
      '/api/stock/attendance/employees',
      { method: 'PATCH', body: JSON.stringify({ userId: emp.id, ...body }) },
      () => {
        say('staff', message);
        onEmployeesChanged?.();
      },
      'staff'
    );

  // The attendance device enrolls whoever is picked here, once a manager taps
  // their card at it. With one device paired there is nothing to choose.
  const enrollDevice = enrollDeviceId || devices[0]?.id || '';
  const tracked = employees.filter((emp) => emp.tracksAttendance);
  const startEnroll = (emp, kind) => {
    if (!enrollDevice) return toast.error(tr('Pair the attendance device first (Kiosk devices below)'));
    patchEmployee(
      emp,
      { enroll: { kind, deviceId: Number(enrollDevice) } },
      tr`Tap your manager card on the device within 10 minutes to enroll ${emp.name}`
    );
  };

  if (!settings) {
    return error ? (
      <p className="py-8 text-center text-sm text-rose-600 dark:text-rose-400">{error}</p>
    ) : (
      <div className="space-y-4" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`${CLASSES.card} space-y-4`}>
            <Skeleton className="h-4 w-40 rounded-lg" />
            <div className="grid gap-4 sm:grid-cols-3">
              {[0, 1, 2].map((j) => <Skeleton key={j} className="h-10 rounded-lg" />)}
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Work rules */}
      <form
        className={CLASSES.card}
        onSubmit={(e) => {
          e.preventDefault();
          post(
            '/api/stock/attendance/settings',
            { method: 'PUT', body: JSON.stringify(settings) },
            () => say('rules', tr('Work rules saved')),
            'rules'
          );
        }}
      >
        <h2 className={CLASSES.title}>{tr('Work rules')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {tr('These apply to everyone and drive late marks, overtime and payroll.')}
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FIELDS.map((field) => (
            <div key={field.key}>
              <label className={FORM_LABEL_CLASS} htmlFor={`setting-${field.key}`}>{tr(field.label)}</label>
              <input
                id={`setting-${field.key}`}
                type={field.type}
                step={field.step}
                value={settings[field.key] ?? ''}
                onChange={(e) => setSettings((s) => ({ ...s, [field.key]: e.target.value }))}
                className={FORM_INPUT_CLASS}
              />
            </div>
          ))}
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="setting-weekly-off">{tr('Weekly off')}</label>
            <SelectField
              id="setting-weekly-off"
              value={settings.weekly_off_dow}
              onChange={(e) => setSettings((s) => ({ ...s, weekly_off_dow: Number(e.target.value) }))}
              className={FORM_INPUT_CLASS}
            >
              {DAYS.map((day, index) => (
                <option key={day} value={index}>{tr(day)}</option>
              ))}
            </SelectField>
          </div>
        </div>

        {/* Off by default. The photo is taken on the employee's phone, shrunk
            there, and kept for 90 days before the nightly job deletes it — see
            lib/attendance-selfie.mjs. */}
        <label className="mt-4 flex cursor-pointer items-start gap-2 rounded-lg border border-border/60 p-4">
          <input
            type="checkbox"
            checked={Boolean(settings.require_selfie)}
            onChange={(e) => setSettings((s) => ({ ...s, require_selfie: e.target.checked }))}
            className="mt-1 h-4 w-4 shrink-0"
          />
          <span>
            <span className="block text-sm font-medium">{tr('Require a selfie to clock in and out')}</span>
            <span className="mt-1 block text-xs text-muted-foreground">
              {tr('A geofence proves a phone was at the branch, not a person. Photos are kept for 90 days, then deleted automatically. Breaks are never photographed.')}
            </span>
          </span>
        </label>
        {[
          {
            key: 'device_needs_card',
            title: tr('Attendance device needs an ID card'),
            text: tr('On: finger, then card. Off: a finger alone is enough.'),
            missing: settings.device_needs_card ? tracked.filter((emp) => !emp.hasCard) : [],
            warning: tr('No card yet, so they cannot punch at the device'),
          },
          {
            key: 'phone_punch',
            title: tr('Allow clock in and out on the phone'),
            text: tr('Off: only the attendance device. Breaks can still be started and ended on the phone.'),
            missing: settings.phone_punch ? [] : tracked.filter((emp) => !emp.hasFinger),
            warning: tr('No finger enrolled, so they cannot punch at all'),
          },
          {
            key: 'require_recent_app',
            title: tr('Only if they used the app in the last 7 days'),
            text: tr('The attendance device turns away anyone who has not opened the app for a week, so everyone keeps reading what is sent there. Staff without a login are not affected.'),
            missing: tracked.filter((emp) => !emp.usedAppRecently),
            warning: settings.require_recent_app ? tr('Cannot punch until they open the app') : tr('Would be turned away today'),
            off: true,
          },
        ].map(({ key, title, text, missing, warning, off }) => (
          <div key={key} className="mt-2 rounded-lg border border-border/60 p-4">
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={off ? Boolean(settings[key]) : settings[key] !== false}
                onChange={(e) => setSettings((s) => ({ ...s, [key]: e.target.checked }))}
                className="mt-1 h-4 w-4 shrink-0"
              />
              <span>
                <span className="block text-sm font-medium">{title}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{text}</span>
              </span>
            </label>
            {devices.length ? <NameList className="mt-1 pl-6" title={warning} names={missing.map((emp) => emp.name)} /> : null}
          </div>
        ))}
        <div className="mt-4 flex items-center justify-end gap-2">
          <button type="submit" className={PILL_PRIMARY_BUTTON_CLASS}>{tr('Save rules')}</button>
        </div>
      </form>

      {/* Kiosk PINs */}
      <form
        className={CLASSES.card}
        onSubmit={(e) => {
          e.preventDefault();
          post(
            '/api/stock/attendance/pin',
            { method: 'PUT', body: JSON.stringify({ userId: pinForm.userId || undefined, pin: pinForm.pin }) },
            () => {
              say('pin', tr('PIN set. They can now punch at any paired kiosk.'));
              setPinForm({ userId: '', pin: '' });
              onEmployeesChanged?.();
            },
            'pin'
          );
        }}
      >
        <h2 className={CLASSES.title}>{tr('Kiosk PIN')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {tr('Only for punching at a shared tablet — never a login. Setting a PIN is how someone joins the kiosk list.')}
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="pin-employee">{tr('Employee')}</label>
            <SelectField
              id="pin-employee"
              value={pinForm.userId}
              onChange={(e) => setPinForm((f) => ({ ...f, userId: e.target.value }))}
              className={FORM_INPUT_CLASS}
            >
              <option value="">{tr('Myself')}</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}{emp.hasPin ? tr(' (has PIN)') : ''}
                </option>
              ))}
            </SelectField>
          </div>
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="pin-value">{tr('New PIN')}</label>
            <input
              id="pin-value"
              type="password"
              inputMode="numeric"
              pattern="\d{4,8}"
              autoComplete="new-password"
              placeholder={tr('4-8 digits')}
              title={tr('4 to 8 digits. Avoid repeated digits and simple runs like 1234.')}
              value={pinForm.pin}
              onChange={(e) => setPinForm((f) => ({ ...f, pin: e.target.value }))}
              className={FORM_INPUT_CLASS}
            />
          </div>
          <div className="flex items-end">
            <button type="submit" className={PILL_PRIMARY_BUTTON_CLASS}>
              <KeyRound className="h-3.5 w-3.5" />
              {tr('Set PIN')}
            </button>
          </div>
        </div>
      </form>

      {/* Holidays */}
      <div className={CLASSES.card}>
        <h2 className={CLASSES.title}>{tr('Holidays')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {tr("Holidays reduce the working-day count, which raises everyone's per-day rate for the month.")}
        </p>
        <form
          className="mt-4 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            post(
              '/api/stock/attendance/holidays',
              { method: 'POST', body: JSON.stringify(holidayForm) },
              () => {
                setHolidayForm({ date: '', name: '' });
                load();
              },
              'holidays'
            );
          }}
        >
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="holiday-date">{tr('Date')}</label>
            <input
              id="holiday-date"
              type="date"
              required
              value={holidayForm.date}
              onChange={(e) => setHolidayForm((f) => ({ ...f, date: e.target.value }))}
              className={FORM_INPUT_CLASS}
            />
          </div>
          <div className="flex-1">
            <label className={FORM_LABEL_CLASS} htmlFor="holiday-name">{tr('Name')}</label>
            <input
              id="holiday-name"
              required
              value={holidayForm.name}
              onChange={(e) => setHolidayForm((f) => ({ ...f, name: e.target.value }))}
              className={FORM_INPUT_CLASS}
              placeholder={tr('Diwali')}
            />
          </div>
          <button type="submit" className={PILL_BUTTON_CLASS}>
            <Plus className="h-3.5 w-3.5" />
            {tr('Add')}
          </button>
        </form>

        <div className="mt-4 flex flex-wrap gap-2">
          {holidays.map((holiday) => (
            <span
              key={holiday.id}
              className="flex items-center gap-2 rounded-lg border border-border/60 px-4 py-2 text-xs font-bold"
            >
              <span className="tabular-nums text-slate-500">{displayDate(holiday.holiday_date)}</span>
              {holiday.name}
              <button
                type="button"
                aria-label={tr`Remove ${holiday.name}`}
                onClick={() =>
                  post(`/api/stock/attendance/holidays?id=${holiday.id}`, { method: 'DELETE' }, load, 'holidays')
                }
                className="text-slate-500 hover:text-rose-500"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </span>
          ))}
          {!holidays.length ? <p className="text-xs font-bold text-slate-500">{tr('No holidays configured.')}</p> : null}
        </div>
      </div>

      {/* Staff: home branch + whether they are tracked at all */}
      <div className={CLASSES.card}>
        <h2 className={CLASSES.title}>{tr('Staff')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {tr("A home branch is a fallback, not a restriction — anyone can punch at any branch, and the punch records where they actually were. It is used when GPS is unavailable, to put a branch's own people at the front of its kiosk, and to report per branch.")}
        </p>

        <p className="mt-2 text-xs text-muted-foreground">
          {tr("Attendance device: staff place a finger, then tap their card if the work rules ask for one. To link the first manager card, tap it on the device and type the UID it shows into the manager's row.")}
        </p>
        {/* Loaders, drivers, helpers: no app login, only attendance under their name. */}
        <form
          className="mt-4 flex flex-wrap items-end gap-2 rounded-lg border border-dashed border-border/60 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            post(
              '/api/stock/users',
              {
                method: 'POST',
                body: JSON.stringify({
                  ...staffForm,
                  defaultLocationId: staffForm.defaultLocationId || null,
                  hasLogin: false,
                  role: 'stock_maintainer',
                }),
              },
              () => {
                say('staff', tr`${staffForm.name} added. Enroll their finger below.`);
                setStaffForm({ name: '', phone: '', defaultLocationId: '' });
                onEmployeesChanged?.();
              },
              'staff'
            );
          }}
        >
          <p className="w-full text-xs font-bold">{tr('Add staff without a login')}</p>
          <p className="-mt-1 w-full text-xs text-muted-foreground">
            {tr('For people who only punch at the attendance device and never use the app. Their attendance is recorded under this name.')}
          </p>
          <div className="flex-1">
            <label className={FORM_LABEL_CLASS} htmlFor="staff-name">{tr('Name')}</label>
            <input
              id="staff-name"
              required
              value={staffForm.name}
              onChange={(e) => setStaffForm((f) => ({ ...f, name: e.target.value }))}
              className={FORM_INPUT_CLASS}
            />
          </div>
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="staff-phone">{tr('Phone')}</label>
            <input
              id="staff-phone"
              required
              type="tel"
              inputMode="tel"
              value={staffForm.phone}
              onChange={(e) => setStaffForm((f) => ({ ...f, phone: e.target.value }))}
              className={FORM_INPUT_CLASS}
            />
          </div>
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="staff-branch">{tr('Home branch')}</label>
            <SelectField
              id="staff-branch"
              value={staffForm.defaultLocationId}
              onChange={(e) => setStaffForm((f) => ({ ...f, defaultLocationId: e.target.value }))}
              className={FORM_INPUT_CLASS}
            >
              <option value="">{tr('No home branch')}</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>{loc.name}</option>
              ))}
            </SelectField>
          </div>
          <button type="submit" className={PILL_BUTTON_CLASS}>
            <Plus className="h-3.5 w-3.5" />
            {tr('Add')}
          </button>
        </form>

        {devices.length > 1 ? (
          <SelectField
            value={enrollDevice}
            aria-label={tr('Device to enroll on')}
            onChange={(e) => setEnrollDeviceId(e.target.value)}
            className={`${FORM_INPUT_CLASS} mt-2 w-auto`}
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>{tr`Enroll on: ${d.label}`}</option>
            ))}
          </SelectField>
        ) : null}

        <div className="mt-4 space-y-2">
          {employees.map((emp) => (
            <div key={emp.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 p-4">
              <div className="min-w-[10rem] flex-1">
                <p className="text-xs font-bold">
                  {emp.name}
                  {!emp.hasLogin ? (
                    <span className="ml-2 text-xs font-medium text-slate-500">{tr('no login')}</span>
                  ) : null}
                  {emp.hasPin ? (
                    <span className="ml-2 text-xs font-semibold text-emerald-600">{tr('pin')}</span>
                  ) : null}
                  {emp.hasFinger ? (
                    <span className="ml-2 text-xs font-semibold text-emerald-600">{tr('finger')}</span>
                  ) : null}
                  {emp.hasCard ? (
                    <span className="ml-2 text-xs font-semibold text-emerald-600">{tr('card')}</span>
                  ) : null}
                </p>
                <p className="text-xs font-medium text-slate-500">{emp.role}</p>
              </div>

              <SelectField
                value={emp.defaultLocationId ?? ''}
                aria-label={tr`Home branch for ${emp.name}`}
                onChange={(e) =>
                  post(
                    '/api/stock/attendance/employees',
                    {
                      method: 'PATCH',
                      body: JSON.stringify({
                        userId: emp.id,
                        defaultLocationId: e.target.value === '' ? null : Number(e.target.value),
                      }),
                    },
                    () => {
                      say('staff', tr`${emp.name} updated`);
                      onEmployeesChanged?.();
                    },
                    'staff'
                  )
                }
                className={`${FORM_INPUT_CLASS} w-auto`}
              >
                <option value="">{tr('No home branch')}</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>{loc.name}</option>
                ))}
              </SelectField>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <input
                  type="checkbox"
                  checked={emp.tracksAttendance}
                  onChange={(e) =>
                    post(
                      '/api/stock/attendance/employees',
                      {
                        method: 'PATCH',
                        body: JSON.stringify({ userId: emp.id, tracksAttendance: e.target.checked }),
                      },
                      () => {
                        say('staff', tr`${emp.name} updated`);
                        onEmployeesChanged?.();
                      },
                      'staff'
                    )
                  }
                  className="h-4 w-4 rounded-lg border-border/60"
                />
                {tr('Tracked')}
              </label>

              {/* Attendance device: finger first, then card. */}
              <div className="flex w-full flex-wrap items-center gap-2">
                <input
                  key={emp.cardUid || 'none'}
                  defaultValue={emp.cardUid || ''}
                  aria-label={tr`Card UID for ${emp.name}`}
                  placeholder={tr('Card UID (shown on device)')}
                  onBlur={(e) => {
                    const value = e.target.value.trim();
                    if (value !== (emp.cardUid || '')) patchEmployee(emp, { cardUid: value }, tr`${emp.name}'s card updated`);
                  }}
                  className={`${FORM_INPUT_CLASS} w-48 font-mono`}
                />
                <button type="button" onClick={() => startEnroll(emp, 'finger')} className={PILL_BUTTON_CLASS}>
                  {tr('Enroll finger')}
                </button>
                <button type="button" onClick={() => startEnroll(emp, 'both')} className={PILL_BUTTON_CLASS}>
                  {tr('Enroll finger + card')}
                </button>
                {emp.hasFinger ? (
                  <button type="button" onClick={() => startEnroll(emp, 'card')} className={PILL_BUTTON_CLASS}>
                    {emp.hasCard ? tr('Replace card') : tr('Add card')}
                  </button>
                ) : null}
                {emp.hasFinger || emp.hasCard ? (
                  <button
                    type="button"
                    onClick={() => patchEmployee(emp, { unlinkDevice: true }, tr`${emp.name}'s finger and card unlinked`)}
                    className="text-xs font-semibold text-slate-500 hover:text-rose-500"
                  >
                    {tr('Unlink')}
                  </button>
                ) : null}
              </div>
            </div>
          ))}
          {!employees.length ? <p className="text-xs font-bold text-slate-500">{tr('No active employees.')}</p> : null}
        </div>
      </div>

      {/* Branches — add a site, set its geofence anchor, retire it. Shared with
          /stock/admin so a manager finds it wherever they look. The radius that
          these anchors are measured against is the global setting above. */}
      <BranchesPanel onChanged={load} />

      {/* Kiosk devices */}
      <div className={CLASSES.card}>
        <h2 className={CLASSES.title}>{tr('Kiosk devices')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {tr('Pair a showroom tablet, then open the pairing link on that tablet once.')}
        </p>

        <form
          className="mt-4 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            post(
              '/api/stock/attendance/devices',
              { method: 'POST', body: JSON.stringify(deviceForm) },
              (json) => {
                setNewToken(json.pairingPath);
                setDeviceForm({ label: '', locationId: '' });
                load();
              },
              'devices'
            );
          }}
        >
          <div className="flex-1">
            <label className={FORM_LABEL_CLASS} htmlFor="device-label">{tr('Label')}</label>
            <input
              id="device-label"
              required
              value={deviceForm.label}
              onChange={(e) => setDeviceForm((f) => ({ ...f, label: e.target.value }))}
              className={FORM_INPUT_CLASS}
              placeholder={tr('Showroom counter tablet')}
            />
          </div>
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="device-location">{tr('Location')}</label>
            <SelectField
              id="device-location"
              value={deviceForm.locationId}
              onChange={(e) => setDeviceForm((f) => ({ ...f, locationId: e.target.value }))}
              className={FORM_INPUT_CLASS}
            >
              <option value="">{tr('None')}</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>{loc.name}</option>
              ))}
            </SelectField>
          </div>
          <button type="submit" className={PILL_BUTTON_CLASS}>
            <Plus className="h-3.5 w-3.5" />
            {tr('Pair device')}
          </button>
        </form>

        {newToken ? (
          <div className="mt-4 rounded-lg bg-muted p-4">
            <p className="text-xs font-semibold text-amber-700">
              {tr('Open this on the tablet now — it is shown only once. For the attendance device, its token is the part after ')}<code>pair=</code>.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 overflow-x-auto whitespace-nowrap rounded-lg bg-background px-2 py-2 text-xs">
                {newToken}
              </code>
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(`${window.location.origin}${newToken}`)}
                className={PILL_BUTTON_CLASS}
              >
                <Copy className="h-3.5 w-3.5" />
                {tr('Copy')}
              </button>
            </div>
          </div>
        ) : null}

        <div className="mt-4 space-y-2">
          {devices.map((device) => (
            <div key={device.id} className="flex items-center justify-between rounded-lg border border-border/60 p-4">
              <div>
                <p className="text-xs font-bold">{device.label}</p>
                <p className="text-xs text-muted-foreground">
                  {device.location_name || tr('No location')}
                  {device.last_seen_at ? tr` · last used ${device.last_seen_at.replace('T', ' ').slice(0, 16)}` : tr(' · never used')}
                </p>
              </div>
              <button
                type="button"
                aria-label={tr`Revoke ${device.label}`}
                onClick={() => post(`/api/stock/attendance/devices?id=${device.id}`, { method: 'DELETE' }, load, 'devices')}
                className="text-slate-500 hover:text-rose-500"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          {!devices.length ? <p className="text-xs font-bold text-slate-500">{tr('No kiosk devices paired.')}</p> : null}
        </div>
      </div>

      {/* Only whole-page load failures land here now; everything a button
          triggers reports next to that button. */}
      {error ? <p className="text-xs font-bold text-rose-500">{error}</p> : null}
    </div>
  );
}
