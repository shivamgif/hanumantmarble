'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from '@/app/stock/components/stock-toast';
import { CLASSES, FORM_INPUT_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { Chip, HEAD_CLASS, LIST_CLASS, openSheet, rowClass, sheetHref } from './tally-batch';
import { formatDay as day } from '@/lib/dates.mjs';
import { tr } from '@/lib/translations';
import { DateInput } from '@/components/ui/date-input';

/**
 * Tally → Godowns (Phase 4B): each app godown linked to a Tally
 * stock godown, how it takes Tally's sales, and its opening stock from the
 * last stock read (a count sheet a second person approves).
 */

const API = '/api/stock/tally-sync/stock';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const COLS = 'grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_6rem_minmax(0,1.1fr)_minmax(0,1.3fr)]';
const n = (v) => Number(v || 0).toLocaleString('en-IN');
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

async function call(url, options) {
  const res = await fetch(url, { cache: 'no-store', ...options, headers: { 'Content-Type': 'application/json' } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || tr('Request failed'));
  return json;
}

function mode(g) {
  if (g.loadsInApp) return <Chip tone="green">{tr('Trucks load in the app')}</Chip>;
  if (g.startDate) return <Chip tone="blue">{tr`Follows Tally from ${g.openingAt ? tr('the read of ') : ''}${day(g.startDate)}`}</Chip>;
  return <Chip>{tr('Stored only')}</Chip>;
}

export function TallyGodowns({ ask, run }) {
  const [data, setData] = useState(null);
  const [from, setFrom] = useState({}); // location id → the day typed
  const load = useCallback(() => { call(`${API}?view=godowns`).then(setData).catch((err) => toast.error(err.message)); }, []);
  useEffect(load, [load]);
  if (!data) return null;

  const opening = (g) => ask(tr`Make the opening count sheet for ${g.name}?`,
    tr`A count sheet of ${n(g.tally.items)} products with Tally's figures at ${g.name} from the read of ${day(data.read.finishedAt)}, filled in as "Tally read". `
      + 'Check or correct any line, then submit it; when another person approves it, the app holds that stock there. '
      + `${g.tally.negatives ? tr`${n(g.tally.negatives)} below zero in Tally start at 0 (they are on Count later). ` : ''}`
      + `${g.tally.unlinked ? tr`${n(g.tally.unlinked)} Tally items with stock have no product yet and are left out: link them under Products first if they matter.` : ''}`,
    () => call(API, { method: 'PATCH', body: JSON.stringify({ action: 'opening', locationId: g.id }) })
      .then((json) => { toast.success(tr`Count sheet ${json.sheet.sheet_number} made: check it, then submit.`, { action: openSheet(json.sheet.id) }); load(); })
      .catch((err) => toast.error(err.message)), { confirmText: tr('Make the sheet') });

  // Follow Tally from a day: preview, confirm, then the sales and purchases since are taken in batches.
  const followFrom = async (g) => {
    const day0 = g.openingAt ? null : from[g.id] || '';
    if (day0 === '') { toast.error(tr('Pick the day to follow Tally from.')); return; }
    let preview;
    try { preview = await call(API, { method: 'PATCH', body: JSON.stringify({ action: 'follow', locationId: g.id, from: day0, preview: true }) }); }
    catch (err) { toast.error(err.message); return; }
    const since = preview.fromRead ? tr`the Tally read of ${day(preview.from)}` : day(preview.from);
    ask(tr`${g.name} follows Tally from ${since}?`,
      tr`From then on, each Tally sale at ${g.name} leaves its stock as soon as it syncs, with no loading step, and each Tally purchase there enters it. `
        + tr`${preview.fromRead ? tr('Entered in Tally since that read (late bills too)') : tr`Since ${day(preview.from)}`}: ${n(preview.sales)} sale${preview.sales === 1 ? '' : 's'} go out and ${n(preview.purchases)} purchase${preview.purchases === 1 ? '' : 's'} come in now. `
        + tr("A sale bigger than the app's stock there moves nothing and waits under Review → Not enough stock. ")
        + tr`${preview.stocked ? '' : tr`${g.name} holds no stock in the app yet, so every sale would wait: make its opening first. `}Logged.`,
      () => call(API, { method: 'PATCH', body: JSON.stringify({ action: 'follow', locationId: g.id, from: day0 }) })
        .then((json) => {
          if (!json.ids.length) { toast.success(tr`${g.name} follows Tally.`); load(); return; }
          run({
            title: tr`Bringing ${g.name} up to Tally`,
            finish: (count) => tr`${n(count)} sales and purchases checked. Any short of stock are under Review.`,
            after: load,
            steps: [{ label: tr('Sales and purchases'), rows: json.ids, size: 20, url: API, body: (ids) => ({ action: 'retry', voucherIds: ids }) }],
          });
        })
        .catch((err) => toast.error(err.message)), { confirmText: tr('Follow Tally') });
  };
  const unfollow = (g) => ask(tr`Stop ${g.name} following Tally?`,
    tr`Its stock stays as it is. New Tally sales and purchases at ${g.name} are stored only and move nothing until it follows Tally again. Logged.`,
    () => call(API, { method: 'PATCH', body: JSON.stringify({ action: 'unfollow', locationId: g.id }) })
      .then(() => { toast.success(tr`${g.name} no longer follows Tally.`); load(); })
      .catch((err) => toast.error(err.message)), { confirmText: tr('Stop following') });

  return (
    <div className={CLASSES.card}>
      <h2 className={CLASSES.title}>{tr('Godowns')}</h2>
      <p className={`mt-1 ${SUBTLE}`}>
        {tr`How each godown takes Tally's sales and purchases. A godown that is stored only gets its opening stock from Tally's stock read first, checked on a count sheet and approved by a second person.${' '}${data.read
          ? tr`Last finished stock read: ${day(data.read.finishedAt)}${data.read.changedDuring ? tr(' (Tally changed while it read: ask for another before making openings)') : ''}.`
          : tr('No stock read has finished yet: ask for one under Review → Count later.')}`}
      </p>
      <div className={`mt-4 ${LIST_CLASS}`}>
        <div className={`${HEAD_CLASS} ${COLS}`}><span>{tr('Godown')}</span><span>{tr("Tally's sales")}</span><span>{tr('In the app')}</span><span>{tr('Last Tally read')}</span><span /></div>
        {data.godowns.map((g) => {
          const can = !g.loadsInApp && !g.startDate && !g.appItems && !g.openingSheet && data.read && !data.read.changedDuring && g.tally?.items;
          return (
            <div key={g.id} className={`${rowClass(false)} ${COLS} text-xs`}>
              <span className="min-w-0">
                <span className="font-medium text-sm">{g.name}</span>
                <span className={`block ${SUBTLE}`}>{tr('Tally: ')}{g.tallyNames.map((t) => t.replace(/\s+/g, ' ')).join(', ')}</span>
              </span>
              <span className="min-w-0 [&>span]:whitespace-normal">{mode(g)}</span>
              <span className="tabular-nums"><span className="md:hidden">{tr('In the app: ')}</span>{g.appItems ? tr`${n(g.appItems)} product${g.appItems === 1 ? '' : 's'}` : tr('empty')}</span>
              <span className="min-w-0">
                {g.tally
                  ? <>{tr`${n(g.tally.items)} products with stock${g.tally.negatives ? tr` · ${n(g.tally.negatives)} below zero` : ''}${g.tally.unlinked ? tr` · ${n(g.tally.unlinked)} not linked` : ''}${g.tally.odd ? tr` · ${n(g.tally.odd)} in a unit the product can't hold` : ''}`}</>
                  : '—'}
                {g.openingSheet ? <span className="block text-slate-600 dark:text-slate-300">{tr('Opening: ')}<a href={sheetHref(g.openingSheet.id)} className="font-medium text-brand-primary hover:underline">{tr`count sheet ${g.openingSheet.sheet_number}`}</a> ({g.openingSheet.status})</span> : null}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {can ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => opening(g)}>{tr('Opening from Tally…')}</button> : null}
                {!g.loadsInApp && !g.startDate && !can && !g.openingSheet && g.openingAt ? (
                  <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={() => followFrom(g)}>{tr('Follow Tally from the read…')}</button>
                ) : null}
                {!g.loadsInApp && !g.startDate && !can && !g.openingSheet && !g.openingAt ? (
                  <>
                    <DateInput aria-label={tr`Follow Tally from, ${g.name}`} max={today()}
                      value={from[g.id] || ''} onChange={(e) => setFrom((f) => ({ ...f, [g.id]: e.target.value }))} className="w-36" />
                    <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} disabled={!from[g.id]} onClick={() => followFrom(g)}>{tr('Follow Tally from…')}</button>
                  </>
                ) : null}
                {g.startDate ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => unfollow(g)}>{tr('Stop following')}</button> : null}
              </span>
            </div>
          );
        })}
        {!data.godowns.length ? <p className={`px-4 py-6 ${SUBTLE}`}>{tr('No godown is linked to a Tally stock godown yet (Names tab).')}</p> : null}
      </div>
    </div>
  );
}

