'use client';

import { useCallback, useEffect, useState } from 'react';
import { Tags } from 'lucide-react';
import { CLASSES, FORM_INPUT_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { SelectField } from '@/components/ui/select';
import { Chip, HEAD_CLASS, LIST_CLASS, RowCheck, SelectBar, rowClass } from './tally-batch';

/**
 * Settings → Tally → Names: what Tally's godowns, series and salesman tags are
 * in the app. Each row starts at its link, or at the app's proposal; nothing
 * counts until a person confirms it, and every confirm asks first.
 */

const API = '/api/stock/tally-sync/admin';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const SECTION = 'text-sm font-semibold text-slate-900 dark:text-slate-100';
const spaces = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const plural = (n, one, many) => `${Number(n).toLocaleString('en-IN')} ${Number(n) === 1 ? one : many}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

// A godown's choice as one select value: 'broken' | 'stock:ID' | 'display:ID' | 'create'.
const godownValue = (x) => (!x ? '' : x.role === 'broken' ? 'broken' : x.create ? 'create' : x.targetId ? `${x.role}:${x.targetId}` : '');
const KINDS = { godown: 'godowns', series: 'series', salesman: 'salesmen' };

export function TallyNames({ ask, send, run }) {
  const [data, setData] = useState(null);
  const [choice, setChoice] = useState({});
  const [sel, setSel] = useState(new Set()); // 'kind|name' ticked
  const [names, setNames] = useState({});
  const [error, setError] = useState('');

  const load = useCallback(() => {
    fetch(`${API}?view=names`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not load Tally names');
        setData(json);
        setChoice({});
        setNames({});
        setSel(new Set());
      })
      .catch((err) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  if (!data) return <div className={CLASSES.card}><p className={SUBTLE}>{error || 'Loading Tally names…'}</p></div>;

  const locationName = (id) => data.locations.find((l) => l.id === Number(id))?.name || `#${id}`;
  const userName = (id) => data.users.find((u) => u.id === Number(id))?.name || `#${id}`;
  const linked = (kind, row) => (kind === 'godown' ? godownValue(row.link) : row.link ? String(row.link.targetId) : '');
  const proposed = (kind, row) => (kind === 'godown' ? godownValue(row.proposal) : row.proposal.targetId ? String(row.proposal.targetId) : '');
  const keyOf = (kind, row) => `${kind}|${row.name}`;
  const valueOf = (kind, row) => choice[keyOf(kind, row)] ?? (linked(kind, row) || proposed(kind, row));
  const createName = (row) => names[row.name] ?? row.proposal.create ?? '';
  // Rows to send: a choice that is not what is linked now.
  const pending = (kind) => data[KINDS[kind]].filter((row) => {
    const v = valueOf(kind, row);
    return v && (v === 'create' ? createName(row).trim() : true) && v !== linked(kind, row);
  });
  const describe = (kind, row) => {
    const v = valueOf(kind, row);
    if (kind === 'godown') {
      if (v === 'broken') return 'broken stock (at the godown of the invoice\'s other lines)';
      if (v === 'create') return `a new godown "${createName(row).trim()}"`;
      const [role, id] = v.split(':');
      return role === 'display' ? `display stock at ${locationName(id)}` : `the godown ${locationName(id)}`;
    }
    return kind === 'series' ? `branch ${locationName(v)}` : userName(v);
  };
  const payload = (kind, row) => {
    const v = valueOf(kind, row);
    if (kind !== 'godown') return { kind, tallyName: row.name, targetId: Number(v) };
    if (v === 'broken') return { kind, tallyName: row.name, role: 'broken' };
    if (v === 'create') return { kind, tallyName: row.name, role: 'stock', create: createName(row).trim() };
    const [role, id] = v.split(':');
    return { kind, tallyName: row.name, role, targetId: Number(id) };
  };
  const ticked = (kind) => pending(kind).filter((r) => sel.has(keyOf(kind, r)));
  const tick = (kind, rows, on) => setSel((s0) => {
    const next = new Set(s0);
    for (const r of rows) { if (on) next.add(keyOf(kind, r)); else next.delete(keyOf(kind, r)); }
    return next;
  });
  const confirm = (kind, one, many) => {
    const rows = ticked(kind);
    const title = rows.length === 1 ? one : many;
    ask(`Confirm ${rows.length} ${title}?`,
      `${rows.slice(0, 12).map((r) => `${spaces(r.name)} → ${describe(kind, r)}`).join('; ')}${rows.length > 12 ? `; and ${rows.length - 12} more` : ''}.`,
      () => run({ title: `Linking ${plural(rows.length, one, many)}`, finish: (n) => `${plural(n, one, many)} linked.`, after: load,
        steps: [{ label: 'Linking', rows, size: 500, url: API, body: (b) => ({ action: 'link_names', links: b.map((r) => payload(kind, r)) }) }] }));
  };
  // Picking a different answer ticks the row.
  const pick = (kind, row) => (e) => { setChoice((c) => ({ ...c, [keyOf(kind, row)]: e.target.value })); tick(kind, [row], true); };
  const status = (kind, row) => {
    const v = valueOf(kind, row);
    if (row.link && v === linked(kind, row)) return <Chip tone="green" title={`${row.link.by || ''} ${day(row.link.at)}`}>Linked</Chip>;
    if (row.link) return <Chip tone="amber">Changed</Chip>;
    if (!v) return <Chip tone="amber">Pick one</Chip>;
    if (kind === 'salesman' && row.proposal.why === 'name' && v === proposed(kind, row)) return <Chip tone="amber">By name only: check</Chip>;
    return v === proposed(kind, row) ? <Chip tone="blue">Proposed</Chip> : <Chip>Your choice</Chip>;
  };
  // One section: a grid of rows (tick · Tally name · what it is in the app), then the select-all bar.
  const section = (kind, rows, detail, select, one, many) => {
    const open = pending(kind);
    const on = ticked(kind);
    const cols = 'grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.3fr)]';
    return (
      <>
        <div className={LIST_CLASS}>
          <div className={`${HEAD_CLASS} ${cols}`}><span /><span>In Tally</span><span>In the app</span></div>
          {rows.map((r) => {
            const k = keyOf(kind, r);
            const can = open.includes(r);
            return (
              <div key={r.name} className={`${rowClass(sel.has(k) && can)} ${cols}`}>
                <RowCheck label={`Select ${spaces(r.name)}`} checked={sel.has(k) && can} disabled={!can} onChange={(v) => tick(kind, [r], v)} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><b className="font-medium" title={r.name}>{spaces(r.name)}</b>{status(kind, r)}</div>
                  <div className={SUBTLE}>{detail(r)}</div>
                </div>
                <div className="col-start-2 flex flex-wrap items-center gap-2 md:col-start-auto">{select(r)}</div>
              </div>
            );
          })}
        </div>
        {open.length ? (
          <SelectBar total={open.length} selected={on.length} label="Select all to confirm" onAll={(v) => tick(kind, open, v)}>
            {on.length ? <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={() => confirm(kind, one, many)}>Confirm {plural(on.length, one, many)}</button> : null}
          </SelectBar>
        ) : null}
      </>
    );
  };
  const stockPlaces = data.locations.filter((l) => l.type === 'warehouse' || l.type === 'yard');
  const showrooms = data.locations.filter((l) => l.type === 'showroom');
  const notStored = data.purchases.filter((t) => t.kind === 'ignore');

  return (
    <div className={CLASSES.card}>
      <h2 className={`${CLASSES.title} flex items-center gap-2`}><Tags className="h-4 w-4" /> Tally names in the app</h2>
      <p className={`mt-1 ${SUBTLE}`}>
        What each Tally godown, series and salesman is in the app. The app proposes; nothing counts until you confirm.
        Tally itself is never changed.
      </p>

      <div className="mt-4 space-y-2">
        <h3 className={SECTION}>Godowns ({data.godowns.length})</h3>
        {data.godowns.length ? section('godown', data.godowns, (r) => plural(r.lines, 'line', 'lines'), (r) => (
          <>
            <SelectField aria-label={`What ${r.name} is`} value={valueOf('godown', r)} className={`${FORM_INPUT_CLASS} min-w-0 flex-1`} onChange={pick('godown', r)}>
              <option value="">Pick…</option>
              {stockPlaces.map((l) => <option key={l.id} value={`stock:${l.id}`}>Godown: {l.name}</option>)}
              {showrooms.map((l) => <option key={l.id} value={`display:${l.id}`}>Display stock at {l.name}</option>)}
              <option value="broken">Broken stock</option>
              <option value="create">New godown…</option>
            </SelectField>
            {valueOf('godown', r) === 'create' ? (
              <input aria-label={`Name of the new godown for ${r.name}`} value={createName(r)} placeholder="Godown name" className={`${FORM_INPUT_CLASS} min-w-0 flex-1`}
                onChange={(e) => { setNames((n) => ({ ...n, [r.name]: e.target.value })); tick('godown', [r], true); }} />
            ) : null}
          </>
        ), 'godown', 'godowns') : <p className={SUBTLE}>No Tally lines with a godown yet.</p>}
      </div>

      <div className="mt-6 space-y-2">
        <h3 className={SECTION}>Series → branch ({data.series.length})</h3>
        <p className={SUBTLE}>Which branch each sale and credit-note series bills from. The invoice list&apos;s branch filter uses it.</p>
        {data.series.length ? section('series', data.series, (r) => `${r.kind === 'credit_note' ? 'Credit notes' : 'Sales'} · ${plural(r.vouchers, 'voucher', 'vouchers')}`, (r) => (
          <SelectField aria-label={`Branch of ${r.name}`} value={valueOf('series', r)} className={`${FORM_INPUT_CLASS} min-w-0 flex-1`} onChange={pick('series', r)}>
            <option value="">Pick…</option>
            {data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </SelectField>
        ), 'series', 'series') : null}
      </div>

      <div className="mt-6 space-y-2">
        <h3 className={SECTION}>Salespeople ({data.salesmen.length})</h3>
        <p className={SUBTLE}>
          The salesman tag on Tally invoices, matched by phone. A linked salesperson sees these invoices as theirs.
        </p>
        {data.salesmen.length ? section('salesman', data.salesmen, (r) => `${plural(r.vouchers, 'invoice', 'invoices')}, last ${day(r.last)}`, (r) => (
          <SelectField aria-label={`Salesperson for ${r.name}`} value={valueOf('salesman', r)} className={`${FORM_INPUT_CLASS} min-w-0 flex-1`} onChange={pick('salesman', r)}>
            <option value="">Pick…</option>
            {data.users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.phone ? ` (${u.phone})` : ''}</option>)}
          </SelectField>
        ), 'salesperson', 'salespeople') : <p className={SUBTLE}>No Tally invoices with a salesman tag yet (old invoices get theirs as their items load).</p>}
      </div>

      {notStored.length ? (
        <div className="mt-6 space-y-2">
          <h3 className={SECTION}>Purchases</h3>
          <p className={SUBTLE}>
            Not stored yet: {notStored.map((t) => spaces(t.name)).join(', ')}. Storing them changes no stock; they are
            kept ready for receiving goods from Tally later. Purchases from before today are not fetched.
          </p>
          <button type="button" className={PILL_BUTTON_CLASS}
            onClick={() => ask(`Store purchases from ${notStored.length} series?`,
              `The Tally PC starts sending new purchases from ${notStored.map((t) => spaces(t.name)).join(', ')}. They are stored and checked like sales; stock does not change.`,
              () => send('PATCH', { action: 'store_purchases', ids: notStored.map((t) => t.id) }, 'Purchases will be stored.').then((json) => { if (json) load(); }))}>
            Store purchases
          </button>
        </div>
      ) : null}
    </div>
  );
}
