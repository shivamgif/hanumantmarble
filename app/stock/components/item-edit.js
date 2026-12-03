'use client';

import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { SelectField } from '@/components/ui/select';
import { COUNT_REASONS, systemCount } from '@/lib/stock-count.mjs';
import { FORM_INPUT_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';

// The inventory list can be typed into, one job at a time: 'rates' (price list
// and reorder level) or 'count' (what is on the shelf). Typed values are kept
// by item id, so searching and paging between entries loses nothing.
function fields(mode, item, t) {
  if (mode === 'rates') {
    return [['listRate', t('listRate'), item.list_rate], ['minRate', t('minRate'), item.min_rate], ['reorderLevel', t('reorder'), item.reorder_level]];
  }
  // A count starts empty, with the app's own figure as the hint: blank is "not counted".
  return Object.entries(systemCount(item)).map(([field, value]) => [field, t(`count_${field}`), '', value]);
}

/** The boxes to type in, on one item's row. */
export function ItemInputs({ mode, item, edits, setEdits, t }) {
  return (
    <div className="flex flex-wrap gap-2 md:justify-end">
      {fields(mode, item, t).map(([field, label, value, placeholder]) => (
        <label key={field} className="w-[6.5rem]">
          <span className="block truncate text-[11px] text-muted-foreground">{label}</span>
          <input
            type="number"
            min="0"
            step={['sqft', 'listRate', 'minRate'].includes(field) ? '0.01' : '1'}
            inputMode="decimal"
            value={edits[item.id]?.[field] ?? value ?? ''}
            placeholder={placeholder == null ? '—' : String(placeholder)}
            onChange={(e) => { const typed = e.target.value; setEdits((all) => ({ ...all, [item.id]: { ...all[item.id], [field]: typed } })); }}
            className={`${FORM_INPUT_CLASS} tabular-nums`}
          />
        </label>
      ))}
    </div>
  );
}

/** Save or leave, with the reason a count needs. */
export function ItemEditBar({ mode, edits, onDone, onToast, t }) {
  const [reason, setReason] = useState('miscount');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const changed = Object.entries(edits);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(mode === 'rates' ? '/api/stock/items' : '/api/stock/stock-counts', {
        method: mode === 'rates' ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'rates'
          ? { items: changed.map(([id, values]) => ({ id: Number(id), ...values })) }
          : { reason, notes, items: changed.map(([id, counted]) => ({ itemId: Number(id), counted })) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save');
      onToast({ type: 'success', message: mode === 'rates' ? t('ratesSaved') : json.matched ? t('countMatches') : t('countSent') });
      onDone(true);
    } catch (error) {
      onToast({ type: 'error', message: error.message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted px-4 py-2">
      <p className="min-w-[12rem] flex-1 text-sm text-foreground">{t(mode === 'rates' ? 'ratesHint' : 'countHint')}</p>
      {mode === 'count' ? (
        <>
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
