'use client';

import { Loading } from '@/components/ui/flower';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { CLASSES, FORM_INPUT_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS, tabButtonClass } from '../lib/stock-utils';
import { SelectField } from '@/components/ui/select';
import { sameProductKey, unitKind } from '@/lib/tally-products.mjs';
import { TabTrack } from './tab-track';
import { Chip, HEAD_CLASS, LIST_CLASS, RowCheck, SelectBar, rowClass } from './tally-batch';
import { formatDay as day } from '@/lib/dates.mjs';
import { tr } from '@/lib/translations';

/**
 * Tally → Tally products → Products: which app product each Tally
 * item is. One stock group at a time; each item starts at its link or the app's
 * proposal (match, pick, create). Nothing is linked or made until confirmed.
 */

const API = '/api/stock/tally-sync/products';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const SECTION = 'text-sm font-semibold text-slate-900 dark:text-slate-100';
const spaces = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const plural = (n, one, many) => `${Number(n).toLocaleString('en-IN')} ${Number(n) === 1 ? one : many}`;
const PAGE = 100;
// A request has about 10 s on the server; a product takes about 10 queries: made 20 at a time, links 500.
const MAKE_BATCH = 20;
const LINK_BATCH = 500;
const GRADES = ['Premium', 'Commercial', 'Standard'];
const STATES = [
  ['check', 'To check'], ['pick', 'To pick'], ['create', 'To create'], ['match', 'Matches'], ['linked', 'Linked'],
];
const STATE_CHIP = { check: ['amber', 'Check'], pick: ['amber', 'Pick'], create: ['blue', 'New'], match: ['green', 'Match'], linked: ['green', 'Linked'] };
const COLS = 'grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,0.85fr)_minmax(0,1.6fr)]';
const SEARCH_CLASS = `${FORM_INPUT_CLASS} pl-9`;
const STATE_NOTE = {
  check: 'Matches, but check it: the names agree only after a spelling fix, or another Tally item has the same product.',
  pick: 'Several app products could be it, or the name fits but not the size, pieces or grade.',
  create: 'Nothing in the app has this name: a new product is made from Tally.',
  match: 'One app product has the same name, size, pieces and grade.',
  linked: 'Already confirmed.',
};
const productLabel = (p) => [p.name, p.size, p.pieces ? tr`${p.pieces} pcs` : null, p.grade].filter(Boolean).join(' · ');
const groupKey = (g) => `${g.group}\t${g.unit}`;

// The person's choice for one row: { to: 'product', id } or { to: 'create', name, size, pieces, grade }, and whether it is ticked.
function startChoice(row) {
  if (row.link) return { to: 'product', id: row.link.targetId, on: false };
  if (row.proposal.kind === 'match') return { to: 'product', id: row.proposal.id, on: row.state === 'match' };
  if (row.proposal.kind === 'pick') return { to: 'product', id: null, on: false };
  return { to: 'create', ...row.create, pieces: row.create.pieces ?? '', on: !row.create.doubtful };
}

