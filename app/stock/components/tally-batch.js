'use client';

import { Flower } from '@/components/ui/flower';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { CheckCircle2, XCircle } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { batchesOf } from '@/lib/batches.mjs';
import { PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS, FORM_ACTIONS_CLASS } from '../lib/stock-utils';
import { Checkmark } from '@/components/ui/motion';
import { tr } from '@/lib/translations';

/**
 * Shared pieces of the Tally page lists: the grid list (header + rows, as
 * the invoice list), the select-all bar, and the pop-up that sends a long list
 * in batches with a progress bar.
 */

/** Where a count sheet opens on the Stock page, and a toast's button to it. */
export const sheetHref = (id) => `/stock?view=items&mode=sheets&sheet=${id}`;
export const openSheet = (id) => ({ label: tr('Open the sheet'), onClick: () => window.location.assign(sheetHref(id)) });

const n = (x) => Number(x || 0).toLocaleString('en-IN');

// ---- Grid list ----
export const LIST_CLASS = 'overflow-hidden rounded-lg border border-border';
export const HEAD_CLASS = 'hidden gap-4 border-b border-border bg-muted px-4 py-2 text-xs font-medium text-slate-500 dark:text-slate-400 md:grid';
export const rowClass = (on) => `grid gap-x-4 gap-y-2 border-b border-border px-4 py-3 text-sm transition-colors last:border-b-0 md:items-center ${on ? 'bg-primary/5' : 'hover:bg-muted/50'}`;

