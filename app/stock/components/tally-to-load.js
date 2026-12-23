'use client';

import { Loading } from '@/components/ui/flower';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Truck } from 'lucide-react';
import { toast } from '@/app/stock/components/stock-toast';
import { unitTotals } from '@/lib/tally-drafts.mjs';
import { CLASSES, FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS, tabButtonClass } from '../lib/stock-utils';
import { Chip, HEAD_CLASS, LIST_CLASS, openSheet, RowCheck, SelectBar, rowClass } from './tally-batch';
import { qtyText } from './to-load';
import { formatDay as day, formatDayTime } from '@/lib/dates.mjs';
import { tr } from '@/lib/translations';
import { DateInput } from '@/components/ui/date-input';

// The Tally page (Phase 4A): switching To load on, and dispatches whose Tally invoice changed after loading.

const API = '/api/stock/to-load';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const UNITS = { boxes: 'box', pieces: 'pcs', bagsTab: 'bags', brokenShort: 'broken' };
const weekAgo = () => new Date(Date.now() + 5.5 * 3600e3 - 7 * 86400e3).toISOString().slice(0, 10);

async function call(url, options) {
  const res = await fetch(url, { cache: 'no-store', ...options, headers: { 'Content-Type': 'application/json' } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || tr('Request failed'));
  return json;
}

/** The start day: Tally sales from then on, at godowns that load in the app, become To load items. */
export function ToLoadCard({ ask, onChange }) {
  const [state, setState] = useState(null);
  const [typed, setTyped] = useState(''); // a new start day; until then the live one shows
  const [busy, setBusy] = useState(false);

  const asked = typed || weekAgo();
  const load = useCallback((day) => {
    call(`${API}?view=settings&from=${day}`).then((json) => setState({ ...json, asked: day })).catch((err) => toast.error(err.message));
  }, []);
  useEffect(() => { load(asked); }, [load, asked]);
  const from = typed || state?.loadFrom || asked;
  // Nothing to change while the field still shows the live day, or before its count is in.
  const changed = Boolean(state) && from !== state.loadFrom && state.asked === from;

  const set = (value, success) => {
    setBusy(true);
    call(API, { method: 'PATCH', body: JSON.stringify({ action: 'set_load_from', from: value }) })
      .then((json) => { toast.success(success(json)); setTyped(''); load(asked); onChange?.(); })
      .catch((err) => toast.error(err.message))
      .finally(() => setBusy(false));
  };

  const godowns = state?.loading?.map((g) => g.name).join(', ');
  return (
    <div className={CLASSES.card}>
      <h2 className={`${CLASSES.title} flex items-center gap-2`}><Truck className="h-4 w-4 text-slate-400" />{tr('To load from Tally')}</h2>
      <p className={`mt-1 ${SUBTLE}`}>
        {tr('Each Tally sale with lines at a godown where trucks load in the app waits in To load. The loader enters what went on the truck; another person approves before stock moves.')}
      </p>
      {!state ? <Loading className="mt-4 h-24" /> : (
        <div className="mt-4 space-y-2 text-sm">
          <p>
            {state.loadFrom ? <>{tr('On, for Tally sales from ')}<strong>{day(state.loadFrom)}</strong>.</> : tr('Off.')}{' '}
            {godowns ? <>{tr`Trucks load in the app at ${godowns}.`}</> : (
              <span className="text-amber-700 dark:text-amber-400">
                {tr('No godown loads in the app yet: tick “Trucks load here in the app” in ')}<Link href="/stock/settings?tab=gst" className="underline">{tr('Branches')}</Link>.
              </span>
            )}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className={FORM_LABEL_CLASS} htmlFor="to-load-from">{state.loadFrom ? tr('Change the start day') : tr('Make To load items from')}</label>
              <DateInput id="to-load-from" value={from} max={new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)}
                onChange={(e) => setTyped(e.target.value)} />
            </div>
            <button type="button" disabled={busy || !changed || !godowns} className={changed ? PILL_PRIMARY_BUTTON_CLASS : PILL_BUTTON_CLASS}
              onClick={() => ask(
                state.loadFrom ? tr('Change the start day?') : tr('Switch To load on?'),
                tr`This makes ${state.preview ?? 0} To load items now: Tally sales at ${godowns} from ${day(from)} with no dispatch. Sales from before that day stay as they are.`,
                () => set(from, (json) => tr`To load is on. ${json.made ?? 0} items made.`),
                { confirmText: tr('Switch on') }
              )}>
              {state.loadFrom ? tr('Change') : tr('Switch on')}
            </button>
            {state.loadFrom ? (
              <button type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                onClick={() => ask(
                  tr('Switch To load off?'),
                  tr('Every open To load item goes (nothing was loaded from them). Dispatches already sent for approval stay.'),
                  () => set(null, (json) => tr`To load is off. ${json.removed ?? 0} open items removed.`),
                  { confirmText: tr('Switch off') }
                )}>
                {tr('Switch off')}
              </button>
            ) : null}
          </div>
          {changed && state.preview != null && godowns ? <p className={SUBTLE}>{tr`From ${day(from)}: ${state.preview} Tally sales with no dispatch.`}</p> : null}
        </div>
      )}
    </div>
  );
}