// aim: the item to open at, { name, group } (group null: not in Tally's latest list).
export function TallyItems({ groups, wordsLeft, ask, send, run, reload, onGoGroup, aim = null }) {
  const [open, setOpen] = useState(() => (groups.some((g) => groupKey(g) === aim?.group) ? aim.group : null)); // group key
  const aimed = useRef(open ? aim?.name : null); // until the person searches or opens another group
  const seeRow = useCallback((el) => { if (aimed.current) el?.scrollIntoView({ block: 'center' }); }, []);
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('check');
  const [shown, setShown] = useState(PAGE);
  const [choice, setChoice] = useState({}); // Tally name → choice
  const [typed, setTyped] = useState({}); // Tally name → text in "other product"
  const [findGroup, setFindGroup] = useState('');
  const [find, setFind] = useState(open ? spaces(aim?.name) : '');
  const top = useRef(null);
  const origin = useRef(null);
  const pending = useRef(null);
  useEffect(() => {
    if (open) {
      top.current?.scrollIntoView({ block: 'start' });
      top.current?.querySelector('[data-all-groups]')?.focus({ preventScroll: true });
    } else if (origin.current) {
      const { y, key } = origin.current;
      origin.current = null;
      window.scrollTo({ top: y, behavior: 'instant' });
      const button = [...top.current.querySelectorAll('[data-group]')].find((el) => el.dataset.group === key);
      button?.focus({ preventScroll: true });
    }
  }, [open]);

  const group = groups.find((g) => groupKey(g) === open);
  // A group may be linked or remapped while this panel is hidden. Refresh the
  // proposals, retaining the person's choices for rows they actually edited.
  const mapping = JSON.stringify([group?.link?.brandId, group?.link?.typeId, group?.link?.divisionId]);
  const defaults = useRef(null);
  const loadGroup = useCallback((key, preserve = false) => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setError('');
    fetch(`${API}?group=${encodeURIComponent(key)}`, { cache: 'no-store', signal: request.signal })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || tr('Could not load the items'));
        if (request.signal.aborted) return;
        const previous = preserve && defaults.current?.key === key ? defaults.current.rows : null;
        // Aimed at one item: it comes first and only it can start ticked, so linking it links nothing unseen.
        const hit = json.rows.find((r) => r.name === aimed.current);
        const initial = Object.fromEntries(json.rows.map((r) => { const c = startChoice(r); return [r.name, hit && r !== hit ? { ...c, on: false } : c]; }));
        defaults.current = { key, rows: initial };
        setChoice((edits) => previous ? Object.fromEntries(json.rows.map(({ name, link }) => [
          name, !link && edits[name] && edits[name] !== previous[name] ? edits[name] : initial[name],
        ])) : initial);
        if (!previous) {
          setTyped({});
          setShown(PAGE);
        }
        setView({ ...json, rows: hit ? [hit, ...json.rows.filter((r) => r !== hit)] : json.rows, mapping });
        const counts = Object.fromEntries(STATES.map(([s]) => [s, json.rows.filter((r) => r.state === s).length]));
        setFilter((f) => (hit ? hit.state : counts[f] ? f : STATES.find(([s]) => counts[s])?.[0] ?? 'linked'));
      })
      .catch((err) => { if (!request.signal.aborted) setError(err.message); });
  }, [mapping]);
  useEffect(() => {
    if (open) loadGroup(open, true);
    return () => pending.current?.abort();
  }, [open, loadGroup]);

  const products = useMemo(() => new Map((view?.products || []).map((p) => [p.id, p])), [view]);
  const byLabel = useMemo(() => new Map((view?.products || []).map((p) => [productLabel(p), p.id])), [view]);
  const tile = group ? unitKind(group.unit).category === 'tile' : false;

  const set = (name, patch) => setChoice((c) => ({ ...c, [name]: { ...c[name], ...patch } }));
  const ready = (c) => (c.to === 'product' ? Boolean(c.id) : spaces(c.name).length >= 2 && (!tile || (/^\d{3,4}x\d{3,4}$/i.test(c.size || '') && Number(c.pieces) >= 1)));
  const rows = view?.rows || [];
  // A row can be ticked when its answer is complete and differs from its link.
  const tickable = (r) => { const c = choice[r.name]; return Boolean(c) && ready(c) && !(r.link && c.to === 'product' && c.id === r.link.targetId); };
  const changed = (r) => tickable(r) && choice[r.name].on;
  const doubtful = (r) => choice[r.name]?.to === 'create' && r.create.doubtful;
  const toLink = rows.filter((r) => changed(r) && choice[r.name].to === 'product');
  const toCreate = rows.filter((r) => changed(r) && choice[r.name].to === 'create');
  const makes = view?.groupLinked ? toCreate : [];
  const after = () => { loadGroup(open); reload(); };

  const list = (picked, describe) => `${picked.slice(0, 10).map((r) => `${spaces(r.name)} → ${describe(r)}`).join('; ')}${picked.length > 10 ? tr`; and ${picked.length - 10} more` : ''}.`;
  const makeKey = (r) => sameProductKey(choice[r.name]);

  // One confirm, then one pop-up: the links first, then the new products.
  const go = () => {
    const parts = [toLink.length ? tr`link ${plural(toLink.length, tr('item'), tr('items'))}` : '', makes.length ? tr`make ${plural(makes.length, tr('product'), tr('products'))}` : ''].filter(Boolean);
    const summary = [toLink.length ? tr`${plural(toLink.length, tr('item'), tr('items'))} linked` : '', makes.length ? tr`${plural(makes.length, tr('Tally item'), tr('Tally items'))} made into products` : ''].filter(Boolean).join(', ');
    const total = toLink.length + makes.length;
    ask(`${parts.join(' and ').replace(/^./, (c) => c.toUpperCase())}?`,
      [
        toLink.length ? tr`Link: ${list(toLink, (r) => productLabel(products.get(choice[r.name].id) || { name: '?' }))}` : '',
        makes.length ? tr`Make: ${list(makes, (r) => { const c = choice[r.name]; return [spaces(c.name), c.size, c.pieces ? tr`${c.pieces} pcs` : null, c.grade, r.create.type].filter(Boolean).join(' · '); })} Brand and division come from the stock group, and the type too unless shown. The same product twice is made once and both are linked. Rates and stock stay empty.` : '',
      ].filter(Boolean).join(' '),
      () => run({
        title: parts.length === 2 ? tr('Linking and making products') : toLink.length ? tr('Linking items') : tr('Making products'),
        finish: (n) => (n === total ? `${summary}.` : tr`${plural(n, tr('item'), tr('items'))} of ${total.toLocaleString('en-IN')} done.`),
        after,
        steps: [
          toLink.length ? { label: tr('Linking'), rows: toLink, size: LINK_BATCH, url: API,
            body: (b) => ({ action: 'link_items', items: b.map((r) => ({ tallyName: r.name, targetId: choice[r.name].id })) }) } : null,
          makes.length ? { label: tr('Making products'), rows: [...makes].sort((a, b) => makeKey(a).localeCompare(makeKey(b))), size: MAKE_BATCH, keyOf: makeKey, url: API,
            body: (b) => ({ action: 'create_items', items: b.map((r) => { const c = choice[r.name]; return { tallyName: r.name, name: spaces(c.name), size: c.size || null, pieces: c.pieces ? Number(c.pieces) : null, grade: c.grade || null }; }) }) } : null,
        ].filter(Boolean),
      }));
  };

  const counts = Object.fromEntries(STATES.map(([s]) => [s, rows.filter((r) => r.state === s).length]));
  const q = spaces(find).toUpperCase();
  const visible = rows.filter((r) => r.state === filter && (!q || spaces(r.name).toUpperCase().includes(q)));
  const page = visible.slice(0, shown);
  // Select all: every complete row in this tab, except the doubtful ones (negative in Tally, never moved).
  const selectable = visible.filter((r) => tickable(r) && !doubtful(r));
  const leftOut = visible.filter((r) => tickable(r) && doubtful(r));
  const unready = visible.filter((r) => !tickable(r) && !(r.link && choice[r.name]?.id === r.link.targetId));
  const tickAll = (list2, on) => setChoice((c) => { const next = { ...c }; for (const r of list2) next[r.name] = { ...next[r.name], on }; return next; });
  const elsewhere = toLink.length + toCreate.length - visible.filter(changed).length;

  const rowView = (r) => {
    const c = choice[r.name] || {};
    const candidates = r.link ? [r.link.targetId] : r.proposal?.ids ?? (r.proposal?.id ? [r.proposal.id] : []);
    const value = c.to === 'create' ? 'create' : c.id && candidates.includes(c.id) ? String(c.id) : c.id ? 'other' : c.to === 'product' && typed[r.name] != null ? 'other' : '';
    const [tone, word] = STATE_CHIP[r.state] || ['grey', r.state];
    return (
      <div key={r.name} ref={r.name === aim?.name ? seeRow : null} className={`${rowClass(changed(r))} ${COLS}`}>
        <RowCheck label={tr`Include ${spaces(r.name)}`} checked={c.on} disabled={!tickable(r)} onChange={(on) => set(r.name, { on })} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <b className="font-medium" title={r.name}>{spaces(r.name)}</b>
            <Chip tone={tone}>{tr(word)}</Chip>
            {doubtful(r) ? <Chip tone="red" title={tr('Negative in Tally and never on a sale or purchase here')}>{tr('Negative in Tally')}</Chip> : null}
          </div>
          <div className={SUBTLE}>
            {tr`Tally stock ${r.closing.toLocaleString('en-IN')}${r.link ? tr` · linked${r.link.by ? tr` by ${r.link.by}` : r.link.auto ? tr(' automatically') : ''} ${day(r.link.at)}` : ''}`}
          </div>
          {r.proposal?.check ? <div className="text-xs font-medium text-amber-700 dark:text-amber-400">{tr('Matches only after a spelling fix')}</div> : null}
          {r.others.length ? <div className="text-xs font-medium text-amber-700 dark:text-amber-400" title={r.others.join('\n')}>{tr`Also ${r.link ? tr('linked') : tr('proposed')} for: ${r.others.slice(0, 2).map(spaces).join(' · ')}${r.others.length > 2 ? ` +${r.others.length - 2}` : ''}`}</div> : null}
        </div>
        <div className="col-start-2 min-w-0 space-y-2 md:col-start-auto">
          <SelectField aria-label={tr`App product for ${spaces(r.name)}`} value={value} className={FORM_INPUT_CLASS}
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'create') set(r.name, { to: 'create', name: c.name ?? r.create.name, size: c.size ?? r.create.size, pieces: c.pieces ?? r.create.pieces ?? '', grade: c.grade ?? r.create.grade, on: true });
              else if (v === 'other') { set(r.name, { to: 'product', id: null, on: false }); setTyped((t) => ({ ...t, [r.name]: '' })); }
              else set(r.name, { to: 'product', id: v ? Number(v) : null, on: Boolean(v) });
            }}>
            <option value="">{tr('Pick…')}</option>
            {candidates.map((id) => <option key={id} value={id}>{productLabel(products.get(id) || { name: `#${id}` })}</option>)}
            <option value="other">{tr('Another app product…')}</option>
            <option value="create">{tr('Make a new product')}</option>
          </SelectField>
          {value === 'other' ? (
            <input aria-label={tr`Find the app product for ${spaces(r.name)}`} list="tally-item-products" placeholder={tr('Type to find an app product')}
              value={typed[r.name] ?? (c.id ? productLabel(products.get(c.id) || { name: '' }) : '')} className={FORM_INPUT_CLASS}
              onChange={(e) => { const id = byLabel.get(e.target.value) ?? null; setTyped((t) => ({ ...t, [r.name]: e.target.value })); set(r.name, { to: 'product', id, on: Boolean(id) }); }} />
          ) : null}
          {c.to === 'create' ? (
            <>
              <div className={`grid gap-2 ${tile ? 'grid-cols-2 sm:grid-cols-[minmax(0,1fr)_6.5rem_4.5rem_7.5rem]' : 'grid-cols-1'}`}>
                <input aria-label={tr`New product name for ${spaces(r.name)}`} value={c.name ?? ''} className={`${FORM_INPUT_CLASS} ${tile ? 'col-span-2 sm:col-span-1' : ''}`}
                  onChange={(e) => set(r.name, { name: e.target.value })} />
                {tile ? (
                  <>
                    <input aria-label={tr('Size')} placeholder="600x1200" value={c.size ?? ''} className={FORM_INPUT_CLASS} onChange={(e) => set(r.name, { size: e.target.value.toLowerCase() })} />
                    <input aria-label={tr('Pieces per box')} type="number" min="1" max="50" placeholder={tr('pcs')} value={c.pieces ?? ''} className={FORM_INPUT_CLASS} onChange={(e) => set(r.name, { pieces: e.target.value })} />
                    <SelectField aria-label={tr('Grade')} value={c.grade ?? ''} className={FORM_INPUT_CLASS} onChange={(e) => set(r.name, { grade: e.target.value || null })}>
                      <option value="">{tr('No grade')}</option>
                      {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                    </SelectField>
                  </>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {!tile && r.create.type ? <Chip>{tr`Type: ${r.create.type}`}</Chip> : null}
                {tile && r.create.piecesGuessed && String(c.pieces) === String(r.create.pieces) ? <Chip tone="amber">{tr`Pieces guessed from the app's ${r.create.size} tiles: check`}</Chip> : null}
                {tile && !c.pieces ? <Chip tone="amber">{tr('Give the pieces per box')}</Chip> : null}
              </div>
            </>
          ) : null}
        </div>
      </div>
    );
  };

  const todoOf = (g) => { const p = g.products || {}; return (p.check || 0) + (p.pick || 0) + (p.create || 0) + (p.match || 0); };
  const openGroup = (key) => {
    if (!open) origin.current = { key, y: window.scrollY };
    setError('');
    defaults.current = null;
    setView(null);
    aimed.current = null;
    setFind('');
    setOpen(key);
  };
  // After a group, the next one down the list that still has items to do (then from the top).
  const at = groups.findIndex((g) => groupKey(g) === open);
  const nextGroup = open ? [...groups.slice(at + 1), ...groups.slice(0, Math.max(at, 0))].find((g) => todoOf(g) > 0) : null;
  const gq = spaces(findGroup).toUpperCase();
  const shownGroups = groups.filter((g) => !gq || `${spaces(g.group)} ${g.unit}`.toUpperCase().includes(gq));
  const actionLabel = [toLink.length ? tr`Link ${plural(toLink.length, tr('item'), tr('items'))}` : '', makes.length ? tr`Make ${plural(makes.length, tr('product'), tr('products'))}` : ''].filter(Boolean).join(' · ');

  return (
    <div ref={top} className="mt-6 scroll-mt-32 space-y-2">
      <h3 className={SECTION}>{tr('Products')}</h3>
      <p className={SUBTLE}>
        {tr("Which app product each Tally item is. Open a stock group, tick the rows (or select all), then link or make them together. New products take the group's brand, type and division; rates and stock stay empty.")}
      </p>
      {wordsLeft ? (
        <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
          {tr`${plural(wordsLeft, tr('spelling word is'), tr('spelling words are'))} left in Spelling. Products made before then keep Tally's spelling.`}
        </p>
      ) : null}
      {aim && !open && !groups.some((g) => groupKey(g) === aim.group) ? (
        <p role="status" className="text-xs font-medium text-amber-700 dark:text-amber-400">
          {tr`${spaces(aim.name)} is not in Tally's latest product list yet. It can be linked here once the Tally PC sends it.`}
        </p>
      ) : null}
      {!open && groups.length > 6 ? (
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input aria-label={tr('Find a stock group')} placeholder={tr('Find a stock group')} value={findGroup} onChange={(e) => setFindGroup(e.target.value)} className={SEARCH_CLASS} />
        </div>
      ) : null}
      {/* One group at a time: opening one replaces the list, so its items are never below every other group. */}
      {!open ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {shownGroups.map((g) => {
          const todo = todoOf(g);
          const done = g.products?.linked || 0;
          const on = open === groupKey(g);
          return (
            <button key={groupKey(g)} type="button" data-group={groupKey(g)}
              onClick={() => openGroup(on ? null : groupKey(g))}
              className={`rounded-lg border px-4 py-3 text-left transition-[transform,box-shadow,border-color] duration-150 hover:shadow-card-hover active:scale-[0.99] active:duration-80 ${on ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'border-border bg-card'}`}>
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0 truncate text-sm font-medium" title={g.group}>{spaces(g.group) || tr('No group')}</span>
                <Chip dot={false}>{g.unit}</Chip>
              </span>
              <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${g.items ? Math.round((done / g.items) * 100) : 0}%` }} />
              </span>
              <span className={`mt-1 flex justify-between ${SUBTLE}`}>
                <span>{tr`${done.toLocaleString('en-IN')} of ${g.items.toLocaleString('en-IN')} linked`}</span>
                <span className={todo ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}>{todo ? tr`${todo.toLocaleString('en-IN')} to do` : tr('Done')}</span>
              </span>
            </button>
          );
        })}
      </div> : null}
      {open ? (
        <div key={open} className={`${CLASSES.card} animate-rise space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className={PILL_BUTTON_CLASS} data-all-groups onClick={() => setOpen(null)}><ChevronLeft />{tr(' All groups')}</button>
            <h4 className="order-last flex w-full items-center gap-2 text-sm font-semibold sm:order-none sm:w-auto sm:flex-1">{spaces(group?.group) || tr('No group')} <Chip dot={false}>{group?.unit}</Chip></h4>
            {nextGroup ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => openGroup(groupKey(nextGroup))}>{tr('Next group with work ')}<ChevronRight /></button> : null}
          </div>
          {error ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-rose-700 dark:text-rose-400">
              {error}
              <button type="button" className={PILL_BUTTON_CLASS} onClick={() => loadGroup(open, true)}>{tr('Retry')}</button>
            </div>
          ) : !view || view.mapping !== mapping ? <Loading className="h-40" /> : <>
          {!view.groupLinked ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-2 text-xs text-amber-700 dark:text-amber-400">
              {tr('First confirm this stock group: new products take its brand, type and division. Linking to existing products works already.')}
              <button type="button" className={PILL_BUTTON_CLASS} onClick={() => onGoGroup?.(open)}>
                {tr('Go to the group')}
              </button>
            </div>
          ) : null}
          <TabTrack role="tablist" aria-label={tr('Item states')}>
            {STATES.map(([s, title]) => (
              <button key={s} type="button" role="tab" aria-selected={filter === s} disabled={!counts[s]} className={`${tabButtonClass(filter === s)} disabled:opacity-40`}
                onClick={() => { setFilter(s); setShown(PAGE); }}>
                {tr(title)}
                <span className="rounded-full bg-muted px-2 text-[11px] font-semibold tabular-nums text-slate-600 dark:text-slate-300">{counts[s].toLocaleString('en-IN')}</span>
              </button>
            ))}
          </TabTrack>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={SUBTLE}>{tr(STATE_NOTE[filter])}</p>
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input aria-label={tr('Find an item')} placeholder={tr('Find an item')} value={find} onChange={(e) => { aimed.current = null; setFind(e.target.value); setShown(PAGE); }} className={SEARCH_CLASS} />
            </div>
          </div>
          <div className={LIST_CLASS}>
            <div className={`${HEAD_CLASS} ${COLS}`}><span /><span>{tr('Tally item')}</span><span>{tr('App product')}</span></div>
            {page.map(rowView)}
            {!page.length ? <p className={`px-4 py-6 text-center ${SUBTLE}`}>{tr`No items${q ? tr` with "${spaces(find)}"` : ''} here.`}</p> : null}
          </div>
          {visible.length > shown ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => setShown((n) => n + PAGE)}>{tr`Show ${Math.min(PAGE, visible.length - shown)} more of ${(visible.length - shown).toLocaleString('en-IN')}`}</button> : null}
          <datalist id="tally-item-products">{view.products.map((p) => <option key={p.id} value={productLabel(p)} />)}</datalist>
          <SelectBar total={selectable.length} selected={selectable.filter((r) => choice[r.name]?.on).length}
            label={q ? tr('Select all found') : tr('Select all here')}
            onAll={(on) => tickAll(selectable, on)}
            note={[
              leftOut.length ? tr`${plural(leftOut.length, tr('item'), tr('items'))} negative in Tally left out` : '',
              unready.length ? tr`${plural(unready.length, tr('row needs'), tr('rows need'))} an answer first` : '',
              elsewhere > 0 ? tr`${elsewhere.toLocaleString('en-IN')} more ticked in other tabs` : '',
            ].filter(Boolean).join(' · ') || null}>
            {leftOut.length ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => tickAll(leftOut, true)}>{tr`Add the ${leftOut.length.toLocaleString('en-IN')} negative`}</button> : null}
            {actionLabel ? <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={go}>{actionLabel}</button> : null}
            {toCreate.length && !view.groupLinked ? <Chip tone="amber">{tr`${plural(toCreate.length, tr('new product waits'), tr('new products wait'))} for the group`}</Chip> : null}
          </SelectBar>
          </>}
        </div>
      ) : null}

    </div>
  );
}

