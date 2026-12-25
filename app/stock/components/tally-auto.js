'use client';

import { useCallback, useEffect, useState } from 'react';
import { ListPlus } from 'lucide-react';
import { toast } from '@/app/stock/components/stock-toast';
import { CLASSES, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { Chip, LIST_CLASS, rowClass } from './tally-batch';
import { formatDay as day } from '@/lib/dates.mjs';
import { tr } from '@/lib/translations';

const API = '/api/stock/tally-sync/auto';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const ACTION = { create: ['green', 'New'], link: ['blue', 'Link'], wait: ['amber', 'You decide'] };
const ORDER = ['create', 'link', 'wait'];
const spaces = (s) => String(s || '').replace(/\s+/g, ' ').trim();

async function call(body) {
  const res = await fetch(API, body ? { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || tr('Request failed'));
  return json;
}

function Rows({ rows, openTab, line }) {
  return (
    <div className={`mt-3 max-h-[28rem] overflow-y-auto ${LIST_CLASS}`}>
      {rows.map((r) => {
        const [tone, word] = ACTION[r.action || r.how] || ACTION.link;
        return (
          <div key={`${r.kind}|${r.name}`} className={`${rowClass(false)} md:grid-cols-[6rem_minmax(0,1fr)_auto]`}>
            <span><Chip tone={tone}>{tr(word)}</Chip></span>
            <span className="min-w-0"><span className="font-medium">{spaces(r.name)}</span><span className={`block ${SUBTLE}`}>{line(r)}</span></span>
            <button type="button" className={PILL_BUTTON_CLASS} onClick={() => openTab(r.kind === 'item' ? 'products' : 'customers', { name: r.name, group: r.group })}>{tr('Open')}</button>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Tally → Review: new Tally customers and products added without a person
 * (lib/tally-auto.js). Off, it shows what switching on would do; on, what waits
 * for a person and what was added, each opening its row to correct it.
 */
export function AutoAddCard({ ask, openTab, onDone }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => call().then(setData).catch((err) => toast.error(err.message)), []);
  useEffect(() => { load(); }, [load]);
  if (!data?.ready) return null; // To load is off: no bills wait

  const plan = [...data.plan].sort((a, b) => ORDER.indexOf(a.action) - ORDER.indexOf(b.action));
  const number = (action, kind) => plan.filter((r) => r.action === action && r.kind === kind).length;
  const sure = plan.filter((r) => r.action !== 'wait').length;

  async function act(work) {
    setBusy(true);
    try { await work(); } catch (err) { toast.error(err.message); }
    await load();
    setBusy(false);
    onDone();
  }
  const addNow = async () => {
    let added = 0;
    for (;;) {
      const r = await call({ action: 'run' });
      added += r.items + r.parties;
      if (!r.left || !(r.items + r.parties)) break;
    }
    toast.success(tr`${added} added.`);
  };
  const turn = (on) => (on
    ? ask(tr('Add new customers and products automatically?'),
      tr`Now: ${number('create', 'party')} new customers and ${number('link', 'party')} linked, ${number('create', 'item')} new products and ${number('link', 'item')} linked. After that, each one Tally sends is added the same way. No stock moves: a new product starts at 0, and trucks are still loaded and approved by people.`,
      () => act(async () => { await call({ action: 'set', on: true }); await addNow(); }), { confirmText: tr('Switch on') })
    : ask(tr('Stop adding automatically?'), tr('What was added stays. New Tally customers and products wait for you again.'),
      () => act(async () => { await call({ action: 'set', on: false }); toast.success(tr('Switched off.')); }), { confirmText: tr('Switch off') }));

  const willBe = (r) => {
    const bills = `${r.bills} ${r.bills === 1 ? tr('bill') : tr('bills')}`;
    if (r.action === 'wait') return `${bills} · ${tr(r.why)}`;
    const pieces = r.pieces ? ` · ${r.fromSize ? tr`${r.pieces} pieces a box, from its size` : tr`${r.pieces} pieces a box`}` : '';
    return `${bills} → ${r.target}${pieces}`;
  };
  const was = (r) => [day(r.at), [r.target, r.size, r.grade, r.pieces ? tr`${r.pieces} pieces a box` : null, r.phone].filter(Boolean).join(' · ')].join(' → ');

  return (
    <div className={CLASSES.card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={`${CLASSES.title} flex items-center gap-2`}>
          <ListPlus className="h-4 w-4" />{tr('New customers and products')}
          <Chip tone={data.on ? 'green' : 'grey'}>{data.on ? tr('Added automatically') : tr('Automatic adding is off')}</Chip>
        </h2>
        <span className="flex flex-wrap gap-2">
          {data.on && sure ? <button type="button" disabled={busy} className={PILL_PRIMARY_BUTTON_CLASS} onClick={() => act(addNow)}>{tr`Add ${sure} now`}</button> : null}
          <button type="button" disabled={busy} className={data.on ? PILL_BUTTON_CLASS : PILL_PRIMARY_BUTTON_CLASS} onClick={() => turn(!data.on)}>{data.on ? tr('Switch off') : tr('Switch on')}</button>
        </span>
      </div>
      <p className={`mt-1 ${SUBTLE}`}>
        {data.on
          ? tr('Tally customers and products on bills waiting to load are linked or added when the app is certain. The rest wait for you, with the reason.')
          : tr('Switched on, the app does this by itself whenever it is certain, and leaves the rest to you. Read the list first.')}
      </p>
      {/* Once on, these are also the Bill blockers below: folded away. */}
      {plan.length ? (
        <details className="mt-3" open={!data.on}>
          <summary className="cursor-pointer text-sm font-medium">{tr`On bills now (${plan.length})`}</summary>
          <Rows rows={plan} openTab={openTab} line={willBe} />
        </details>
      ) : null}
      {data.added.length ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium">{tr`Added in the last 14 days (${data.added.length})`}</summary>
          <Rows rows={data.added} openTab={openTab} line={was} />
        </details>
      ) : null}
    </div>
  );
}