/** A status chip: a dot and a word, in the badge style of the dispatch lists. */
const TONES = {
  green: 'text-emerald-700 dark:text-emerald-400',
  amber: 'text-amber-700 dark:text-amber-400',
  red: 'text-rose-700 dark:text-rose-400',
  blue: 'text-sky-700 dark:text-sky-400',
  grey: 'text-slate-600 dark:text-slate-300',
};
export function Chip({ tone = 'grey', dot = true, title, children }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-border px-2 py-0.5 text-[11px] font-medium ${dot ? 'before:h-1.5 before:w-1.5 before:rounded-full before:bg-current' : ''} ${TONES[tone]}`}>
      {children}
    </span>
  );
}

/** The row's own tick box. */
export function RowCheck({ checked, disabled, onChange, label }) {
  // A 44px target round a 16px box. Not a <label>: some rows are one already, and
  // two would tick it twice (preventDefault keeps the row's out of it).
  const around = (e) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    if (!disabled) onChange(!checked);
  };
  return (
    <span onClick={around} className="relative inline-flex h-4 w-4 before:absolute before:-inset-3.5 before:content-['']">
      <Checkbox aria-label={label} checked={Boolean(checked)} disabled={disabled} onChange={(e) => onChange(e.target.checked)}
        className="relative h-4 w-4 cursor-pointer" />
    </span>
  );
}

/**
 * The bar under a list, kept in view while scrolling: tick all (part-ticked
 * shows as a dash), how many are ticked, a note, and the actions.
 */
export function SelectBar({ total, selected, onAll, label = tr('Select all'), note, children }) {
  const all = total > 0 && selected >= total;
  return (
    <div className="glass sticky bottom-[calc(var(--stock-dock,0px)+1rem)] z-10 mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-4 py-2">
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200">
        <Checkbox
          ref={(el) => { if (el) el.indeterminate = selected > 0 && !all; }}
          checked={all} disabled={!total} onChange={(e) => onAll(e.target.checked)} className="h-4 w-4 cursor-pointer"
        />
        {selected ? tr`${n(selected)} of ${n(total)} selected` : `${label} (${n(total)})`}
      </label>
      {children}
      {note ? <span className="text-xs text-slate-500 dark:text-slate-400">{note}</span> : null}
    </div>
  );
}

// ---- Batches with a progress pop-up ----

/**
 * run({ title, steps, finish, after }): each step is { label, rows, size, keyOf?,
 * url, body(batch) }. Steps run one after another, a batch at a time; the first
 * refusal stops the run. Each batch is one request and one transaction, so a
 * refused batch saves nothing and the earlier ones stay done.
 */
export function useBatchRun() {
  const [job, setJob] = useState(null);
  const stop = useRef(false);

  const run = useCallback(async ({ title, steps, finish, after }) => {
    stop.current = false;
    const total = steps.reduce((t, s) => t + s.rows.length, 0);
    setJob({ title, total, sent: 0, step: steps[0]?.label, running: true });
    let sent = 0;
    let error = '';
    outer: for (const s of steps) {
      for (const batch of batchesOf(s.rows, s.size, s.keyOf)) {
        if (stop.current) break outer;
        setJob((j) => ({ ...j, step: s.label }));
        const res = await fetch(s.url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s.body(batch)) }).catch(() => null);
        const json = res ? await res.json().catch(() => ({})) : {};
        if (!res?.ok) { error = json.error || tr('The connection dropped, or the server did not answer in time.'); break outer; }
        sent += batch.length;
        setJob((j) => ({ ...j, sent }));
      }
    }
    setJob((j) => ({ ...j, sent, running: false, error, stopped: stop.current && !error, message: sent ? finish(sent) : '' }));
    after?.(sent); // the list behind the pop-up shows the result straight away
  }, []);

  const close = useCallback(() => setJob(null), []);

  return { job, run, close, stop: () => { stop.current = true; setJob((j) => (j ? { ...j, stopping: true } : j)); } };
}

export function BatchDialog({ job, onClose, onStop }) {
  // A clean finish closes itself after a second; errors and stops stay to be read.
  const done = job && !job.running && !job.error && !job.stopped;
  useEffect(() => {
    if (!done) return undefined;
    const t = setTimeout(onClose, 1000);
    return () => clearTimeout(t);
  }, [done, onClose]);
  if (!job) return null;
  const pct = job.total ? Math.round((job.sent / job.total) * 100) : 100;
  const left = job.total - job.sent;
  const guard = (e) => { if (job.running) e.preventDefault(); };
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !job.running) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[9998] bg-black/50 animate-fade-in" />
        <Dialog.Content onEscapeKeyDown={guard} onPointerDownOutside={guard} onInteractOutside={guard}
          className="fixed inset-x-0 top-[18vh] z-[9999] mx-auto w-[min(30rem,calc(100vw-2rem))] rounded-3xl border border-border bg-card p-6 text-card-foreground shadow-float animate-scale-in">
          <Dialog.Title className="flex items-center gap-2 text-base font-bold tracking-tight">
            {job.running ? <Flower className="text-[rgb(var(--primary))]" />
              : job.error ? <XCircle className="h-4 w-4 text-rose-700 dark:text-rose-400" />
              : done ? <Checkmark className="h-4 w-4 text-emerald-700 dark:text-emerald-400" /> : <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />}
            {job.title}
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted-foreground">
            {job.running ? tr`${job.step}… Keep this page open.` : job.error ? 'Stopped.' : job.stopped ? tr('Stopped after the last batch.') : 'Done.'}
          </Dialog.Description>

          <div role="progressbar" aria-label={job.title} aria-valuemin={0} aria-valuemax={job.total} aria-valuenow={job.sent}
            aria-valuetext={tr`${n(job.sent)} of ${n(job.total)}`} className="mt-4 h-2.5 overflow-hidden rounded-full bg-muted">
            {/* scaleX, not width: the bar moves on the compositor, not through layout. */}
            <div className={`h-full w-full origin-left transition-transform duration-250 ease-out motion-reduce:transition-none ${job.error ? 'bg-rose-500' : job.running ? 'bg-primary' : 'bg-emerald-500'}`}
              style={{ transform: `scaleX(${Math.max(pct, job.running ? 2 : 0) / 100})` }} />
          </div>
          <p className="mt-2 flex justify-between text-xs tabular-nums text-slate-500 dark:text-slate-400">
            <span>{tr`${n(job.sent)} of ${n(job.total)}`}</span><span>{pct}%</span>
          </p>

          {!job.running && job.message ? <p className="mt-4 text-sm font-medium text-emerald-700 dark:text-emerald-400">{job.message}</p> : null}
          {job.error ? (
            <p className="mt-2 text-sm text-rose-700 dark:text-rose-400">
              {tr`${job.error} ${job.sent ? tr`The first ${n(job.sent)} are done; ` : tr('Nothing was saved from that batch; ')}${n(left)} still in the list.`}
            </p>
          ) : null}
          {job.stopped ? <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{tr`${n(left)} not sent: still in the list.`}</p> : null}

          <div className={`${FORM_ACTIONS_CLASS} mt-6`}>
            {job.running ? (
              <button type="button" className={PILL_BUTTON_CLASS} disabled={job.stopping} onClick={onStop}>
                {job.stopping ? tr('Stopping after this batch…') : tr('Stop after this batch')}
              </button>
            ) : (
              <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={onClose}>{tr('Close')}</button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
