'use client';

import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { SelectField } from '@/components/ui/select';
import { COUNT_REASONS, systemCount } from '@/lib/stock-count.mjs';
import { atGodown } from '@/lib/location-stock.mjs';
import { GodownSelect } from './stock-form-fields';
import { FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS, countFieldLabel } from '../lib/stock-utils';

// The inventory list can be typed into, one job at a time: 'rates' (price list
// and reorder level), 'count' (what is on the shelf) or 'move' (what goes to
// another godown). Typed values are kept
// by item id, so searching and paging between entries loses nothing.
function fields(mode, item, t, godownId) {
  if (mode === 'rates') {
    return [['listRate', t('listRate'), item.list_rate], ['minRate', t('minRate'), item.min_rate], ['reorderLevel', t('reorder'), item.reorder_level]];
  }
  // A count starts empty, with the app's own figure as the hint: blank is "not counted".
  // A count or a move is of one godown, so the hint is that godown's figure.
  return Object.entries(systemCount(atGodown(item, godownId))).map(([field, value]) => [field, countFieldLabel(item, field, t), '', value]);
}

/** The boxes to type in, on one item's row. */
export function ItemInputs({ mode, item, edits, setEdits, t, godownId = null }) {
  return (
    <div className="flex flex-wrap gap-2 md:justify-end">
      {fields(mode, item, t, godownId).map(([field, label, value, placeholder]) => (
        <label key={field} className="w-[6.5rem]">
          <span className="block truncate text-xs text-muted-foreground">{label}</span>
          <input
            type="number"
            min="0"
            step={['sqft', 'listRate', 'minRate'].includes(field) ? '0.01' : '1'}
            inputMode="decimal"
            value={edits[item.id]?.[field] ?? value ?? ''}
            placeholder={mode === 'move' ? '' : placeholder == null ? '—' : String(placeholder)}
            onChange={(e) => { const typed = e.target.value; setEdits((all) => ({ ...all, [item.id]: { ...all[item.id], [field]: typed } })); }}
            className={`${FORM_INPUT_CLASS} tabular-nums`}
          />
          {/* Stays when typing starts: how much there is to send. */}
          {mode === 'move' ? <span className="mt-0.5 block text-xs tabular-nums text-muted-foreground">{t('moveOf').replace('{n}', Number(placeholder || 0).toLocaleString('en-IN'))}</span> : null}
        </label>
      ))}
    </div>
  );
}

/** Save or leave, with the reason a count needs. `entry`: { reason, notes }, kept by the page with the godowns and quantities. */
export function ItemEditBar({ mode, edits, onDone, onToast, t, godowns = [], godownId = null, onGodown, toGodownId = null, onToGodown, entry, setEntry }) {
  const { reason = 'miscount', notes = '' } = entry;
  const setReason = (value) => setEntry((e) => ({ ...e, reason: value }));
  const setNotes = (value) => setEntry((e) => ({ ...e, notes: value }));
  const nameOf = (id) => godowns.find((g) => String(g.id) === String(id))?.name || '—';
  const [saving, setSaving] = useState(false);
  const changed = Object.entries(edits);

  async function save() {
    setSaving(true);
    try {
      const [url, body] = {
        rates: ['/api/stock/items', { items: changed.map(([id, values]) => ({ id: Number(id), ...values })) }],
        count: ['/api/stock/stock-counts', { reason, notes, locationId: godownId ? Number(godownId) : undefined, items: changed.map(([id, counted]) => ({ itemId: Number(id), counted })) }],
        move: ['/api/stock/stock-transfers', { fromLocationId: Number(godownId), toLocationId: Number(toGodownId), notes, items: changed.map(([id, moved]) => ({ itemId: Number(id), moved })) }],
      }[mode];
      const res = await fetch(url, { method: mode === 'rates' ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save');
      onToast({ type: 'success', message: mode === 'rates' ? t('ratesSaved') : mode === 'move' ? t('moveSent') : json.matched ? t('countMatches') : t('countSent') });
      onDone(true);
    } catch (error) {
      onToast({ type: 'error', message: error.message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted px-4 py-2">
      <p className="min-w-[12rem] flex-1 text-sm text-foreground">{t({ rates: 'ratesHint', count: 'countHint', move: 'moveHint' }[mode])}</p>
      {mode === 'move' ? (
        <>
          <GodownSelect godowns={godowns} value={godownId ?? ''} onChange={onGodown} label={t('moveFrom')} className="w-44" />
          <GodownSelect godowns={godowns.filter((g) => String(g.id) !== String(godownId))} value={toGodownId ?? ''} onChange={onToGodown} label={t('moveTo')} className="w-44" />
          {/* Always said in words: with two godowns there is no "to" to pick. */}
          <p className="grid self-start"><span className={FORM_LABEL_CLASS}>{t('moveRoute')}</span><b className="text-sm leading-9">{nameOf(godownId)} → {nameOf(toGodownId)}</b></p>
          <div className="w-40 self-end"><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('notes')} aria-label={t('notes')} className={FORM_INPUT_CLASS} /></div>
        </>
      ) : null}
      {mode === 'count' ? (
        <>
          <GodownSelect godowns={godowns} value={godownId ?? ''} onChange={onGodown} label={t('countGodown')} className="w-44" />
          <div className="w-40"><SelectField aria-label={t('countReason')} value={reason} onChange={(e) => setReason(e.target.value)} className={FORM_INPUT_CLASS}>
            {COUNT_REASONS.map((key) => <option key={key} value={key}>{t(`reason_${key}`)}</option>)}
          </SelectField></div>
          <div className="w-40"><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('notes')} aria-label={t('notes')} className={FORM_INPUT_CLASS} /></div>
        </>
      ) : null}
      <button type="button" onClick={() => onDone(false)} disabled={saving} className={PILL_BUTTON_CLASS}><X className="h-3.5 w-3.5" /> {t('cancel')}</button>
      <button type="button" onClick={save} disabled={saving || !changed.length} className={PILL_PRIMARY_BUTTON_CLASS}>
        <Check className="h-3.5 w-3.5" /> {t(mode === 'rates' ? 'save' : 'sendCount')}{changed.length ? ` (${changed.length})` : ''}
      </button>
    </div>
  );
}
