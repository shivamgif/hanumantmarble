'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, Plus, Search } from 'lucide-react';
import { COUNT_REASONS, systemCount } from '@/lib/stock-count.mjs';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import { Chip, HEAD_CLASS, LIST_CLASS, rowClass } from './tally-batch';
import { FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';

// Stock → Count sheets: a godown counted blind by several people. The sheet
// never shows the app's figures (the server does not send them); each product
// saves when its boxes lose focus, under the counter's name. Submitting turns
// the differences into a stock count another approver confirms (Admin Hub).

const PAGE = 100;
const STATUS = { open: ['amber', 'Counting'], submitted: ['blue', 'Waiting for approval'], approved: ['green', 'Done'], cancelled: ['grey', 'Cancelled'] };
const words = (text) => String(text || '').toLowerCase();

async function call(url, body) {
  const res = await fetch(url, body ? { method: body.method || 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body.data) } : { cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Something went wrong. Try again.');
  return json;
}

/** The list of sheets, and the form that starts one. */
export function CountSheets({ t, onToast, allItems = [], onBack }) {
  const [data, setData] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [form, setForm] = useState({ locationId: '', brandId: '', typeId: '', tallyOnly: true });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => call('/api/stock/count-sheets').then(setData).catch((e) => onToast({ type: 'error', message: e.message })), [onToast]);
  useEffect(() => { load(); }, [load]);

  if (openId) return <SheetView id={openId} t={t} onToast={onToast} allItems={allItems} canCancel={Boolean(data?.canStart)} onClose={() => { setOpenId(null); load(); }} />;

  async function start(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const json = await call('/api/stock/count-sheets', { method: 'POST', data: form });
      onToast({ type: 'success', message: `${json.sheet.sheet_number}: ${json.listed} products to count.` });
      setOpenId(json.sheet.id);
    } catch (error) {
      onToast({ type: 'error', message: error.message });
    } finally {
      setBusy(false);
    }
  }

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">{t('countSheets')}</h3>
          <p className="text-sm text-muted-foreground">Count a godown without seeing the app&apos;s figures. Several people can count one sheet; another approver confirms it.</p>
        </div>
        <button type="button" className={PILL_BUTTON_CLASS} onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back to stock</button>
      </div>

      {data?.canStart ? (
        <form onSubmit={start} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto] lg:items-end">
          <label className="grid gap-1.5"><span className={FORM_LABEL_CLASS}>Godown</span>
            <select required value={form.locationId} onChange={set('locationId')} className={FORM_INPUT_CLASS}>
              <option value="">Pick…</option>
              {data.godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5"><span className={FORM_LABEL_CLASS}>Brand</span>
            <select value={form.brandId} onChange={set('brandId')} className={FORM_INPUT_CLASS}>
              <option value="">Any brand</option>
              {data.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5"><span className={FORM_LABEL_CLASS}>Type</span>
            <select value={form.typeId} onChange={set('typeId')} className={FORM_INPUT_CLASS}>
              <option value="">Any type</option>
              {data.types.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <button type="submit" disabled={busy || !form.locationId || (!form.brandId && !form.typeId)} className={PILL_PRIMARY_BUTTON_CLASS}><Plus className="h-4 w-4" /> Start a sheet</button>
          <label className="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-4">
            <input type="checkbox" checked={form.tallyOnly} onChange={set('tallyOnly')} className="h-4 w-4" />
            Only what Tally shows in stock (anywhere). Products found on the shelf can still be added.
          </label>
          {!form.locationId || (!form.brandId && !form.typeId) ? (
            <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-4">To start, pick the godown and a brand or a type.</p>
          ) : null}
        </form>
      ) : null}

      {!data ? <p className="text-sm text-muted-foreground">Loading…</p> : !data.sheets.length ? (
        <p className="text-sm text-muted-foreground">No count sheets yet.</p>
      ) : (
        <div className={LIST_CLASS}>
          <div className={`${HEAD_CLASS} md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto]`}><span>Sheet</span><span>What</span><span>Counted</span><span>Status</span></div>
          {data.sheets.map((s) => (
            <button key={s.id} type="button" onClick={() => setOpenId(s.id)} className={`${rowClass(false)} w-full text-left md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto]`}>
              <span className="font-medium">{s.sheet_number}<span className="block text-xs font-normal text-muted-foreground">{s.request_number || new Date(s.created_at).toLocaleDateString('en-IN')}</span></span>
              <span>{s.location_name}<span className="block text-xs text-muted-foreground">{[s.brand_name, s.type_name].filter(Boolean).join(' · ')}</span></span>
              <span className="tabular-nums">{s.counted} of {s.listed}
                <span className="mt-1 block h-1.5 w-full max-w-40 overflow-hidden rounded-full bg-muted"><span className="block h-full bg-primary" style={{ width: `${Math.min(100, (100 * s.counted) / Math.max(1, s.listed))}%` }} /></span>
              </span>
              <span><Chip tone={STATUS[s.status][0]}>{STATUS[s.status][1]}</Chip></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One sheet: search, type what is on the shelf, submit. */
function SheetView({ id, t, onToast, allItems, canCancel, onClose }) {
  const [data, setData] = useState(null);
  const [typed, setTyped] = useState({}); // itemId → { field: text } not yet saved
  const [saving, setSaving] = useState({});
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('todo');
  const [shown, setShown] = useState(PAGE);
  const [reason, setReason] = useState('miscount');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);

  const load = useCallback(() => call(`/api/stock/count-sheets/${id}`).then(setData).catch((e) => onToast({ type: 'error', message: e.message })), [id, onToast]);
  useEffect(() => { load(); }, [load]);

  const lines = useMemo(() => new Map((data?.lines || []).map((line) => [Number(line.item_id), line])), [data]);
  const open = data?.sheet.status === 'open';
  const items = useMemo(() => (data?.items || []).filter((item) => {
    if (filter === 'todo' && lines.has(Number(item.id))) return false;
    if (filter === 'done' && !lines.has(Number(item.id))) return false;
    const q = words(search).trim();
    return !q || q.split(/\s+/).every((w) => words(`${item.name} ${item.sku} ${item.size_label}`).includes(w));
  }), [data, lines, filter, search]);
  // Products found on the shelf that are not on the sheet.
  const extra = useMemo(() => {
    const q = words(search).trim();
    if (!open || q.length < 3 || items.length) return [];
    const listed = new Set((data?.items || []).map((item) => Number(item.id)));
    return allItems.filter((item) => !listed.has(Number(item.id)) && q.split(/\s+/).every((w) => words(`${item.name} ${item.sku}`).includes(w))).slice(0, 10);
  }, [open, search, items, data, allItems]);

  if (!data) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  const { sheet } = data;
  const counted = lines.size;
  const total = data.items.length;

  async function save(item) {
    const entry = typed[item.id];
    if (!entry) return;
    setSaving((s) => ({ ...s, [item.id]: true }));
    try {
      const json = await call(`/api/stock/count-sheets/${id}`, { data: { action: 'count', itemId: item.id, counted: entry } });
      setData((d) => {
        const rest = d.lines.filter((line) => Number(line.item_id) !== Number(item.id));
        const known = d.items.some((x) => Number(x.id) === Number(item.id));
        return { ...d, lines: json.line ? [...rest, json.line] : rest, items: known ? d.items : [...d.items, item] };
      });
      setTyped((all) => { const { [item.id]: _, ...rest } = all; return rest; });
    } catch (error) {
      onToast({ type: 'error', message: error.message });
    } finally {
      setSaving((s) => ({ ...s, [item.id]: false }));
    }
  }

  function act(action) {
    setConfirm(action === 'cancel' ? {
      title: `Cancel ${sheet.sheet_number}?`, description: 'What was counted is kept for the record. Stock does not change.',
      inputType: 'none', confirmText: 'Cancel sheet', dismissText: 'Keep counting', tone: 'rose', onSubmit: () => run(action),
    } : {
      title: `Send ${sheet.sheet_number} for approval?`,
      description: `${counted} of ${total} counted, as "${t(`reason_${reason}`)}".${total - counted ? ` The ${total - counted} not counted stay as the app has them.` : ''} Nobody can count on it after this; another approver confirms it in Admin Hub.`,
      inputType: 'none', confirmText: t('sendCount'), onSubmit: () => run(action),
    });
  }

  async function run(action) {
    setBusy(true);
    try {
      const json = await call(`/api/stock/count-sheets/${id}`, { data: { action, reason } });
      onToast({ type: 'success', message: action === 'cancel' ? `${sheet.sheet_number} cancelled.` : json.message || `${json.request.request_number}: ${json.lines} differ from the app. Another approver confirms it in Admin Hub.` });
      onClose();
    } catch (error) {
      onToast({ type: 'error', message: error.message });
    } finally {
      setBusy(false);
    }
  }

  const fieldsOf = (item) => Object.keys(systemCount(item));
  const valueOf = (item, field) => typed[item.id]?.[field] ?? (lines.get(Number(item.id))?.counted?.[field] ?? '');
  const COLS = 'md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.7fr)_minmax(0,0.8fr)]';

  const row = (item, added = false) => {
    const line = lines.get(Number(item.id));
    return (
      <div key={item.id} className={`${rowClass(Boolean(line))} ${COLS}`}>
        <span className="min-w-0"><span className="block font-medium break-words">{item.name}</span><span className="text-xs text-muted-foreground">{[item.size_label, item.sku].filter(Boolean).join(' · ')}</span></span>
        <span className="flex flex-wrap gap-2" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) save(item); }}>
          {fieldsOf(item).map((field) => (
            <label key={field} className="w-[6.5rem]">
              <span className="block truncate text-[11px] text-muted-foreground">{t(`count_${field}`)}</span>
              <input type="number" min="0" step={field === 'sqft' ? '0.01' : '1'} inputMode="decimal" disabled={!open}
                value={valueOf(item, field)} placeholder="—"
                onChange={(e) => { const text = e.target.value; setTyped((all) => ({ ...all, [item.id]: { ...Object.fromEntries(fieldsOf(item).map((f) => [f, valueOf(item, f)])), ...all[item.id], [field]: text } })); }}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                className={`${FORM_INPUT_CLASS} tabular-nums`} />
            </label>
          ))}
        </span>
        <span className="text-xs text-muted-foreground">
          {saving[item.id] ? 'Saving…' : typed[item.id] ? 'Not saved' : line ? <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><Check className="h-3.5 w-3.5" /> {line.counted_by_name}</span> : added ? 'Not on the sheet: type to add it' : 'Not counted'}
        </span>
      </div>
    );
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">{sheet.sheet_number} · {sheet.location_name}</h3>
          <p className="text-sm text-muted-foreground">{[sheet.brand_name, sheet.type_name].filter(Boolean).join(' · ')} · <Chip tone={STATUS[sheet.status][0]}>{STATUS[sheet.status][1]}</Chip>{sheet.request_number ? ` · ${sheet.request_number}` : ''}</p>
        </div>
        <button type="button" className={PILL_BUTTON_CLASS} onClick={onClose}><ArrowLeft className="h-4 w-4" /> All sheets</button>
      </div>
      <p className="text-sm">Type what is on the shelf. Once anything is typed for a product, its empty boxes count as 0. Leave a product blank if it was not counted.</p>

      <div className="sticky top-0 z-10 grid gap-2 bg-card py-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} placeholder="Search this sheet, or a product found on the shelf" className={`${FORM_INPUT_CLASS} pl-10`} />
        </div>
        <div className="inline-flex w-fit rounded-lg border border-border bg-muted/60 p-0.5" role="group" aria-label="Show">
          {[['todo', `To count (${total - counted})`], ['done', `Counted (${counted})`], ['all', `All (${total})`]].map(([key, label]) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => { setFilter(key); setShown(PAGE); }}
              className={`h-8 rounded-md px-3 text-[13px] ${filter === key ? 'bg-card font-semibold shadow-sm' : 'text-muted-foreground'}`}>{label}</button>
          ))}
        </div>
      </div>

      <div className={LIST_CLASS}>
        <div className={`${HEAD_CLASS} ${COLS}`}><span>Product</span><span>On the shelf</span><span>Counted by</span></div>
        {items.slice(0, shown).map((item) => row(item))}
        {extra.map((item) => row(item, true))}
        {!items.length && !extra.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{search ? 'Nothing found. Type at least 3 letters to look for a product that is not on the sheet.' : 'Nothing here.'}</p> : null}
      </div>
      {items.length > shown ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, items.length - shown)} more</button> : null}

      {open ? (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card/95 p-3 shadow-float backdrop-blur">
          <span className="text-sm font-medium tabular-nums">Counted {counted} of {total}</span>
          <span className="mt-0 block h-1.5 w-32 overflow-hidden rounded-full bg-muted"><span className="block h-full bg-primary" style={{ width: `${(100 * counted) / Math.max(1, total)}%` }} /></span>
          <span className="flex-1" />
          <select aria-label={t('countReason')} value={reason} onChange={(e) => setReason(e.target.value)} className={`${FORM_INPUT_CLASS} w-44`}>
            {COUNT_REASONS.map((r) => <option key={r} value={r}>{t(`reason_${r}`)}</option>)}
          </select>
          {canCancel ? <button type="button" className={PILL_BUTTON_CLASS} disabled={busy} onClick={() => act('cancel')}>Cancel sheet</button> : null}
          <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} disabled={busy || !counted || Object.keys(typed).length > 0} onClick={() => act('submit')}>{t('sendCount')}</button>
        </div>
      ) : null}
      <ReasonDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
