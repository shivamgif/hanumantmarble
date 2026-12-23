'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS, tabButtonClass } from '../lib/stock-utils';
import { TabTrack } from './tab-track';
import { finishOf } from '@/lib/product-twins.mjs';
import { Chip, HEAD_CLASS, LIST_CLASS, RowCheck, SelectBar, rowClass } from './tally-batch';
import { tr } from '@/lib/translations';

/**
 * Tally → Tally products → Twins: one tile entered twice, found from
 * the bills (staff dispatched the other product for Tally's). Ticked pairs go as
 * merge requests, a batch at a time; another approver approves each in the Admin hub.
 */

const API = '/api/stock/product-merge';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const SECTION = 'text-sm font-semibold text-slate-900 dark:text-slate-100';
const plural = (n, one, many) => `${Number(n).toLocaleString('en-IN')} ${Number(n) === 1 ? one : many}`;
const GROUPS = [
  ['ready', 'Ready', 'green', 'Same unit and pieces a box: the product made from Tally goes into the one staff use, which keeps its stock.'],
  ['check', 'Check', 'amber', 'Matt and polished, another size, grade or brand, or a code letter on each name (J / KV2, M/C / M/S): merge only if they are the same tile. If a detail is just saved wrong, correct it on the Stock page first: the kept product keeps its own details.'],
  ['unit', 'Fix unit first', 'red', 'The unit or pieces a box differ. Pieces a box: tap the right count under the pair to save it on both, and the pair moves on. A different unit (box, sqft, bag) is still corrected on the Stock page.'],
];
const COLS = 'grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)_4.5rem]';
const keyOf = (t) => `${t.keepId}-${t.dropId}`;

// Details staff tell tiles apart by; one that differs from the other side shows in amber.
const DETAILS = [
  ['size', (i) => i.size],
  ['finish', (i) => i.finish || finishOf(i).replace(/^./, (c) => c.toUpperCase())],
  ['grade', (i) => i.grade],
  ['thickness', (i) => (i.thickness_mm ? tr`${Number(i.thickness_mm)} mm` : '')],
  ['pieces', (i) => (i.pieces_per_box ? tr`${i.pieces_per_box} a box` : '')],
  ['brand', (i) => i.brand],
];
const same = (x, y) => String(x ?? '').toLowerCase().replace(/\s|mm/g, '') === String(y ?? '').toLowerCase().replace(/\s|mm/g, '');

function Side({ item, other }) {
  const details = DETAILS.map(([key, get]) => [key, get(item), get(other)]).filter(([, v]) => v);
  return (
    <span className="min-w-0">
      <span className="block truncate font-medium">{item.name} <span className="text-xs font-normal text-muted-foreground">#{item.id}</span></span>
      <span className={`block ${SUBTLE}`}>
        {details.map(([key, v, o], n) => (
          <span key={key}>{n ? ' · ' : ''}
            <span className={o && !same(v, o) ? 'font-medium text-amber-700 dark:text-amber-400' : ''} title={o && !same(v, o) ? tr`The other one: ${o}` : undefined}>{v}</span>
          </span>
        ))}
      </span>
      <span className={`block ${SUBTLE}`}>
        {tr`Stock ${Number(item.stock).toLocaleString('en-IN')} ${item.unit_of_measure}${item.to_load ? tr` · in ${plural(item.to_load, tr('To load item'), tr('To load items'))}` : ''}`}
      </span>
    </span>
  );
}

