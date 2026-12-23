'use client';

import { Loading } from '@/components/ui/flower';
import { useCallback, useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { CLASSES, FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { toast } from './stock-toast';
import { SelectField } from '@/components/ui/select';
import { GST_UQC_CODES } from '@/lib/gst-invoice.mjs';
import { tr } from '@/lib/translations';

/**
 * Item types and the unit each is sold in. Counted goods can be given their
 * own unit (roll, drum, pcs) and GST unit code; invoices, e-invoices and e-way
 * bills print it. Blank keeps "bag" / BAG. Issued invoices keep the unit they
 * were issued with.
 */
const FIXED_UNIT = { tile: 'Boxes / pieces (BOX, PCS)', stone: 'Square feet (SQF)' };

const saved = (type) => ({ unitLabel: type.unitLabel || '', uqc: type.uqc || '' });

function CountedTypeRow({ type, value, canManage, onChange }) {
  return (
    <div className="flex flex-wrap items-end gap-2 p-4">
      <div className="min-w-[10rem] flex-1">
        <p className="text-sm font-medium text-foreground">{type.name}</p>
        <p className="text-xs text-muted-foreground">{tr`${type.itemCount} item${type.itemCount === 1 ? '' : 's'}`}</p>
      </div>
      <div className="w-32">
        <label className={FORM_LABEL_CLASS} htmlFor={`type-${type.id}-unit`}>{tr('Unit name')}</label>
        <input
          id={`type-${type.id}-unit`}
          maxLength={12}
          value={value.unitLabel}
          onChange={(e) => onChange({ ...value, unitLabel: e.target.value })}
          className={FORM_INPUT_CLASS}
          placeholder="bag"
          disabled={!canManage}
        />
      </div>
      <div className="w-56">
        <label className={FORM_LABEL_CLASS} htmlFor={`type-${type.id}-uqc`}>{tr('GST unit code')}</label>
        <SelectField
          id={`type-${type.id}-uqc`}
          value={value.uqc}
          onChange={(e) => onChange({ ...value, uqc: e.target.value })}
          className={FORM_INPUT_CLASS}
          disabled={!canManage}
        >
          <option value="">{tr('BAG · Bags (default)')}</option>
          {Object.entries(GST_UQC_CODES).map(([code, label]) => (
            <option key={code} value={code}>{code} · {label}</option>
          ))}
        </SelectField>
      </div>
    </div>
  );
}

export function ItemTypesPanel() {
  const [types, setTypes] = useState(null);
  const [canManage, setCanManage] = useState(false);
  const [error, setError] = useState('');
  const [edits, setEdits] = useState({}); // type id → { unitLabel, uqc }, until saved
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    fetch('/api/stock/item-types', { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || tr('Failed to load item types'));
        setTypes(json.types || []);
        setCanManage(Boolean(json.canManage));
      })
      .catch((err) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  const counted = (types || []).filter((t) => t.category === 'bag');
  const fixed = (types || []).filter((t) => t.category !== 'bag');
  const changed = counted.filter((t) => edits[t.id] && JSON.stringify(edits[t.id]) !== JSON.stringify(saved(t)));

  // One request a type, one after another: what was saved stays saved if a later one is refused.
  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      for (const { id } of changed) {
        const res = await fetch('/api/stock/item-types', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, ...edits[id] }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || tr('Could not save'));
        setTypes((all) => all.map((t) => (t.id === id ? json.type : t)));
        setEdits(({ [id]: _, ...rest }) => rest);
      }
      toast.success(tr('Units saved.'));
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={CLASSES.card}>
      <h2 className={CLASSES.title}>{tr('Item types & units')}</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {tr('Counted goods can be sold in their own unit (roll, drum, pcs). Invoices, e-invoices and e-way bills print that unit and its GST code. Leave blank to keep “bag”. Quantities stay whole numbers, and invoices already issued keep the unit they were issued with.')}
      </p>
      {error ? <p role="alert" className="mt-2 text-xs font-medium text-rose-700 dark:text-rose-400">{error}</p> : null}
      {types === null && !error ? <Loading className="mt-2 h-40" /> : null}

      {counted.length ? (
        <form onSubmit={save} className="mt-4 space-y-2">
          <h3 className="text-sm font-semibold text-foreground">{tr('Counted goods')}</h3>
          <div className="divide-y divide-border rounded-lg border border-border">
            {counted.map((type) => (
              <CountedTypeRow key={type.id} type={type} canManage={canManage} value={edits[type.id] || saved(type)}
                onChange={(value) => setEdits((all) => ({ ...all, [type.id]: value }))} />
            ))}
          </div>
          {canManage ? (
            <div className="flex justify-end">
              <button type="submit" disabled={!changed.length || saving} className={PILL_PRIMARY_BUTTON_CLASS}>
                <Save className="h-3.5 w-3.5" /> {saving ? tr('Saving…') : tr('Save units')}
              </button>
            </div>
          ) : null}
        </form>
      ) : null}

      {fixed.length ? (
        <div className="mt-4 space-y-1">
          <h3 className="text-sm font-semibold text-foreground">{tr('Built-in units')}</h3>
          {fixed.map((type) => (
            <p key={type.id} className="flex justify-between gap-2 text-sm">
              <span className="text-foreground">{type.name}</span>
              <span className="text-muted-foreground">{tr(FIXED_UNIT[type.category])}</span>
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
