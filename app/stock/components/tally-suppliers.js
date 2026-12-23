'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from '@/app/stock/components/stock-toast';
import { CLASSES, FORM_INPUT_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { SelectField } from '@/components/ui/select';
import { supplierKey } from '@/lib/tally-suppliers.mjs';
import { Chip, HEAD_CLASS, LIST_CLASS, RowCheck, SelectBar, rowClass } from './tally-batch';
import { tr } from '@/lib/translations';

/**
 * Tally → Suppliers: which app supplier each Tally supplier ledger
 * is, so Tally purchases (and later purchase orders) land on one supplier.
 * Proposed by GSTIN, then name; nothing is linked or made until confirmed.
 */

const API = '/api/stock/tally-sync/suppliers';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const COLS = 'grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,1.2fr)_minmax(0,1.3fr)]';
const spaces = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const n = (v) => Number(v || 0).toLocaleString('en-IN');
const STATE = { match: ['green', 'Match'], check: ['amber', 'Check'], create: ['blue', 'New'], linked: ['green', 'Linked'] };

export function TallySuppliers({ ask, run }) {
  const [data, setData] = useState(null);
  const [pick, setPick] = useState({}); // ledger → { to: supplier id | 'create', on }
  const load = useCallback(() => {
    fetch(API, { cache: 'no-store' }).then(async (res) => {
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Could not load suppliers'));
      setData(json); setPick({});
    }).catch((err) => toast.error(err.message));
  }, []);
  useEffect(load, [load]);
  if (!data) return null;

  const open = data.rows.filter((r) => r.state !== 'linked');
  const linked = data.rows.filter((r) => r.state === 'linked');
  const name = new Map(data.suppliers.map((s) => [s.id, s.name]));
  // Match and New start ticked; Check waits for a person to look.
  const choice = (r) => ({ to: r.state === 'create' ? 'create' : r.id, on: r.state !== 'check', ...pick[r.ledger] });
  const ticked = open.filter((r) => choice(r).on && choice(r).to != null);
  const makes = ticked.filter((r) => choice(r).to === 'create');
  const set = (ledger, patch) => setPick((p) => ({ ...p, [ledger]: { ...p[ledger], ...patch } }));

  const confirm = () => ask(tr`Link ${n(ticked.length)} Tally supplier${ticked.length === 1 ? '' : 's'}?`,
    `${makes.length ? tr`${n(makes.length)} new app supplier${makes.length === 1 ? ' is' : 's are'} made from Tally (name, GSTIN, address). ` : ''}`
      + tr('Linked suppliers get only their empty GSTIN and address filled from Tally, never overwritten. Tally purchases then carry the app supplier.'),
    () => run({
      title: tr('Linking suppliers'),
      finish: (count) => tr`${n(count)} supplier${count === 1 ? '' : 's'} linked.`,
      after: load,
      steps: [{
        label: tr('Suppliers'), rows: ticked, size: 100,
        // Two ledgers of one new firm go in one batch, so it is made once.
        keyOf: (r) => (choice(r).to === 'create' ? supplierKey(r.fields?.name || r.ledger) : r.ledger),
        url: API,
        body: (rows) => ({ action: 'link', rows: rows.map((r) => (choice(r).to === 'create' ? { ledger: r.ledger, make: true } : { ledger: r.ledger, supplierId: choice(r).to })) }),
      }],
    }));
  const unlink = (r) => ask(tr`Unlink ${spaces(r.ledger)}?`, tr('The app supplier stays; this Tally supplier is proposed again.'),
    () => fetch(API, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'unlink', ledger: r.ledger }) })
      .then(async (res) => { const json = await res.json(); if (!res.ok) throw new Error(json.error); toast.success('Unlinked.'); load(); })
      .catch((err) => toast.error(err.message)), { confirmText: tr('Unlink') });

  return (
    <div className={CLASSES.card}>
      <h2 className={CLASSES.title}>{tr('Suppliers ')}<span className="font-normal text-slate-500">{tr`${n(open.length)} to link · ${n(linked.length)} linked`}</span></h2>
      <p className={`mt-1 ${SUBTLE}`}>
        {tr`Each Tally supplier is one app supplier, matched by GSTIN, then by name. Purchases from Tally carry it.${data.rows.length ? '' : tr(' None yet: Tally purchases are stored once their series are (Names tab → Purchases → Store purchases).')}`}
      </p>
      {open.length ? (
        <>
          <div className={`mt-3 max-h-[36rem] overflow-y-auto ${LIST_CLASS}`}>
            <div className={`${HEAD_CLASS} ${COLS}`}><span /><span>{tr('Tally supplier')}</span><span>{tr('App supplier')}</span></div>
            {open.map((r) => {
              const c = choice(r);
              return (
                <div key={r.ledger} className={`${rowClass(c.on)} ${COLS} text-xs`}>
                  <RowCheck label={tr`Link ${spaces(r.ledger)}`} checked={c.on} disabled={c.to == null} onChange={(on) => set(r.ledger, { on })} />
                  <span className="min-w-0">
                    <span className="font-medium text-sm">{spaces(r.ledger)}</span> <Chip tone={STATE[r.state][0]}>{tr(STATE[r.state][1])}</Chip>
                    <span className={`block ${SUBTLE}`}>{[r.gstin, tr`${n(r.invoices)} purchase${r.invoices === 1 ? '' : 's'}`, r.lastDate].filter(Boolean).join(' · ')}</span>
                    {r.why ? <span className="block text-amber-700 dark:text-amber-400">{r.why}</span> : null}
                  </span>
                  <span className="col-start-2 min-w-0 md:col-start-auto">
                    <SelectField aria-label={tr`App supplier for ${spaces(r.ledger)}`} className={FORM_INPUT_CLASS} value={String(c.to ?? '')}
                      onChange={(e) => set(r.ledger, { to: e.target.value === 'create' ? 'create' : Number(e.target.value) || null, on: Boolean(e.target.value) })}>
                      {r.state === 'create' ? <option value="create">{tr`New: ${r.fields.name}`}</option> : null}
                      {r.state !== 'create' ? <option value="">{tr('Pick a supplier…')}</option> : null}
                      {data.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.gst_number ? ` · ${s.gst_number}` : ''}</option>)}
                    </SelectField>
                    {c.to === 'create' && (r.fields.gstin || r.fields.address) ? <span className={`mt-1 block ${SUBTLE}`}>{[r.fields.gstin, r.fields.address].filter(Boolean).join(' · ')}</span> : null}
                  </span>
                </div>
              );
            })}
          </div>
          <SelectBar total={open.length} selected={ticked.length}
            onAll={(on) => setPick(Object.fromEntries(open.map((r) => [r.ledger, { ...pick[r.ledger], on: on && choice(r).to != null }])))}>
            {ticked.length ? <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={confirm}>{tr`Link ${n(ticked.length)}${makes.length ? tr` (${n(makes.length)} new)` : ''}`}</button> : null}
          </SelectBar>
        </>
      ) : null}
      {linked.length ? (
        <details className="mt-4">
          <summary className={`cursor-pointer ${SUBTLE}`}>{tr`${n(linked.length)} linked`}</summary>
          <div className={`mt-2 max-h-80 overflow-y-auto ${LIST_CLASS}`}>
            {linked.map((r) => (
              <div key={r.ledger} className={`${rowClass(false)} grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] text-xs`}>
                <span className="min-w-0">{spaces(r.ledger)}</span>
                <span className="min-w-0">{name.get(r.id) || `#${r.id}`}</span>
                <button type="button" className={PILL_BUTTON_CLASS} onClick={() => unlink(r)}>{tr('Unlink')}</button>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}
