'use client';

import { useState } from 'react';
import { toast } from '@/app/stock/components/stock-toast';
import { FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '@/app/stock/lib/stock-utils';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { validateStockPassword } from '@/lib/password-policy';
import { tr } from '@/lib/translations';

const ROLES = [
  ['stock_maintainer', 'Stock Maintainer'],
  ['salesperson', 'Salesperson'],
  ['read_only_admin', 'Read-Only Admin'],
  ['manager', 'Manager'],
  ['admin', 'System Admin'],
];

/** Email, password and role for `person`, who is on the staff list without a login. Mount with a key per person. */
export function GiveLoginDialog({ person, onClose, onDone }) {
  const [form, setForm] = useState({ email: '', role: person.role || 'stock_maintainer', password: '', confirm: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const field = (key) => ({
    id: `give-login-${key}`,
    value: form[key],
    disabled: saving,
    className: FORM_INPUT_CLASS,
    onChange: (event) => { const { value } = event.target; setForm((f) => ({ ...f, [key]: value })); setError(null); },
  });

  async function submit(event) {
    event.preventDefault();
    const problem = validateStockPassword(form.password)
      || (form.password !== form.confirm ? 'Passwords do not match.' : '');
    if (problem) { setError(tr(problem)); return; }

    setSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/stock/users', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: person.id, email: form.email, role: form.role, password: form.password }),
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error);
      toast({ type: 'success', message: tr`${person.full_name} can now sign in.` });
      onDone(json.user);
    } catch (err) {
      setError(tr(err.message || 'Could not create the login. Nothing was changed.'));
      setSaving(false);
    }
  }

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{tr`Give ${person.full_name} a login`}</AlertDialogTitle>
          <AlertDialogDescription>{tr('Their attendance, finger and salary stay on the same record.')}</AlertDialogDescription>
        </AlertDialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <label className="block">
            <span className={FORM_LABEL_CLASS}>{tr('Email Address')}</span>
            <input type="email" required autoComplete="off" {...field('email')} />
          </label>
          <label className="block">
            <span className={FORM_LABEL_CLASS}>{tr('Role')}</span>
            <select {...field('role')}>
              {ROLES.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={FORM_LABEL_CLASS}>{tr('Password')}</span>
            <input type="password" required autoComplete="new-password" aria-describedby="give-login-hint" {...field('password')} />
            <span id="give-login-hint" className="mt-1 block text-xs text-muted-foreground">
              {tr('At least 12 characters, with 3 of: small letters, capital letters, numbers, symbols.')}
            </span>
          </label>
          <label className="block">
            <span className={FORM_LABEL_CLASS}>{tr('Confirm Password')}</span>
            <input type="password" required autoComplete="new-password" {...field('confirm')} />
          </label>
          {error ? <p role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-400">{error}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={saving}>{tr('Cancel')}</AlertDialogCancel>
            <button type="submit" disabled={saving} className={PILL_PRIMARY_BUTTON_CLASS}>
              {saving ? tr('Saving…') : tr('Give login')}
            </button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
