'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from '@/app/stock/components/stock-toast';
import { CLASSES, PILL_BUTTON_CLASS } from '../lib/stock-utils';
import { Chip, HEAD_CLASS, LIST_CLASS, rowClass } from './tally-batch';

/**
 * Settings → Tally → Godowns (Phase 4B): each app godown linked to a Tally
 * stock godown, how it takes Tally's sales, and its opening stock from the
 * last stock read (a count sheet a second person approves).
 */

const API = '/api/stock/tally-sync/stock';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const COLS = 'grid-cols-1 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_7rem_minmax(0,1.3fr)_auto]';
const n = (v) => Number(v || 0).toLocaleString('en-IN');
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

async function call(url, options) {
  const res = await fetch(url, { cache: 'no-store', ...options, headers: { 'Content-Type': 'application/json' } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Request failed');
  return json;
}

function mode(g) {
  if (g.loadsInApp) return <Chip tone="green">Trucks load in the app</Chip>;
  if (g.startDate) return <Chip tone="blue">Follows Tally from {day(g.startDate)}</Chip>;
  return <Chip>Stored only</Chip>;
}

export function TallyGodowns({ ask }) {
  const [data, setData] = useState(null);
  const load = useCallback(() => { call(`${API}?view=godowns`).then(setData).catch((err) => toast.error(err.message)); }, []);
  useEffect(load, [load]);
  if (!data) return null;

  const opening = (g) => ask(`Make the opening count sheet for ${g.name}?`,
    `A count sheet of ${n(g.tally.items)} products with Tally's figures at ${g.name} from the read of ${day(data.read.finishedAt)}, filled in as "Tally read". `
      + 'Check or correct any line, then submit it; when another person approves it, the app holds that stock there. '
      + `${g.tally.negatives ? `${n(g.tally.negatives)} below zero in Tally start at 0 (they are on Count later). ` : ''}`
      + `${g.tally.unlinked ? `${n(g.tally.unlinked)} Tally items with stock have no product yet and are left out: link them under Products first if they matter.` : ''}`,
    () => call(API, { method: 'PATCH', body: JSON.stringify({ action: 'opening', locationId: g.id }) })
      .then((json) => { toast.success(`Count sheet ${json.sheet.sheet_number} made: check it under Stock → Count sheets.`); load(); })
      .catch((err) => toast.error(err.message)), { confirmText: 'Make the sheet' });

  return (
    <div className={CLASSES.card}>
      <h2 className={CLASSES.title}>Godowns</h2>
      <p className={`mt-1 ${SUBTLE}`}>
        How each godown takes Tally&apos;s sales. A godown that is stored only gets its opening stock from Tally&apos;s stock read first, checked
        on a count sheet and approved by a second person.{' '}
        {data.read
          ? `Last finished stock read: ${day(data.read.finishedAt)}${data.read.changedDuring ? ' (Tally changed while it read: ask for another before making openings)' : ''}.`
          : 'No stock read has finished yet: ask for one under To review → Count later.'}
      </p>
      <div className={`mt-4 ${LIST_CLASS}`}>
        <div className={`${HEAD_CLASS} ${COLS}`}><span>Godown</span><span>Tally&apos;s sales</span><span>In the app</span><span>Last Tally read</span><span /></div>
        {data.godowns.map((g) => {
          const can = !g.loadsInApp && !g.startDate && !g.appItems && !g.openingSheet && data.read && !data.read.changedDuring && g.tally?.items;
          return (
            <div key={g.id} className={`${rowClass(false)} ${COLS} text-xs`}>
              <span className="min-w-0">
                <span className="font-medium text-sm">{g.name}</span>
                <span className={`block ${SUBTLE}`}>Tally: {g.tallyNames.map((t) => t.replace(/\s+/g, ' ')).join(', ')}</span>
              </span>
              <span>{mode(g)}</span>
              <span className="tabular-nums"><span className="md:hidden">In the app: </span>{g.appItems ? `${n(g.appItems)} products` : 'empty'}</span>
              <span className="min-w-0">
                {g.tally
                  ? <>{n(g.tally.items)} products with stock{g.tally.negatives ? ` · ${n(g.tally.negatives)} below zero` : ''}{g.tally.unlinked ? ` · ${n(g.tally.unlinked)} not linked` : ''}{g.tally.odd ? ` · ${n(g.tally.odd)} in a unit the product can't hold` : ''}</>
                  : '—'}
                {g.openingSheet ? <span className="block text-slate-600 dark:text-slate-300">Opening: count sheet {g.openingSheet.sheet_number} ({g.openingSheet.status})</span> : null}
              </span>
              <span>{can ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => opening(g)}>Opening from Tally…</button> : null}</span>
            </div>
          );
        })}
        {!data.godowns.length ? <p className={`px-4 py-6 ${SUBTLE}`}>No godown is linked to a Tally stock godown yet (Names tab).</p> : null}
      </div>
    </div>
  );
}
