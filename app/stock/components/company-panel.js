'use client';

import { Loading } from '@/components/ui/flower';
import { useEffect, useRef, useState } from 'react';
import { Check, ImageUp, Save, Trash2 } from 'lucide-react';
import { ACCENTS } from '@/lib/accent.mjs';
import { CLASSES, FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { ErrorBox } from './error-box';
import { CompanyMark } from '@/components/ui/brand-mark';
import { tr } from '@/lib/translations';

const MAX_KB = 300;

/**
 * Settings → Company: the name and logo every screen and printed invoice shows.
 * Legal details (GSTIN, address, bank) belong to each business, under GST &
 * branches. Saving reloads the page so the header picks the change up.
 */
export function CompanyPanel() {
  const [company, setCompany] = useState(null);
  const [canManage, setCanManage] = useState(false);
  const [name, setName] = useState('');
  const [terms, setTerms] = useState('');
  const [deliveryTerms, setDeliveryTerms] = useState('');
  const [state, setState] = useState({ busy: false, error: '' });
  const fileRef = useRef(null);

  useEffect(() => {
    fetch('/api/stock/company', { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || tr('Failed to load company'));
        setCompany(json.company);
        setName(json.company?.name || '');
        setTerms(json.company?.invoiceTerms || '');
        setDeliveryTerms(json.company?.deliveryTerms || '');
        setCanManage(Boolean(json.canManage));
      })
      .catch((err) => setState({ busy: false, error: err.message }));
  }, []);

  async function send(url, options) {
    setState({ busy: true, error: '' });
    try {
      const res = await fetch(url, options);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Could not save'));
      window.location.reload();
    } catch (err) {
      setState({ busy: false, error: err.message });
    }
  }

  function upload(file) {
    if (!file) return;
    if (file.size > MAX_KB * 1000) {
      setState({ busy: false, error: tr`The logo must be at most ${MAX_KB} KB.` });
      return;
    }
    send('/api/stock/company/logo', { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
  }

  if (!company) {
    return <div className={CLASSES.card}>{state.error ? <ErrorBox error={state.error} /> : <Loading className="h-40" />}</div>;
  }

  return (
    <div className={CLASSES.card}>
      <p className="mt-1 text-xs text-muted-foreground">
        {tr('Shown in the app header for everyone on your staff, and on printed invoices.')}
      </p>

      <form
        className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send('/api/stock/company', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
        }}
      >
        <div className="min-w-[14rem] flex-1">
          <label className={FORM_LABEL_CLASS} htmlFor="company-name">{tr('Company name')}</label>
          <input id="company-name" required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={FORM_INPUT_CLASS} disabled={!canManage} />
        </div>
        {canManage ? (
          <button type="submit" disabled={state.busy || name.trim() === company.name} className={PILL_PRIMARY_BUTTON_CLASS}>
            <Save className="h-3.5 w-3.5" />{tr(' Save name')}
          </button>
        ) : null}
      </form>

      <div className="mt-6 flex flex-wrap items-center gap-4">
        <CompanyMark name={company.name} logo={company.logo} logoDark={company.logoDark} size={64} />
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {tr`Logo: PNG, JPEG or WebP, at most ${MAX_KB} KB. A square image looks best. Without one, your initials are shown.`}
          </p>
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
              <button type="button" disabled={state.busy} onClick={() => fileRef.current?.click()} className={PILL_BUTTON_CLASS}>
                <ImageUp className="h-3.5 w-3.5" /> {company.hasUploadedLogo ? tr('Replace logo') : tr('Upload logo')}
              </button>
              {company.hasUploadedLogo ? (
                <button type="button" disabled={state.busy} onClick={() => send('/api/stock/company/logo', { method: 'DELETE' })} className={PILL_BUTTON_CLASS}>
                  <Trash2 className="h-3.5 w-3.5" />{tr(' Remove')}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-6">
        <p id="accent-label" className={FORM_LABEL_CLASS}>{tr('Accent colour')}</p>
        <div role="radiogroup" aria-labelledby="accent-label" className="flex flex-wrap gap-2">
          {Object.entries(ACCENTS).map(([key, { label, light }]) => {
            const selected = company.accent === key;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={tr(label)}
                title={tr(label)}
                disabled={!canManage || state.busy}
                onClick={() => !selected && send('/api/stock/company', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accent: key }) })}
                className={`flex h-9 w-9 items-center justify-center rounded-full text-white ring-offset-2 ring-offset-card transition disabled:cursor-not-allowed disabled:opacity-60 ${selected ? 'ring-1 ring-foreground/70' : 'hover:scale-105'}`}
                style={{ backgroundColor: `rgb(${light})` }}
              >
                {selected ? <Check className="h-4 w-4" strokeWidth={3} /> : null}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{tr('Buttons, links and highlights across the app use this colour for everyone in your company.')}</p>
      </div>

      <form
        className="mt-6"
        onSubmit={(e) => {
          e.preventDefault();
          send('/api/stock/company', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ invoiceTerms: terms, deliveryTerms }) });
        }}
      >
        <label className={FORM_LABEL_CLASS} htmlFor="invoice-terms">{tr('Declaration')}</label>
        <textarea
          id="invoice-terms"
          rows={6}
          maxLength={2000}
          value={terms}
          onChange={(e) => setTerms(e.target.value)}
          disabled={!canManage}
          placeholder="We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct."
          className={FORM_INPUT_CLASS}
        />
        <p className="mt-2 text-xs text-muted-foreground">{tr('Printed at the bottom of every invoice, one term per line. Left empty, the standard GST declaration is printed.')}</p>

        <label className={`${FORM_LABEL_CLASS} mt-4`} htmlFor="delivery-terms">{tr('Terms of delivery')}</label>
        <textarea
          id="delivery-terms"
          rows={6}
          maxLength={2000}
          value={deliveryTerms}
          onChange={(e) => setDeliveryTerms(e.target.value)}
          disabled={!canManage}
          className={FORM_INPUT_CLASS}
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">{tr('Printed in the Terms of Delivery box, near the top right of the invoice, one term per line. Left empty, the box stays blank.')}</p>
          {canManage ? (
            <button
              type="submit"
              disabled={state.busy || (terms.trim() === (company.invoiceTerms || '') && deliveryTerms.trim() === (company.deliveryTerms || ''))}
              className={PILL_PRIMARY_BUTTON_CLASS}
            >
              <Save className="h-3.5 w-3.5" />{tr(' Save terms')}
            </button>
          ) : null}
        </div>
      </form>

      {/* Fixed by the app today; shown so nobody hunts for a setting that does not exist yet. */}
      <dl className="mt-6 grid gap-2 text-sm sm:grid-cols-3">
        <div><dt className="text-xs font-medium text-muted-foreground">{tr('Financial year')}</dt><dd>{tr('April to March')}</dd></div>
        <div><dt className="text-xs font-medium text-muted-foreground">{tr('Time zone')}</dt><dd>{tr('India (IST)')}</dd></div>
        <div><dt className="text-xs font-medium text-muted-foreground">{tr('Currency')}</dt><dd>{tr('Indian rupee (₹)')}</dd></div>
      </dl>

      {state.error ? <p className="mt-2 text-xs text-rose-600">{state.error}</p> : null}
      {!canManage ? <p className="mt-2 text-xs text-muted-foreground">{tr('Only a manager can change these.')}</p> : null}
    </div>
  );
}