/**
 * Tally → To review: sales at godowns that follow Tally that
 * didn't leave stock yet: short of app stock (nothing moved), or waiting for a
 * product link. Each push tries 20 again; Try again does it now.
 */
export function HeldSales({ run, onCount }) {
  const [rows, setRows] = useState(null);
  const load = useCallback(() => {
    call(`${API}?view=held`).then((json) => { setRows(json.rows); onCount?.(json.rows.filter((r) => r.action !== 'enter').length); }).catch((err) => toast.error(err.message));
  }, [onCount]);
  useEffect(load, [load]);
  if (!rows?.some((r) => r.action !== 'enter')) return null;
  const short = rows.filter((r) => r.action === 'issue');
  const waiting = rows.filter((r) => r.action === 'wait').length;
  const retry = (ids) => run({
    title: tr('Trying again'),
    finish: (count) => tr`${n(count)} sales tried.`,
    after: load,
    steps: [{ label: tr('Sales'), rows: ids, size: 20, url: API, body: (b) => ({ action: 'retry', voucherIds: b }) }],
  });
  return (
    <div className={CLASSES.card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={CLASSES.title}>{tr('Not enough stock in the app ')}<span className="font-normal text-slate-500">{short.length}</span></h2>
        {short.length ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => retry([...new Set(short.map((r) => r.voucherId))])}>{tr('Try all again')}</button> : null}
      </div>
      <p className={`mt-1 ${SUBTLE}`}>
        {tr`Tally sales at godowns that follow Tally, bigger than the app's stock there: nothing moved. Count the item there, or move it in from another godown (Stock → the item → Count or Move), then try again. Each sync also tries again.${waiting ? tr` ${n(waiting)} more Tally sales or purchases wait for a product link (Products tab).` : ''}`}
      </p>
      {short.length ? (
        <div className={`mt-3 max-h-[32rem] overflow-y-auto ${LIST_CLASS}`}>
          <div className={`${HEAD_CLASS} md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]`}><span>{tr('Tally invoice')}</span><span>{tr('Needs · in the app')}</span><span /></div>
          {short.map((r) => (
            <div key={`${r.voucherId}-${r.locationId}`} className={`${rowClass(false)} grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] text-xs`}>
              <span><span className="font-medium text-sm">{r.number}</span> · {day(r.date)}<span className={`block ${SUBTLE}`}>{r.location}</span></span>
              <span className="space-y-0.5">
                {r.lines.map((l, i) => (
                  <span key={i} className={`block ${l.short ? 'text-rose-700 dark:text-rose-400' : ''}`}>{tr`${l.name}: ${l.need} · ${l.have} there`}</span>
                ))}
              </span>
              <span><button type="button" className={PILL_BUTTON_CLASS} onClick={() => retry([r.voucherId])}>{tr('Try again')}</button></span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
