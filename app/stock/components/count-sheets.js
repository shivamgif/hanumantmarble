'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Plus, Search } from 'lucide-react';
import { COUNT_REASONS, systemCount } from '@/lib/stock-count.mjs';
import { sheetMark } from '@/lib/count-sheet.mjs';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import { Chip, HEAD_CLASS, LIST_CLASS, rowClass } from './tally-batch';
import { FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS, countFieldLabel, fillText } from '../lib/stock-utils';

// Stock → Count sheets: a godown counted blind by several people. The sheet
// never shows the app's figures (the server does not send them); each product
// saves when its boxes lose focus, under the counter's name. A tick means the
// figure on screen is the one saved: an edit made while a save is on its way is
// kept and saved next, and a count someone else saved meanwhile is shown, not
// replaced. Submitting turns the differences into a stock count another approver confirms (Admin Hub).

const PAGE = 100;
const TONE = { open: 'amber', submitted: 'blue', approved: 'green', cancelled: 'grey' };
// Lines a Tally opening fills in carry this name (OPENING_BY, lib/tally-stock-read.js).
const isOpeningLine = (line) => String(line.counted_by_name || '').startsWith('Tally read');
const words = (text) => String(text || '').toLowerCase();

async function call(url, body) {
  const res = await fetch(url, body ? { method: body.method || 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body.data) } : { cache: 'no-store' });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || 'Something went wrong. Try again.'), { clash: json.clash, changed: json.changed });
  return json;
}