// "42 box @ ₹1,355.93" for one item's rows.
function itemText(rows) {
  if (!rows.length) return '—';
  const rates = [...new Set(rows.map((r) => Number(r.ratePerUnit)))].map((n) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
  return `${qtyText(unitTotals(rows), UNITS) || '0'} @ ${rates.join(', ')}`;
}

/** Live dispatches whose Tally invoice changed (or went) after they were sent: a person says what to do. */
export function ChangedAfterLoading({ ask, onCount }) {
  const [rows, setRows] = useState(null);
  const load = useCallback(() => {
    call(`${API}?view=changed`).then((json) => { setRows(json.rows); onCount?.(json.rows.length); }).catch((err) => toast.error(err.message));
  }, [onCount]);
  useEffect(load, [load]);

  if (!rows?.length) return null;
  return (
    <div className={CLASSES.card}>
      <h2 className={CLASSES.title}>{tr('Changed in Tally after loading or entry ')}<span className="font-normal text-slate-500">{rows.length}</span></h2>
      <p className={`mt-1 ${SUBTLE}`}>
        {tr("The Tally invoice or purchase changed after its goods moved in the app. Nothing moved again: apply Tally's change, correct the dispatch (or record a return), or mark it fine as it is.")}
      </p>
      <div className="mt-4 space-y-2">
        {rows.map((row) => {
          const ids = [...new Set([...row.tallyNow, ...row.loaded].map((r) => Number(r.itemId)))];
          return (
            <div key={`${row.arrival ? 'a' : 'o'}${row.id}`} className="rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm">
                  {row.arrival ? <span className="mr-2 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-800 dark:bg-sky-500/15 dark:text-sky-300">{tr('Purchase')}</span> : null}
                  <span className="font-semibold">{row.invoice_number}</span> · {row.shipment_number} · {row.customer_name || '—'}
                  {row.location_name ? ` · ${row.location_name}` : ''}
                  {row.deleted ? <span className="ml-2 text-rose-700 dark:text-rose-400">{tr('Deleted or cancelled in Tally')}</span> : null}
                </p>
                <div className="flex flex-wrap gap-2">
                  {row.issued ? (
                    <button type="button" className={PILL_PRIMARY_BUTTON_CLASS}
                      onClick={() => ask(
                        tr`${row.invoice_number}: apply Tally's change?`,
                        row.arrival
                          ? tr`This purchase entered ${row.location_name || tr('the godown')} on sync. Its stock there moves by the difference only, so it matches "Tally now" below${row.deleted ? tr(': everything goes back out and the record is cancelled') : ''}. Refused if the goods were sold since. Logged.`
                          : tr`This sale left ${row.location_name || tr('the godown')} on sync. Its stock there moves by the difference only, so it matches "Tally now" below${row.deleted ? tr(': everything comes back and the record is cancelled') : ''}. Logged.`,
                        () => call(API, { method: 'PATCH', body: JSON.stringify({ action: 'apply_tally', id: row.id, arrival: row.arrival }) })
                          .then(() => { toast.success(tr("Tally's change applied.")); load(); })
                          .catch((err) => toast.error(err.message)),
                        { confirmText: tr('Apply') }
                      )}>
                      {tr("Apply Tally's change")}
                    </button>
                  ) : null}
                  <Link href={row.arrival ? `/stock?view=purchases&entityType=inbound_shipment&entityId=${row.id}` : `/stock?view=dispatches&entityType=outbound_shipment&entityId=${row.id}`} className={PILL_BUTTON_CLASS}>
                    <ExternalLink className="h-3.5 w-3.5" /> {row.arrival ? tr('Open arrival') : tr('Open dispatch')}
                  </Link>
                  <button type="button" className={PILL_BUTTON_CLASS}
                    onClick={() => ask(
                      tr`${row.invoice_number}: fine as ${row.arrival ? tr('entered') : tr('loaded')}?`,
                      tr`The ${row.arrival ? tr('arrival') : tr('dispatch')} stays as it is and leaves this list. Say why (it is logged).`,
                      (note) => call(API, { method: 'PATCH', body: JSON.stringify({ action: 'fine_as_loaded', id: row.id, arrival: row.arrival, note }) })
                        .then(() => { toast.success(row.arrival ? tr('Marked fine as entered.') : tr('Marked fine as loaded.')); load(); })
                        .catch((err) => toast.error(err.message)),
                      { reason: true, required: true, confirmText: row.arrival ? tr('Fine as entered') : tr('Fine as loaded') }
                    )}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> {row.arrival ? tr('Fine as entered') : tr('Fine as loaded')}
                  </button>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-[minmax(6rem,1fr)_auto_auto] gap-x-4 gap-y-1 text-xs">
                <span className="font-medium text-muted-foreground">{tr('Item')}</span>
                <span className="font-medium text-muted-foreground">{tr('Tally now')}</span>
                <span className="font-medium text-muted-foreground">{row.arrival ? tr('Entered') : tr('Loaded')}</span>
                {ids.map((id) => {
                  const now = itemText(row.tallyNow.filter((r) => Number(r.itemId) === id));
                  const was = itemText(row.loaded.filter((r) => Number(r.itemId) === id));
                  return [
                    <span key={`n${id}`} className="truncate">{row.names[id] || `#${id}`}</span>,
                    <span key={`t${id}`} className={`tabular-nums ${now !== was ? 'font-medium text-rose-700 dark:text-rose-400' : ''}`}>{now}</span>,
                    <span key={`l${id}`} className="tabular-nums">{was}</span>,
                  ];
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const STOCK_API = '/api/stock/tally-sync/stock';
const HINTS = {
  renamed: ['Renamed?', 'Another Tally name linked to the same product has stock here: the company may have renamed it.'],
  display: ['Display?', 'DISPLAY holds this item: it may have been sold from the showroom.'],
  other_godown: ['Other godown?', 'Another godown has this item: it may have been invoiced from here by mistake.'],
};
const READ_WORDS = { requested: 'Waiting for the Tally PC to start', reading: 'Reading now', done: 'Done', stopped: 'Stopped' };
const when = (iso) => formatDayTime(iso, { year: false });

/**
 * Tally → To review: Tally's negative balances per godown, from the
 * stock read the Tally PC does at start-up when asked. Never copied into the
 * app: each row is counted (a blind count sheet) or taken off with a reason.
 */
export function CountLaterCard({ ask, onCount }) {
  const [data, setData] = useState(null);
  const [godown, setGodown] = useState('');
  const [ticked, setTicked] = useState(new Set());
  const load = useCallback(() => {
    call(STOCK_API).then((json) => { setData(json); setTicked(new Set()); onCount?.(json.rows.length); }).catch((err) => toast.error(err.message));
  }, [onCount]);
  useEffect(load, [load]);
  if (!data) return null;

  const patch = (body, done) => call(STOCK_API, { method: 'PATCH', body: JSON.stringify(body) })
    .then(() => { toast.success(done); load(); }).catch((err) => toast.error(err.message));
  const last = data.reads[0];
  const open = last && ['requested', 'reading'].includes(last.status);
  const godowns = [...new Set(data.rows.map((r) => r.location_name || r.godown))];
  const here = godown && godowns.includes(godown) ? godown : godowns[0];
  const rows = data.rows.filter((r) => (r.location_name || r.godown) === here);
  const picked = rows.filter((r) => ticked.has(r.id));
  const countable = picked.filter((r) => r.countable && r.item_id && !r.sheet_number);
  const toggle = (id, on) => setTicked((t) => { const next = new Set(t); if (on) next.add(id); else next.delete(id); return next; });

  return (
    <div className={CLASSES.card}>
      <h2 className={CLASSES.title}>{tr('Count later ')}<span className="font-normal text-slate-500">{data.rows.length}</span></h2>
      <p className={`mt-1 ${SUBTLE}`}>
        {tr('Items below zero in Tally: renamed by the company, sold from display, or invoiced from another godown. The app never copies them; count them, or take them off with a reason.')}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-600 dark:text-slate-300">
          {last
            ? <>{tr`Last stock read: ${tr(READ_WORDS[last.status])}${last.finished_at ? ` · ${when(last.finished_at)}` : tr` · asked ${when(last.requested_at)}`}${last.status === 'done' || last.status === 'stopped' ? tr` · ${Number(last.items_read).toLocaleString('en-IN')} items` : ''}${last.skipped ? tr` · ${last.skipped} skipped (a " in the name)` : ''}${last.status === 'done' && last.changed_during ? tr(' · Tally changed while it read') : ''}${last.note ? ` · ${last.note}` : ''}`}</>
            : tr('No stock read yet.')}
        </span>
        {last?.status === 'requested' ? (
          <button type="button" className={PILL_BUTTON_CLASS} onClick={() => patch({ action: 'cancel_read' }, tr('Stock read cancelled.'))}>{tr('Cancel')}</button>
        ) : !open ? (
          <button type="button" className={PILL_BUTTON_CLASS}
            onClick={() => ask(tr('Read Tally stock at the next start-up?'),
              tr("When the Tally PC next starts, it reads each item's closing per godown (about 15 minutes, before staff begin) and lists what is below zero here. Tally is only read."),
              () => patch({ action: 'request_read' }, tr('The Tally PC reads stock at its next start-up.')), { confirmText: tr('Read at next start-up') })}>
            {tr('Read at the next start-up')}
          </button>
        ) : null}
      </div>
      {rows.length ? (
        <>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={tr('Godown')}>
            {godowns.map((g) => (
              <button key={g} type="button" aria-pressed={g === here} className={tabButtonClass(g === here)}
                onClick={() => { setGodown(g); setTicked(new Set()); }}>
                {g} <span className="text-slate-500">{data.rows.filter((r) => (r.location_name || r.godown) === g).length}</span>
              </button>
            ))}
          </div>
          <div className={`mt-3 max-h-[32rem] overflow-y-auto ${LIST_CLASS}`}>
            <div className={`${HEAD_CLASS} ${LATER_COLS}`}><span /><span>{tr('Tally item')}</span><span>{tr('In Tally')}</span><span>{tr('Why it may be')}</span></div>
            {rows.map((r) => (
              <label key={r.id} className={`${rowClass(ticked.has(r.id))} cursor-pointer ${LATER_COLS} text-xs`}>
                <RowCheck label={tr`Pick ${r.tally_item}`} checked={ticked.has(r.id)} onChange={(on) => toggle(r.id, on)} />
                <span className="min-w-0">
                  <span className="font-medium">{r.item_name || r.tally_item.replace(/\s+/g, ' ')}</span>
                  {r.item_name ? null : <span className="ml-1 text-slate-500">{tr('(not linked to a product)')}</span>}
                  {r.sheet_number ? <span className="ml-2 text-slate-500">{tr`on count sheet ${r.sheet_number}`}</span> : null}
                </span>
                <span className="col-start-2 tabular-nums text-rose-700 dark:text-rose-400 md:col-start-auto">{r.qty} {r.unit}</span>
                <span className="col-start-2 md:col-start-auto">{HINTS[r.hint] ? <Chip tone="amber" title={tr(HINTS[r.hint][1])}>{tr(HINTS[r.hint][0])}</Chip> : null}</span>
              </label>
            ))}
          </div>
          <SelectBar total={rows.length} selected={picked.length} onAll={(on) => setTicked(on ? new Set(rows.map((r) => r.id)) : new Set())}
            note={picked.length > countable.length ? tr`${picked.length - countable.length} can't go on a sheet (not linked, not a godown, or already on one)` : undefined}>
            {countable.length ? (
              <button type="button" className={PILL_PRIMARY_BUTTON_CLASS}
                onClick={() => ask(tr`Make a count sheet of ${countable.length} item${countable.length === 1 ? '' : 's'} at ${here}?`,
                  tr('A blind count sheet (no figures shown) with only these items. When another person approves it, the app takes the counted figures and they leave this list.'),
                  () => call('/api/stock/count-sheets', { method: 'POST', body: JSON.stringify({ locationId: countable[0].location_id, countLaterIds: countable.map((r) => r.id) }) })
                    .then((json) => { toast.success(tr`Count sheet ${json.sheet.sheet_number} made.`, { action: openSheet(json.sheet.id) }); load(); })
                    .catch((err) => toast.error(err.message)), { confirmText: tr('Make the sheet') })}>
                {tr('Count these')}
              </button>
            ) : null}
            {picked.length ? (
              <button type="button" className={PILL_BUTTON_CLASS}
                onClick={() => ask(tr`Take ${picked.length} off the list without a count?`, tr('Say why they need no count (it is logged).'),
                  (note) => patch({ action: 'dismiss', ids: picked.map((r) => r.id), note }, tr('Taken off the list.')),
                  { reason: true, required: true, confirmText: tr('Take off') })}>
                {tr('No count needed')}
              </button>
            ) : null}
          </SelectBar>
        </>
      ) : null}
    </div>
  );
}
const LATER_COLS = 'grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,1fr)_7rem_9rem]';
