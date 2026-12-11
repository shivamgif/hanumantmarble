'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Truck } from 'lucide-react';
import { toast } from '@/app/stock/components/stock-toast';
import { unitTotals } from '@/lib/tally-drafts.mjs';
import { CLASSES, FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { qtyText } from './to-load';

// Settings → Tally (Phase 4A): switching To load on, and dispatches whose Tally invoice changed after loading.

const API = '/api/stock/to-load';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const UNITS = { boxes: 'box', pieces: 'pcs', bagsTab: 'bags', brokenShort: 'broken' };
const day = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const weekAgo = () => new Date(Date.now() + 5.5 * 3600e3 - 7 * 86400e3).toISOString().slice(0, 10);

async function call(url, options) {
  const res = await fetch(url, { cache: 'no-store', ...options, headers: { 'Content-Type': 'application/json' } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Request failed');
  return json;
}

/** The start day: Tally sales from then on, at godowns that load in the app, become To load items. */
export function ToLoadCard({ ask }) {
  const [state, setState] = useState(null);
  const [from, setFrom] = useState(weekAgo);
  const [busy, setBusy] = useState(false);

  const load = useCallback((day) => {
    call(`${API}?view=settings&from=${day}`).then(setState).catch((err) => toast.error(err.message));
  }, []);
  useEffect(() => { load(from); }, [load, from]);

  const set = (value, success) => {
    setBusy(true);
    call(API, { method: 'PATCH', body: JSON.stringify({ action: 'set_load_from', from: value }) })
      .then((json) => { toast.success(success(json)); load(from); })
      .catch((err) => toast.error(err.message))
      .finally(() => setBusy(false));
  };

  const godowns = state?.loading?.map((g) => g.name).join(', ');
  return (
    <div className={CLASSES.card}>
      <h2 className={`${CLASSES.title} flex items-center gap-2`}><Truck className="h-4 w-4 text-slate-400" />To load from Tally</h2>
      <p className={`mt-1 ${SUBTLE}`}>
        Each Tally sale with lines at a godown where trucks load in the app waits in To load. The loader enters what went on the truck; another person approves before stock moves.
      </p>
      {!state ? <p className={`mt-4 ${SUBTLE}`}>Loading…</p> : (
        <div className="mt-4 space-y-2 text-sm">
          <p>
            {state.loadFrom ? <>On, for Tally sales from <strong>{day(state.loadFrom)}</strong>.</> : 'Off.'}{' '}
            {godowns ? <>Trucks load in the app at {godowns}.</> : (
              <span className="text-amber-700 dark:text-amber-400">
                No godown loads in the app yet: tick &ldquo;Trucks load here in the app&rdquo; in <Link href="/stock/settings?tab=gst" className="underline">Branches</Link>.
              </span>
            )}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className={FORM_LABEL_CLASS} htmlFor="to-load-from">{state.loadFrom ? 'Change the start day' : 'Make To load items from'}</label>
              <input id="to-load-from" type="date" value={from} max={new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)}
                onChange={(e) => setFrom(e.target.value)} className={FORM_INPUT_CLASS} />
            </div>
            <button type="button" disabled={busy || !from || !godowns} className={PILL_PRIMARY_BUTTON_CLASS}
              onClick={() => ask(
                state.loadFrom ? 'Change the start day?' : 'Switch To load on?',
                `This makes ${state.preview ?? 0} To load items now: Tally sales at ${godowns} from ${day(from)} with no dispatch. Sales from before that day stay as they are.`,
                () => set(from, (json) => `To load is on. ${json.made ?? 0} items made.`),
                { confirmText: 'Switch on' }
              )}>
              {state.loadFrom ? 'Change' : 'Switch on'}
            </button>
            {state.loadFrom ? (
              <button type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                onClick={() => ask(
                  'Switch To load off?',
                  'Every open To load item goes (nothing was loaded from them). Dispatches already sent for approval stay.',
                  () => set(null, (json) => `To load is off. ${json.removed ?? 0} open items removed.`),
                  { confirmText: 'Switch off' }
                )}>
                Turn off
              </button>
            ) : null}
          </div>
          {state.preview != null && godowns ? <p className={SUBTLE}>From {day(from)}: {state.preview} Tally sales with no dispatch.</p> : null}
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
export function ChangedAfterLoading({ ask }) {
  const [rows, setRows] = useState(null);
  const load = useCallback(() => {
    call(`${API}?view=changed`).then((json) => setRows(json.rows)).catch((err) => toast.error(err.message));
  }, []);
  useEffect(load, [load]);

  if (!rows?.length) return null;
  return (
    <div className={CLASSES.card}>
      <h2 className={CLASSES.title}>Changed in Tally after loading <span className="font-normal text-slate-500">{rows.length}</span></h2>
      <p className={`mt-1 ${SUBTLE}`}>
        The Tally invoice changed after the truck was loaded. Nothing in the app moved: correct the dispatch (or record a return), or mark it fine as loaded.
      </p>
      <div className="mt-4 space-y-2">
        {rows.map((row) => {
          const ids = [...new Set([...row.tallyNow, ...row.loaded].map((r) => Number(r.itemId)))];
          return (
            <div key={row.id} className="rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm">
                  <span className="font-semibold">{row.invoice_number}</span> · {row.shipment_number} · {row.customer_name || '—'}
                  {row.location_name ? ` · ${row.location_name}` : ''}
                  {row.deleted ? <span className="ml-2 text-rose-700 dark:text-rose-400">Deleted or cancelled in Tally</span> : null}
                </p>
                <div className="flex gap-2">
                  <Link href={`/stock?view=dispatches&entityType=outbound_shipment&entityId=${row.id}`} className={PILL_BUTTON_CLASS}>
                    <ExternalLink className="h-3.5 w-3.5" /> Open dispatch
                  </Link>
                  <button type="button" className={PILL_BUTTON_CLASS}
                    onClick={() => ask(
                      `${row.invoice_number}: fine as loaded?`,
                      'The dispatch stays as it is and leaves this list. Say why (it is logged).',
                      (note) => call(API, { method: 'PATCH', body: JSON.stringify({ action: 'fine_as_loaded', id: row.id, note }) })
                        .then(() => { toast.success('Marked fine as loaded.'); load(); })
                        .catch((err) => toast.error(err.message)),
                      { reason: true, required: true, confirmText: 'Fine as loaded' }
                    )}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Fine as loaded
                  </button>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 gap-y-1 text-xs">
                <span className="font-semibold uppercase tracking-wider text-muted-foreground">Item</span>
                <span className="font-semibold uppercase tracking-wider text-muted-foreground">Tally now</span>
                <span className="font-semibold uppercase tracking-wider text-muted-foreground">Loaded</span>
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