/** The list of sheets, and the form that starts one. */
export function CountSheets({ t, onToast, allItems = [], onBack }) {
  const [data, setData] = useState(null);
  // ?sheet=<id>: the sheet just made in Settings → Tally opens straight away.
  const [openId, setOpenId] = useState(() => Number(new URLSearchParams(window.location.search).get('sheet')) || null);
  const [form, setForm] = useState({ locationId: '', brandId: '', typeId: '', tallyOnly: true });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => call('/api/stock/count-sheets').then(setData).catch((e) => onToast({ type: 'error', message: e.message })), [onToast]);
  useEffect(() => { load(); }, [load]);

  if (openId) return <SheetView id={openId} t={t} onToast={onToast} allItems={allItems} canCancel={Boolean(data?.canStart)} onClose={() => {
    if (new URLSearchParams(window.location.search).has('sheet')) window.history.replaceState(null, '', '/stock?view=items&mode=sheets');
    setOpenId(null);
    load();
  }} />;

  async function start(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const json = await call('/api/stock/count-sheets', { method: 'POST', data: form });
      onToast({ type: 'success', message: fillText(t('csMade'), { sheet: json.sheet.sheet_number, n: json.listed }) });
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
          <p className="text-sm text-muted-foreground">{t('csLead')}</p>
        </div>
        <button type="button" className={PILL_BUTTON_CLASS} onClick={onBack}><ArrowLeft className="h-4 w-4" /> {t('csBack')}</button>
      </div>

      {data?.canStart ? (
        <form onSubmit={start} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto] lg:items-end">
          <label className="grid gap-1.5"><span className={FORM_LABEL_CLASS}>{t('csGodown')}</span>
            <select required value={form.locationId} onChange={set('locationId')} className={FORM_INPUT_CLASS}>
              <option value="">{t('csPick')}</option>
              {data.godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5"><span className={FORM_LABEL_CLASS}>{t('csBrand')}</span>
            <select value={form.brandId} onChange={set('brandId')} className={FORM_INPUT_CLASS}>
              <option value="">{t('csAnyBrand')}</option>
              {data.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5"><span className={FORM_LABEL_CLASS}>{t('csType')}</span>
            <select value={form.typeId} onChange={set('typeId')} className={FORM_INPUT_CLASS}>
              <option value="">{t('csAnyType')}</option>
              {data.types.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <button type="submit" disabled={busy || !form.locationId || (!form.brandId && !form.typeId)} className={PILL_PRIMARY_BUTTON_CLASS}><Plus className="h-4 w-4" /> {t('csStart')}</button>
          <label className="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-4">
            <input type="checkbox" checked={form.tallyOnly} onChange={set('tallyOnly')} className="h-4 w-4" />
            {t('csTallyOnly')}
          </label>
          {!form.locationId || (!form.brandId && !form.typeId) ? (
            <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-4">{t('csStartHint')}</p>
          ) : null}
        </form>
      ) : null}

      {!data ? <p className="text-sm text-muted-foreground">{t('csLoading')}</p> : !data.sheets.length ? (
        <p className="text-sm text-muted-foreground">{t('csNone')}</p>
      ) : (
        <div className={LIST_CLASS}>
          <div className={`${HEAD_CLASS} md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto]`}><span>{t('csSheet')}</span><span>{t('csWhat')}</span><span>{t('csCounted')}</span><span>{t('csStatus')}</span></div>
          {data.sheets.map((s) => (
            <button key={s.id} type="button" onClick={() => setOpenId(s.id)} className={`${rowClass(false)} w-full text-left md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto]`}>
              <span className="font-medium">{s.sheet_number}<span className="block text-xs font-normal text-muted-foreground">{s.request_number || new Date(s.created_at).toLocaleDateString('en-IN')}</span></span>
              <span>{s.location_name}<span className="block text-xs text-muted-foreground">{[s.brand_name, s.type_name].filter(Boolean).join(' · ')}</span></span>
              <span className="tabular-nums">{fillText(t('csOf'), { n: s.counted, total: s.listed })}
                <span className="mt-1 block h-1.5 w-full max-w-40 overflow-hidden rounded-full bg-muted"><span className="block h-full bg-primary" style={{ width: `${Math.min(100, (100 * s.counted) / Math.max(1, s.listed))}%` }} /></span>
              </span>
              <span><Chip tone={TONE[s.status]}>{t(`cs_${s.status}`)}</Chip></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One sheet: search, type what is on the shelf, submit. */
function SheetView({ id, t, onToast, allItems, canCancel, onClose }) {
  const [data, setDataState] = useState(null);
  const [typed, setTypedState] = useState({}); // itemId → { field: text } not yet saved
  const [saving, setSaving] = useState({});
  const [failed, setFailed] = useState({}); // itemId → true, or the line someone else saved
  const [search, setSearch] = useState('');
  const [picked, setFilter] = useState(null); // null: the tab with the work in it
  const [pickedSort, setSort] = useState(null);
  const [shown, setShown] = useState(PAGE);
  const [pickedReason, setReason] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [leaving, setLeaving] = useState(false);
  const [openingBy, setOpeningBy] = useState(null); // "Tally read 05 Jan" on an opening
  const [loaded, setLoaded] = useState([]); // the counts as last loaded: the order by quantity goes by these, so no row jumps when saved

  // A save answers after more may have been typed, so it reads these, not the render it started in.
  const dataRef = useRef(null);
  const typedRef = useRef({});
  const inFlight = useRef(new Set());
  const again = useRef(new Set()); // left again while its save was on its way
  const setData = useCallback((next) => { dataRef.current = next; setDataState(next); }, []);
  const setTyped = (itemId, entry) => {
    const { [itemId]: _, ...rest } = typedRef.current;
    typedRef.current = entry ? { ...rest, [itemId]: entry } : rest;
    setTypedState(typedRef.current);
  };
  const setFail = (itemId, value) => setFailed((all) => ({ ...all, [itemId]: value }));

  const load = useCallback(async () => {
    const json = await call(`/api/stock/count-sheets/${id}`);
    setData(json);
    setLoaded(json.lines);
    setOpeningBy((by) => by || json.lines.find(isOpeningLine)?.counted_by_name || null);
    return json;
  }, [id, setData]);
  useEffect(() => { load().catch((e) => onToast({ type: 'error', message: e.message })); }, [load, onToast]);

  const lines = useMemo(() => new Map((data?.lines || []).map((line) => [Number(line.item_id), line])), [data]);
  const open = data?.sheet.status === 'open';
  // A Tally opening arrives counted: start where its figures are, the biggest first. Kept once known,
  // so correcting the last of Tally's lines does not switch the tab or the reason.
  const isOpening = Boolean(openingBy);
  const filter = picked || (isOpening ? 'done' : 'todo');
  const sort = pickedSort || (isOpening ? 'qty' : 'name');
  const reason = pickedReason || (isOpening ? 'opening' : 'miscount');

  const items = useMemo(() => {
    const found = (data?.items || []).filter((item) => {
      // A row being typed in stays put, whichever tab its save would move it to.
      if (!typed[item.id]) {
        if (filter === 'todo' && lines.has(Number(item.id))) return false;
        if (filter === 'done' && !lines.has(Number(item.id))) return false;
      }
      const q = words(search).trim();
      return !q || q.split(/\s+/).every((w) => words(`${item.name} ${item.sku} ${item.size_label}`).includes(w));
    });
    if (sort !== 'qty') return found;
    const unit = (item) => (item.unit_of_measure === 'bag' ? `bag ${item.unit_label || ''}` : item.unit_of_measure);
    const at = new Map(loaded.map((line) => [Number(line.item_id), line.counted]));
    const qty = (item) => { const c = at.get(Number(item.id)) || {}; return Number(c.sqft ?? c.whole) || 0; };
    return found.sort((a, b) => unit(a).localeCompare(unit(b)) || qty(b) - qty(a));
  }, [data, lines, loaded, filter, search, sort, typed]);
  // Products found on the shelf that are not on the sheet.
  const extra = useMemo(() => {
    const q = words(search).trim();
    if (!open || q.length < 3 || items.length) return [];
    const listed = new Set((data?.items || []).map((item) => Number(item.id)));
    return allItems.filter((item) => !listed.has(Number(item.id)) && q.split(/\s+/).every((w) => words(`${item.name} ${item.sku}`).includes(w))).slice(0, 10);
  }, [open, search, items, data, allItems]);

  // "All sheets" waits for saves on their way, then asks if anything is still not saved.
  const unsaved = Object.keys(typed).length;
  const pending = Object.values(saving).some(Boolean);
  useEffect(() => {
    if (!leaving || pending) return;
    setLeaving(false);
    if (!unsaved) { onClose(); return; }
    setConfirm({
      title: fillText(t('csLeaveTitle'), { n: unsaved }), description: t('csLeaveDesc'),
      inputType: 'none', confirmText: t('csLeave'), dismissText: t('csStay'), tone: 'rose', onSubmit: onClose,
    });
  }, [leaving, pending, unsaved, onClose, t]);

  if (!data) return <p className="p-4 text-sm text-muted-foreground">{t('csLoading')}</p>;
  const { sheet } = data;
  const counted = lines.size;
  const total = data.items.length;

  /** The saved line for one product, as the server last answered (null: not counted). */
  function setLine(item, line) {
    const d = dataRef.current;
    const rest = d.lines.filter((x) => Number(x.item_id) !== Number(item.id));
    const known = d.items.some((x) => Number(x.id) === Number(item.id));
    setData({ ...d, lines: line ? [...rest, line] : rest, items: known ? d.items : [...d.items, item] });
  }

  async function save(item) {
    if (!typedRef.current[item.id]) return;
    if (inFlight.current.has(item.id)) { again.current.add(item.id); return; }
    inFlight.current.add(item.id);
    setSaving((s) => ({ ...s, [item.id]: true }));
    setFail(item.id, null);
    try {
      let entry;
      do {
        again.current.delete(item.id);
        entry = typedRef.current[item.id];
        const seen = dataRef.current.lines.find((line) => Number(line.item_id) === Number(item.id))?.counted_at ?? null;
        const json = await call(`/api/stock/count-sheets/${id}`, { data: { action: 'count', itemId: item.id, counted: entry, seen } });
        setLine(item, json.line || null);
        // Only what was saved is cleared: anything typed since stays, and is saved when its row is left.
        if (typedRef.current[item.id] === entry) setTyped(item.id, null);
      } while (typedRef.current[item.id] && again.current.has(item.id));
    } catch (error) {
      setFail(item.id, error.clash || true);
      if (!error.clash) onToast({ type: 'error', message: error.message });
    } finally {
      inFlight.current.delete(item.id);
      again.current.delete(item.id);
      setSaving((s) => ({ ...s, [item.id]: false }));
    }
  }

  function settleClash(item, mine) {
    const theirs = failed[item.id];
    setLine(item, theirs);
    setFail(item.id, null);
    if (mine) save(item); else setTyped(item.id, null);
  }

  function askCancel() {
    setConfirm({
      title: fillText(t('csCancelTitle'), { sheet: sheet.sheet_number }), description: t('csCancelDesc'),
      inputType: 'none', confirmText: t('csCancel'), dismissText: t('csKeepCounting'), tone: 'rose', onSubmit: () => run('cancel'),
    });
  }

  // The total a person confirms is the server's, not this screen's: others count on the sheet too.
  async function askSend() {
    setBusy(true);
    try {
      const fresh = await load();
      const n = fresh.lines.length;
      const rest = fresh.items.length - n;
      setConfirm({
        title: fillText(t('csSendTitle'), { sheet: sheet.sheet_number }),
        description: [
          fillText(t('csSendDesc'), { n, total: fresh.items.length, godown: sheet.location_name, reason: t(`reason_${reason}`) }),
          rest ? fillText(t('csSendRest'), { n: rest }) : '',
        ].filter(Boolean).join(' '),
        inputType: 'none', confirmText: t('sendCount'), onSubmit: () => run('submit', sheetMark(fresh.lines)),
      });
    } catch (error) {
      onToast({ type: 'error', message: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function run(action, mark) {
    setBusy(true);
    try {
      const json = await call(`/api/stock/count-sheets/${id}`, { data: { action, reason, mark } });
      onToast({ type: 'success', message: action === 'cancel' ? fillText(t('csCancelled'), { sheet: sheet.sheet_number }) : !json.request ? t('countMatches') : fillText(t('csSent'), { request: json.request.request_number, n: json.lines }) });
      onClose();
    } catch (error) {
      onToast({ type: 'error', message: error.message });
      if (error.changed) load().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  const fieldsOf = (item) => Object.keys(systemCount(item));
  const valueOf = (item, field) => typed[item.id]?.[field] ?? (lines.get(Number(item.id))?.counted?.[field] ?? '');
  const inWords = (item, count) => fieldsOf(item).filter((f) => Number(count?.[f]) > 0 || (f === fieldsOf(item)[0] && String(count?.[f] ?? '') !== ''))
    .map((f) => `${Number(count[f])} ${countFieldLabel(item, f, t)}`).join(' + ') || t('csNothing');
  const COLS = 'md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.7fr)_minmax(0,0.8fr)]';

  const row = (item, added = false) => {
    const line = lines.get(Number(item.id));
    const entry = typed[item.id];
    const started = entry && Object.values(entry).some((text) => String(text).trim() !== '');
    const clash = entry && typeof failed[item.id] === 'object' ? failed[item.id] : null;
    return (
      <div key={item.id} className={`${rowClass(Boolean(line))} ${COLS}`}>
        <span className="min-w-0"><span className="block font-medium break-words">{item.name}</span><span className="text-xs text-muted-foreground">{[item.size_label, item.sku].filter(Boolean).join(' · ')}</span></span>
        <span className="flex flex-wrap gap-2" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) save(item); }}>
          {fieldsOf(item).map((field) => (
            <label key={field} className="w-[6.5rem]">
              <span className="block truncate text-xs text-muted-foreground">{countFieldLabel(item, field, t)}</span>
              <input type="number" min="0" step={field === 'sqft' ? '0.01' : '1'} inputMode="decimal" disabled={!open}
                value={valueOf(item, field)} placeholder={started ? t('csBlankZero') : '—'}
                onChange={(e) => {
                  const text = e.target.value;
                  setTyped(item.id, { ...Object.fromEntries(fieldsOf(item).map((f) => [f, valueOf(item, f)])), ...typedRef.current[item.id], [field]: text });
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                className={`${FORM_INPUT_CLASS} tabular-nums`} />
            </label>
          ))}
        </span>
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {saving[item.id] ? t('csSaving') : clash ? (
            <span className="grid gap-2 text-amber-700 dark:text-amber-400">
              {fillText(t('csClash'), { by: clash.counted_by_name || '—', theirs: inWords(item, clash.counted), mine: inWords(item, entry) })}
              <span className="flex flex-wrap gap-2">
                <button type="button" className={PILL_BUTTON_CLASS} onClick={() => settleClash(item, false)}>{t('csKeepTheirs')}</button>
                <button type="button" className={PILL_BUTTON_CLASS} onClick={() => settleClash(item, true)}>{t('csUseMine')}</button>
              </span>
            </span>
          ) : entry && failed[item.id] ? (
            <span className="inline-flex flex-wrap items-center gap-2 text-rose-700 dark:text-rose-400">{t('csFailed')} <button type="button" className={PILL_BUTTON_CLASS} onClick={() => save(item)}>{t('csRetry')}</button></span>
          ) : entry ? t('csUnsaved')
            : line ? <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><Check className="h-3.5 w-3.5" /> {line.counted_by_name}</span>
              : t(added ? 'csNotListed' : 'csNotCounted')}
        </span>
      </div>
    );
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">{sheet.sheet_number} · {sheet.location_name}</h3>
          <p className="text-sm text-muted-foreground">{[sheet.brand_name, sheet.type_name].filter(Boolean).map((name) => `${name} · `).join('')}<Chip tone={TONE[sheet.status]}>{t(`cs_${sheet.status}`)}</Chip>{sheet.request_number ? ` · ${sheet.request_number}` : ''}</p>
        </div>
        <button type="button" className={PILL_BUTTON_CLASS} disabled={leaving} onClick={() => setLeaving(true)}><ArrowLeft className="h-4 w-4" /> {leaving ? t('csSaving') : t('csAll')}</button>
      </div>
      {isOpening ? <p className="text-sm font-medium">{fillText(t('csOpening'), { by: openingBy })}</p> : null}
      <p className="text-sm">{t('csRule')}</p>

      <div className="sticky top-[var(--stock-header,0px)] z-10 grid translate-y-[var(--stock-tuck,0px)] transition-transform duration-200 motion-reduce:transition-none gap-2 bg-card py-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} placeholder={t('csSearch')} aria-label={t('csSearch')} className={`${FORM_INPUT_CLASS} pl-10`} />
        </div>
        <select aria-label={t('csSort')} value={sort} onChange={(e) => { setSort(e.target.value); setShown(PAGE); }} className={`${FORM_INPUT_CLASS} sm:w-48`}>
          <option value="name">{t('csSortName')}</option>
          <option value="qty">{t('csSortQty')}</option>
        </select>
        <div className="inline-flex w-fit rounded-lg border border-border bg-muted/60 p-0.5" role="group" aria-label={t('csShow')}>
          {[['todo', 'csTodo', total - counted], ['done', 'csDone', counted], ['all', 'csEvery', total]].map(([key, label, n]) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => { setFilter(key); setShown(PAGE); }}
              className={`h-8 rounded-md px-3 text-[13px] ${filter === key ? 'bg-card font-semibold shadow-sm' : 'text-muted-foreground'}`}>{fillText(t(label), { n })}</button>
          ))}
        </div>
      </div>

      <div className={LIST_CLASS}>
        <div className={`${HEAD_CLASS} ${COLS}`}><span>{t('csProduct')}</span><span>{t('csOnShelf')}</span><span>{t('csBy')}</span></div>
        {items.slice(0, shown).map((item) => row(item))}
        {extra.map((item) => row(item, true))}
        {!items.length && !extra.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{t(search ? 'csNoMatch' : filter === 'todo' ? 'csAllCounted' : 'csNoneCounted')}</p> : null}
      </div>
      {items.length > shown ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => setShown((n) => n + PAGE)}>{fillText(t('csMore'), { n: Math.min(PAGE, items.length - shown) })}</button> : null}

      {open ? (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card/95 p-3 shadow-float backdrop-blur">
          <span className="text-sm font-medium tabular-nums">{sheet.location_name} · {t('csCounted')} {fillText(t('csOf'), { n: counted, total })}</span>
          <span className="mt-0 block h-1.5 w-32 overflow-hidden rounded-full bg-muted"><span className="block h-full bg-primary" style={{ width: `${(100 * counted) / Math.max(1, total)}%` }} /></span>
          <span className="flex-1" />
          <select aria-label={t('countReason')} value={reason} onChange={(e) => setReason(e.target.value)} className={`${FORM_INPUT_CLASS} w-44`}>
            {COUNT_REASONS.map((r) => <option key={r} value={r}>{t(`reason_${r}`)}</option>)}
          </select>
          {canCancel ? <button type="button" className={PILL_BUTTON_CLASS} disabled={busy} onClick={askCancel}>{t('csCancel')}</button> : null}
          <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} disabled={busy || !counted || unsaved > 0 || pending} onClick={askSend}>{t('sendCount')}</button>
        </div>
      ) : null}
      <ReasonDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