export function TallyTwins({ ask, run }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [picked, setTab] = useState('');
  const [sel, setSel] = useState(new Set());
  const [swapped, setSwapped] = useState(new Set()); // keys whose kept and merged-away sides the person swapped

  const load = useCallback(() => {
    fetch(`${API}?view=twins`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || tr('Could not load the twins'));
        setData(json);
        setSel(new Set());
        setSwapped(new Set());
      })
      .catch((err) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  if (!data) return <div className="mt-6"><p className={SUBTLE}>{error || tr('Looking for twin products…')}</p></div>;

  const pairs = data.twins.map((t) => (swapped.has(keyOf(t))
    ? { ...t, keepId: t.dropId, dropId: t.keepId, keep: t.drop, drop: t.keep } : t));
  const counts = Object.fromEntries(GROUPS.map(([g]) => [g, pairs.filter((t) => t.group === g).length]));
  // The first group with something in it, until one is picked (or the picked one empties).
  const tab = counts[picked] ? picked : (GROUPS.find(([g]) => counts[g]) || GROUPS[0])[0];
  const shown = pairs.filter((t) => t.group === tab);
  const canTick = (t) => t.group !== 'unit' && !t.asked;
  const tickable = shown.filter(canTick);
  const ticked = pairs.filter((t) => sel.has(keyOf(t)) && canTick(t));
  const toggle = (t, on) => setSel((s) => { const next = new Set(s); if (on) next.add(keyOf(t)); else next.delete(keyOf(t)); return next; });

  // A pair that differs only in pieces a box: the right count is one of the two
  // (same tile), so each side's count is one tap that sets the other to it.
  const piecesFix = (t) => {
    const [a, b] = [t.keep, t.drop];
    if (a.unit_of_measure !== 'box' || b.unit_of_measure !== 'box') return [];
    return [[a, b], [b, a]].filter(([from, to]) => from.pieces_per_box && Number(from.pieces_per_box) !== Number(to.pieces_per_box));
  };
  const setPieces = (from, to) => ask(tr`${to.name}: ${from.pieces_per_box} a box?`,
    tr`${to.name} #${to.id} is saved as ${to.pieces_per_box || 'no'} pieces a box; ${from.name} #${from.id} as ${from.pieces_per_box}. `
      + tr`This saves ${from.pieces_per_box} a box on #${to.id}. Its box count stays as it is.`,
    () => run({
      title: tr`Saving ${from.pieces_per_box} a box`,
      finish: () => tr('Saved: the pair moves to Ready or Check.'),
      after: load,
      steps: [{ label: tr('Saving'), rows: [{ id: to.id, piecesPerBox: Number(from.pieces_per_box) }], size: 1, url: '/api/stock/items', body: (items) => ({ items }) }],
    }));

  const send = () => {
    const rows = ticked.map((t) => ({ keepId: t.keepId, dropId: t.dropId }));
    const requests = Math.ceil(rows.length / data.batch);
    ask(tr`Ask to merge ${plural(rows.length, tr('twin'), tr('twins'))}?`,
      tr`This sends ${plural(requests, tr('merge request'), tr('merge requests'))} of up to ${data.batch}. Nothing changes until another approver approves them in the Admin hub; `
        + tr('then each product made from Tally gives its stock, Tally link and To load items to the one kept, and becomes inactive.'),
      () => run({
        title: tr`Asking to merge ${plural(rows.length, tr('twin'), tr('twins'))}`,
        finish: (n) => tr`${plural(n, tr('twin'), tr('twins'))} sent for approval.`,
        after: load,
        steps: [{ label: tr('Sending'), rows, size: data.batch, url: API, body: (pairs) => ({ pairs }) }],
      }), {
        confirmText: tr`Ask to merge ${rows.length}`,
        // Every pair, from every group, in the same detail as its row.
        details: (
          <ul className="divide-y divide-border text-sm">
            {ticked.map((t) => (
              <li key={keyOf(t)} className="grid gap-1 px-3 py-2">
                <span className={SUBTLE}>{tr('Merged away')}</span><Side item={t.drop} other={t.keep} />
                <span className={SUBTLE}>{tr('→ Kept')}</span><Side item={t.keep} other={t.drop} />
              </li>
            ))}
          </ul>
        ),
      });
  };

  return (
    <div className="mt-6 space-y-2">
      <h3 className={SECTION}>{tr`Twins (${data.twins.length})`}</h3>
      <p className={SUBTLE}>
        {tr('The same tile as two products: on bills dispatched in the app, staff loaded the other product for what Tally billed. Merging keeps the one with stock, with its size, finish and other details; swap a row to keep the other. Details in amber differ between the two.')}
      </p>
      {data.twins.length ? (
        <>
          <TabTrack role="tablist" aria-label={tr('Twin groups')}>
            {GROUPS.map(([g, label]) => (
              <button key={g} type="button" role="tab" aria-selected={tab === g} disabled={!counts[g]}
                className={`${tabButtonClass(tab === g)} disabled:opacity-40`} onClick={() => setTab(g)}>
                {tr(label)} ({counts[g]})
              </button>
            ))}
          </TabTrack>
          <p className={SUBTLE}>{tr(GROUPS.find(([g]) => g === tab)[3])}</p>
          <div className={LIST_CLASS}>
            <div className={`${HEAD_CLASS} ${COLS}`}>
              <span className="w-4" /><span>{tr('Merged away, then inactive')}</span><span /><span>{tr('Kept')}</span><span className="text-right">{tr('Bills')}</span>
            </div>
            {shown.map((t) => {
              const k = keyOf(t);
              const [tone, label] = { ready: ['green', tr('Ready')], check: ['amber', tr('Check')], unit: ['red', 'Fix unit'] }[t.group];
              return (
                <div key={k} className={`${rowClass(sel.has(k))} ${COLS}`}>
                  <RowCheck label={tr`Merge ${t.drop.name} into ${t.keep.name}`} checked={sel.has(k)} disabled={!canTick(t)} onChange={(on) => toggle(t, on)} />
                  <Side item={t.drop} other={t.keep} />
                  <button type="button" title={tr('Swap which one is kept')} disabled={Boolean(t.asked)} aria-label={tr`Keep ${t.drop.name} instead`}
                    className="col-start-2 inline-flex h-10 w-10 items-center justify-center justify-self-start rounded-md text-slate-500 hover:bg-muted md:col-start-auto md:h-8 md:w-8 md:justify-self-center"
                    onClick={() => setSwapped((s) => { const next = new Set(s); if (next.has(k)) next.delete(k); else next.add(k); return next; })}>
                    <ArrowLeftRight className="h-4 w-4" />
                  </button>
                  <span className="col-start-2 md:col-start-auto"><Side item={t.keep} other={t.drop} /></span>
                  <span className="col-start-2 flex items-center gap-2 md:col-start-auto md:flex-col md:items-end md:gap-1">
                    <span className="tabular-nums" title={tr`${t.bills} of ${t.aBills} dispatched bills`}>{t.bills}/{t.aBills}</span>
                    {t.asked ? <Chip tone="blue" title={tr`Merge request ${t.asked}`}>{tr('Waiting for approval')}</Chip> : <Chip tone={tone}>{label}</Chip>}
                  </span>
                  {t.group === 'unit' && piecesFix(t).length ? (
                    <span className="col-start-2 flex flex-wrap items-center gap-2 md:col-span-3 md:col-start-2">
                      <span className={SUBTLE}>{tr('Pieces a box for both:')}</span>
                      {piecesFix(t).map(([from, to]) => (
                        <button key={from.id} type="button" className={PILL_BUTTON_CLASS} onClick={() => setPieces(from, to)}>
                          {tr`${from.pieces_per_box} a box`}
                        </button>
                      ))}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
          {tickable.length ? (
            <SelectBar total={tickable.length} selected={tickable.filter((t) => sel.has(keyOf(t))).length} label={tr('Select all')}
              onAll={(on) => setSel((s) => { const next = new Set(s); for (const t of tickable) { if (on) next.add(keyOf(t)); else next.delete(keyOf(t)); } return next; })}
              note={ticked.length > tickable.filter((t) => sel.has(keyOf(t))).length ? tr`${ticked.length} ticked in all groups` : null}>
              {ticked.length ? (
                <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={send}>{tr`Review ${ticked.length} and merge`}</button>
              ) : null}
            </SelectBar>
          ) : null}
        </>
      ) : <p className={SUBTLE}>{tr('No twins found.')}</p>}
    </div>
  );
}
