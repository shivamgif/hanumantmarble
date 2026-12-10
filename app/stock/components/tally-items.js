'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CLASSES, FORM_INPUT_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { SelectField } from '@/components/ui/select';
import { unitKind } from '@/lib/tally-products.mjs';

/**
 * Settings → Tally → Tally products → Products: which app product each Tally
 * item is. One stock group at a time; each item starts at its link or the app's
 * proposal (match, pick, create). Nothing is linked or made until confirmed.
 */

const API = '/api/stock/tally-sync/products';
const SUBTLE = 'text-[11px] font-bold text-slate-500';
const SECTION = 'text-xs font-black uppercase tracking-widest text-slate-500';
const spaces = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const plural = (n, one, many) => `${Number(n).toLocaleString('en-IN')} ${Number(n) === 1 ? one : many}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const PAGE = 40;
// A request has about 10 s on the server; a product takes about 10 queries: made 20 at a time, links 500.
const MAKE_BATCH = 20;
const LINK_BATCH = 500;
const GRADES = ['Premium', 'Commercial', 'Standard'];
const STATES = [
  ['check', 'To check'], ['pick', 'To pick'], ['create', 'To create'], ['match', 'Matches'], ['linked', 'Linked'],
];
const STATE_NOTE = {
  check: 'Matches, but check it: the names agree only after a spelling fix, or another Tally item has the same product.',
  pick: 'Several app products could be it, or the name fits but not the size, pieces or grade.',
  create: 'Nothing in the app has this name: a new product is made from Tally.',
  match: 'One app product has the same name, size, pieces and grade.',
  linked: 'Already confirmed.',
};
const productLabel = (p) => [p.name, p.size, p.pieces ? `${p.pieces} pcs` : null, p.grade].filter(Boolean).join(' · ');
const groupKey = (g) => `${g.group}\t${g.unit}`;

// The person's choice for one row: { to: 'product', id } or { to: 'create', name, size, pieces, grade }, and whether it is ticked.
function startChoice(row) {
  if (row.link) return { to: 'product', id: row.link.targetId, on: false };
  if (row.proposal.kind === 'match') return { to: 'product', id: row.proposal.id, on: row.state === 'match' };
  if (row.proposal.kind === 'pick') return { to: 'product', id: null, on: false };
  return { to: 'create', ...row.create, pieces: row.create.pieces ?? '', on: !row.create.doubtful };
}

export function TallyItems({ groups, gaps, wordsLeft, ask, send, reload }) {
  const [open, setOpen] = useState(null); // group key
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('check');
  const [shown, setShown] = useState(PAGE);
  const [choice, setChoice] = useState({}); // Tally name → choice
  const [typed, setTyped] = useState({}); // Tally name → text in "other product"
  const [progress, setProgress] = useState(''); // while batches are sent
  const [done, setDone] = useState('');

  const loadGroup = useCallback((key) => {
    setError('');
    fetch(`${API}?group=${encodeURIComponent(key)}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not load the items');
        setView(json);
        setChoice(Object.fromEntries(json.rows.map((r) => [r.name, startChoice(r)])));
        setTyped({});
        setShown(PAGE);
        const counts = Object.fromEntries(STATES.map(([s]) => [s, json.rows.filter((r) => r.state === s).length]));
        setFilter((f) => (counts[f] ? f : STATES.find(([s]) => counts[s])?.[0] ?? 'linked'));
      })
      .catch((err) => setError(err.message));
  }, []);
  useEffect(() => { if (open) loadGroup(open); }, [open, loadGroup]);

  const products = useMemo(() => new Map((view?.products || []).map((p) => [p.id, p])), [view]);
  const byLabel = useMemo(() => new Map((view?.products || []).map((p) => [productLabel(p), p.id])), [view]);
  const group = groups.find((g) => groupKey(g) === open);
  const tile = group ? unitKind(group.unit).category === 'tile' : false;

  const set = (name, patch) => setChoice((c) => ({ ...c, [name]: { ...c[name], ...patch } }));
  const ready = (c) => (c.to === 'product' ? Boolean(c.id) : spaces(c.name).length >= 2 && (!tile || (/^\d{3,4}x\d{3,4}$/i.test(c.size || '') && Number(c.pieces) >= 1)));
  const rows = view?.rows || [];
  const changed = (r) => {
    const c = choice[r.name];
    return c && c.on && ready(c) && !(r.link && c.to === 'product' && c.id === r.link.targetId);
  };
  const toLink = rows.filter((r) => changed(r) && choice[r.name].to === 'product');
  const toCreate = rows.filter((r) => changed(r) && choice[r.name].to === 'create');
  const after = () => { loadGroup(open); reload(); };

  // Sends rows in batches, one after another. Rows with the same key stay in one batch
  // (the same new product twice is made once there). Stops at the first refusal.
  async function inBatches({ action, rows: picked, size, toItem, keyOf = (r) => r.name, verb, finish }) {
    const batches = [];
    let current = [];
    picked.forEach((r, i) => {
      current.push(r);
      const next = picked[i + 1];
      if (current.length >= size && (!next || keyOf(next) !== keyOf(r))) { batches.push(current); current = []; }
    });
    if (current.length) batches.push(current);
    setError('');
    setDone('');
    let sent = 0;
    try {
      for (const batch of batches) {
        setProgress(`${verb} ${sent.toLocaleString('en-IN')} of ${picked.length.toLocaleString('en-IN')}…`);
        const res = await fetch(API, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, items: batch.map(toItem) }) });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'The server did not answer in time.');
        sent += batch.length;
      }
      setDone(finish(sent));
    } catch (err) {
      setError(`${err.message} ${sent ? `The first ${sent.toLocaleString('en-IN')} are done; the rest are still in the list.` : 'Nothing was saved from this batch.'}`);
    } finally {
      setProgress('');
      after();
    }
  }
  const list = (picked, describe) => `${picked.slice(0, 10).map((r) => `${spaces(r.name)} → ${describe(r)}`).join('; ')}${picked.length > 10 ? `; and ${picked.length - 10} more` : ''}.`;

  const linkAll = () => ask(`Link ${plural(toLink.length, 'Tally item', 'Tally items')}?`,
    list(toLink, (r) => productLabel(products.get(choice[r.name].id) || { name: '?' })),
    () => inBatches({ action: 'link_items', rows: toLink, size: LINK_BATCH, verb: 'Linking',
      toItem: (r) => ({ tallyName: r.name, targetId: choice[r.name].id }), finish: (n) => `${plural(n, 'item', 'items')} linked.` }));
  const createAll = () => ask(`Make ${plural(toCreate.length, 'product', 'products')} from Tally?`,
    `${list(toCreate, (r) => { const c = choice[r.name]; return [spaces(c.name), c.size, c.pieces ? `${c.pieces} pcs` : null, c.grade, r.create.type].filter(Boolean).join(' · '); })} Brand and division come from the stock group, and the type too unless shown. The same product twice is made once and both are linked. Rates and stock stay empty.`,
    () => {
      const keyOf = (r) => { const c = choice[r.name]; return `${spaces(c.name).toLowerCase()}|${c.size || ''}|${c.grade || ''}`; };
      return inBatches({
        action: 'create_items', rows: [...toCreate].sort((a, b) => keyOf(a).localeCompare(keyOf(b))), size: MAKE_BATCH, keyOf, verb: 'Making',
        toItem: (r) => { const c = choice[r.name]; return { tallyName: r.name, name: spaces(c.name), size: c.size || null, pieces: c.pieces ? Number(c.pieces) : null, grade: c.grade || null }; },
        finish: (n) => `${plural(n, 'Tally item', 'Tally items')} made into products and linked.`,
      });
    });

  const counts = Object.fromEntries(STATES.map(([s]) => [s, rows.filter((r) => r.state === s).length]));
  const visible = rows.filter((r) => r.state === filter);

  const rowView = (r) => {
    const c = choice[r.name] || {};
    const candidates = r.link ? [r.link.targetId] : r.proposal?.ids ?? (r.proposal?.id ? [r.proposal.id] : []);
    const value = c.to === 'create' ? 'create' : c.id && candidates.includes(c.id) ? String(c.id) : c.id ? 'other' : c.to === 'product' && typed[r.name] != null ? 'other' : '';
    return (
      <div key={r.name} className="rounded-lg border border-border/40 px-4 py-2 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <label className="flex min-w-[14rem] items-start gap-2">
            <input type="checkbox" className="mt-1" checked={Boolean(c.on)} disabled={!ready(c)} aria-label={`Include ${spaces(r.name)}`}
              onChange={(e) => set(r.name, { on: e.target.checked })} />
            <span>
              <b title={r.name}>{spaces(r.name)}</b>
              <span className={SUBTLE}> · Tally stock {r.closing.toLocaleString('en-IN')}</span>
              {r.link ? <span className={`block text-[11px] font-bold text-emerald-600`}>Linked{r.link.by ? ` by ${r.link.by}` : ''} {day(r.link.at)}</span> : null}
              {r.proposal?.check ? <span className={`block text-[11px] font-bold text-amber-600`}>Matches only after a spelling fix</span> : null}
              {r.others.length ? <span className={`block text-[11px] font-bold text-amber-600`} title={r.others.join('\n')}>Also {r.link ? 'linked' : 'proposed'} for: {r.others.slice(0, 2).map(spaces).join(' · ')}{r.others.length > 2 ? ` +${r.others.length - 2}` : ''}</span> : null}
            </span>
          </label>
          <SelectField aria-label={`App product for ${spaces(r.name)}`} value={value} className={`${FORM_INPUT_CLASS} max-w-[24rem]`}
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'create') set(r.name, { to: 'create', name: c.name ?? r.create.name, size: c.size ?? r.create.size, pieces: c.pieces ?? r.create.pieces ?? '', grade: c.grade ?? r.create.grade, on: true });
              else if (v === 'other') { set(r.name, { to: 'product', id: null, on: false }); setTyped((t) => ({ ...t, [r.name]: '' })); }
              else set(r.name, { to: 'product', id: v ? Number(v) : null, on: Boolean(v) });
            }}>
            <option value="">Pick…</option>
            {candidates.map((id) => <option key={id} value={id}>{productLabel(products.get(id) || { name: `#${id}` })}</option>)}
            <option value="other">Another app product…</option>
            <option value="create">Make a new product</option>
          </SelectField>
        </div>
        {value === 'other' ? (
          <input aria-label={`Find the app product for ${spaces(r.name)}`} list="tally-item-products" placeholder="Type to find an app product"
            value={typed[r.name] ?? (c.id ? productLabel(products.get(c.id) || { name: '' }) : '')} className={`${FORM_INPUT_CLASS} mt-2 max-w-[28rem]`}
            onChange={(e) => { const id = byLabel.get(e.target.value) ?? null; setTyped((t) => ({ ...t, [r.name]: e.target.value })); set(r.name, { to: 'product', id, on: Boolean(id) }); }} />
        ) : null}
        {c.to === 'create' ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input aria-label={`New product name for ${spaces(r.name)}`} value={c.name ?? ''} className={`${FORM_INPUT_CLASS} max-w-[18rem]`}
              onChange={(e) => set(r.name, { name: e.target.value })} />
            {tile ? (
              <>
                <input aria-label="Size" placeholder="600x1200" value={c.size ?? ''} className={`${FORM_INPUT_CLASS} max-w-[7rem]`} onChange={(e) => set(r.name, { size: e.target.value.toLowerCase() })} />
                <input aria-label="Pieces per box" type="number" min="1" max="50" placeholder="pcs/box" value={c.pieces ?? ''} className={`${FORM_INPUT_CLASS} max-w-[6rem]`} onChange={(e) => set(r.name, { pieces: e.target.value })} />
                <SelectField aria-label="Grade" value={c.grade ?? ''} className={`${FORM_INPUT_CLASS} max-w-[9rem]`} onChange={(e) => set(r.name, { grade: e.target.value || null })}>
                  <option value="">No grade</option>
                  {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                </SelectField>
                {r.create.piecesGuessed && String(c.pieces) === String(r.create.pieces) ? <span className={`text-[11px] font-bold text-amber-600`}>Pieces guessed from the app&apos;s {r.create.size} tiles: check</span> : null}
                {!r.create.pieces && !c.pieces ? <span className={`text-[11px] font-bold text-amber-600`}>Give the pieces per box</span> : null}
              </>
            ) : r.create.type ? <span className={SUBTLE}>Type: {r.create.type}</span> : null}
            {r.create.doubtful ? <span className="text-[11px] font-bold text-amber-600">Negative in Tally and never on a sale or purchase here: left unticked</span> : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="mt-6 space-y-2">
      <h3 className={SECTION}>Products</h3>
      <p className={SUBTLE}>
        Which app product each Tally item is. Open a stock group: matches can be confirmed together after a look;
        the rest one by one. New products take the group&apos;s brand, type and division; rates and stock stay empty.
      </p>
      {wordsLeft ? (
        <p className={`text-[11px] font-bold text-amber-600`}>
          {plural(wordsLeft, 'spelling word is', 'spelling words are')} still to look at (above). Products made before then keep Tally&apos;s spelling.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {groups.map((g) => {
          const p = g.products || {};
          const todo = (p.check || 0) + (p.pick || 0) + (p.create || 0) + (p.match || 0);
          return (
            <button key={groupKey(g)} type="button" aria-pressed={open === groupKey(g)} className={open === groupKey(g) ? PILL_PRIMARY_BUTTON_CLASS : PILL_BUTTON_CLASS}
              onClick={() => { setView(null); setOpen(groupKey(g)); }}>
              {spaces(g.group) || 'No group'} ({g.unit}) · {todo ? `${todo} to do` : 'done'}
            </button>
          );
        })}
      </div>
      {error ? <p className={`text-[11px] font-bold text-red-600`}>{error}</p> : null}
      {open && view ? (
        <div className={`${CLASSES.card} space-y-2`}>
          {!view.groupLinked ? <p className={`text-[11px] font-bold text-amber-600`}>Confirm this stock group above before making products from it. Linking to existing products works already.</p> : null}
          <div className="flex flex-wrap gap-2">
            {STATES.map(([s, title]) => (
              <button key={s} type="button" aria-pressed={filter === s} disabled={!counts[s]} className={filter === s ? PILL_PRIMARY_BUTTON_CLASS : PILL_BUTTON_CLASS}
                onClick={() => { setFilter(s); setShown(PAGE); }}>
                {title} ({counts[s]})
              </button>
            ))}
          </div>
          <p className={SUBTLE}>{STATE_NOTE[filter]}</p>
          {visible.slice(0, shown).map(rowView)}
          {visible.length > shown ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, visible.length - shown)} more</button> : null}
          <datalist id="tally-item-products">{view.products.map((p) => <option key={p.id} value={productLabel(p)} />)}</datalist>
          <div className="flex flex-wrap gap-2 border-t border-border/40 pt-2">
            {progress ? <span className="text-[11px] font-bold text-amber-600">{progress} Keep this page open.</span> : null}
            {done && !progress ? <span className="text-[11px] font-bold text-emerald-600">{done}</span> : null}
            {toLink.length ? <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} disabled={Boolean(progress)} onClick={linkAll}>Link {plural(toLink.length, 'item', 'items')}</button> : null}
            {toCreate.length && view.groupLinked ? <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} disabled={Boolean(progress)} onClick={createAll}>Make {plural(toCreate.length, 'product', 'products')}</button> : null}
            {toCreate.length && !view.groupLinked ? (
              <>
                <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} disabled>Make {plural(toCreate.length, 'product', 'products')}</button>
                <span className={`text-[11px] font-bold text-amber-600`}>First confirm the stock group: new products take its brand, type and division.</span>
                <button type="button" className={PILL_BUTTON_CLASS}
                  onClick={() => document.getElementById(`tally-group-${groups.findIndex((g) => groupKey(g) === open)}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
                  Go to {spaces(group?.group) || 'the group'}
                </button>
              </>
            ) : null}
            {!toLink.length && !toCreate.length ? <span className={SUBTLE}>Tick the rows to confirm. Every tab counts, not only the one shown.</span> : null}
          </div>
        </div>
      ) : open ? <p className={SUBTLE}>Loading…</p> : null}

      <h3 className={`${SECTION} pt-4`}>Salespeople&apos;s divisions ({gaps.length})</h3>
      <p className={SUBTLE}>
        A dispatch is refused when its products are in a division the salesperson doesn&apos;t have. These salespeople sold such
        products in Tally this year (counted once their items are linked).
      </p>
      {gaps.map((g) => (
        <div key={`${g.user_id}-${g.division_id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/40 px-4 py-2 text-sm">
          <span><b>{g.name}</b> <span className={SUBTLE}>sold {g.division} on {plural(g.lines, 'Tally line', 'Tally lines')}</span></span>
          <button type="button" className={PILL_BUTTON_CLASS} onClick={() => ask(`Give ${g.name} the ${g.division} division?`,
            `${g.name} can then dispatch ${g.division} products. Change it later in Settings → Users & attendance.`,
            () => send('PATCH', { action: 'give_division', userId: g.user_id, divisionId: g.division_id }, `${g.name}: ${g.division} added.`, API).then((json) => { if (json) reload(); }))}>
            Give {g.division}
          </button>
        </div>
      ))}
      {!gaps.length ? <p className={SUBTLE}>No gaps.</p> : null}
    </div>
  );
}