/** Salespeople who sold, in Tally, products of a division they don't have here. */
export function TallyDivisionGaps({ gaps, ask, send, reload }) {
  return (
    <div className="mt-4 space-y-2">
      <h3 className={SECTION}>{tr`Salespeople's divisions (${gaps.length})`}</h3>
      <p className={SUBTLE}>
        {tr("A dispatch is refused when its products are in a division the salesperson doesn't have. These salespeople sold such products in Tally this year (counted once their items are linked).")}
      </p>
      {gaps.length ? (
        <div className={LIST_CLASS}>
          {gaps.map((g) => (
            <div key={`${g.user_id}-${g.division_id}`} className={`${rowClass(false)} md:grid-cols-[minmax(0,1fr)_auto]`}>
              <span><b className="font-medium">{g.name}</b> <span className={SUBTLE}>{tr`sold ${g.division} on ${plural(g.lines, tr('Tally line'), tr('Tally lines'))}`}</span></span>
              <button type="button" className={PILL_BUTTON_CLASS} onClick={() => ask(tr`Give ${g.name} the ${g.division} division?`,
                tr`${g.name} can then dispatch ${g.division} products. Change it later in Settings → Users & attendance.`,
                () => send('PATCH', { action: 'give_division', userId: g.user_id, divisionId: g.division_id }, tr`${g.name}: ${g.division} added.`, API).then((json) => { if (json) reload(); }))}>
                {tr`Give ${g.division}`}
              </button>
            </div>
          ))}
        </div>
      ) : <p className={SUBTLE}>{tr('No gaps.')}</p>}
    </div>
  );
}
