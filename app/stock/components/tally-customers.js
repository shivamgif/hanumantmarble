'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, Unlink } from 'lucide-react';
import { CLASSES, FORM_INPUT_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS, tabButtonClass } from '../lib/stock-utils';
import { SelectField } from '@/components/ui/select';
import { tidyParty } from '@/lib/tally-display.mjs';
import { TabTrack } from './tab-track';
import { Chip, HEAD_CLASS, LIST_CLASS, RowCheck, SelectBar, rowClass } from './tally-batch';

/**
 * Tally → Customers: which app customer each Tally party is. Each
 * party starts at its link or the app's proposal (match, check, pick, new).
 * Nothing is linked, made or filled in until confirmed.
 */

const API = '/api/stock/tally-sync/customers';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const SECTION = 'text-sm font-semibold text-slate-900 dark:text-slate-100';
const spaces = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const plural = (n, one, many) => `${Number(n).toLocaleString('en-IN')} ${Number(n) === 1 ? one : many}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const PAGE = 100;
// Links are two queries a batch; a new customer about five.
const LINK_BATCH = 500;
const MAKE_BATCH = 50;
const STATES = [['check', 'To check'], ['pick', 'To pick'], ['create', 'New'], ['match', 'Matches'], ['linked', 'Linked']];
const STATE_CHIP = { check: ['amber', 'Check'], pick: ['amber', 'Pick'], create: ['blue', 'New'], match: ['green', 'Match'], linked: ['green', 'Linked'] };
const STATE_NOTE = {
  check: 'Its dispatches were all for one app customer, but the names differ: look before linking.',
  pick: 'Its dispatches (or its phone) name several app customers. The one with the most dispatches is picked.',
  create: 'No app customer has this name and phone: a new one is made from Tally.',
  match: 'One app customer: from its dispatches, or the same name and phone.',
  linked: 'Already confirmed.',
};
const COLS = 'grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.3fr)]';
const SEARCH_CLASS = `${FORM_INPUT_CLASS} pl-9`;
const label = (c) => [c.name, c.phone].filter(Boolean).join(' · ');
const FILL_WORDS = { phone: 'phone', gstin: 'GSTIN', address: 'address' };

// The person's answer for one party: { to: 'customer', id } or { to: 'create', name, phone }, and whether it is ticked.
function startChoice(row) {
  if (row.link) return { to: 'customer', id: row.link.targetId, on: false };
  const p = row.proposal;
  if (p.state === 'create') return { to: 'create', name: row.create.name, phone: row.create.phone, on: true };
  return { to: 'customer', id: p.id, on: p.state === 'match' };
}

// aim: the Tally party to open at.
export function TallyCustomers({ ask, send, run, aim = null }) {
  const aimed = useRef(aim); // until the person searches or changes tab
  const seeRow = useCallback((el) => { if (aimed.current) el?.scrollIntoView({ block: 'center' }); }, []);
  const [note, setNote] = useState('');
  const [state, setState] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [choice, setChoice] = useState({});
  const [typed, setTyped] = useState({});
  const [find, setFind] = useState(spaces(aim));
  const [shown, setShown] = useState(PAGE);

  const load = useCallback((want) => {
    setError('');
    const party = aimed.current;
    fetch(`${API}?${party ? `ledger=${encodeURIComponent(party)}` : `state=${want || 'match'}`}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not load Tally customers');
        const hit = party ? json.rows.find((r) => r.ledger === party) : null;
        if (party && !hit) {
          aimed.current = null;
          setFind('');
          setNote(`${spaces(party)} has nothing to link to yet. Pick its customer on the Load sheet.`);
          load(null);
          return;
        }
        // First open: start at the first tab with work.
        const first = hit ? json.state : want || STATES.find(([s]) => s !== 'match' && json.counts[s])?.[0] || 'match';
        if (!hit && first !== (want || 'match')) { load(first); return; }
        setState(first);
        // Aimed at one party: it comes first and only it can start ticked, so linking it links nothing unseen.
        setData(hit ? { ...json, rows: [hit, ...json.rows.filter((r) => r !== hit)] } : json);
        setChoice(Object.fromEntries(json.rows.map((r) => { const c = startChoice(r); return [r.ledger, hit && r !== hit ? { ...c, on: false } : c]; })));
        setTyped({});
        setShown(PAGE);
      })
      .catch((err) => setError(err.message));
  }, []);
  useEffect(() => { load(null); }, [load]);

  const people = useMemo(() => new Map((data?.customers || []).map((c) => [c.id, c])), [data]);
  const byLabel = useMemo(() => new Map((data?.customers || []).map((c) => [label(c), c.id])), [data]);

  if (!data) return <div className={CLASSES.card}><p className={error ? 'text-xs font-medium text-rose-700 dark:text-rose-400' : SUBTLE}>{error || 'Loading Tally customers…'}</p></div>;

  const rows = data.rows;
  const set = (ledger, patch) => setChoice((c) => ({ ...c, [ledger]: { ...c[ledger], ...patch } }));
  const ready = (c) => (c.to === 'customer' ? Boolean(c.id) : spaces(c.name).length >= 2 && Boolean(c.phone));
  const tickable = (r) => { const c = choice[r.ledger]; return Boolean(c) && ready(c) && !(r.link && c.to === 'customer' && c.id === r.link.targetId); };
  const changed = (r) => tickable(r) && choice[r.ledger].on;
  const toLink = rows.filter((r) => changed(r) && choice[r.ledger].to === 'customer');
  const toMake = rows.filter((r) => changed(r) && choice[r.ledger].to === 'create');
  const fillsOf = (r) => (r.link || choice[r.ledger]?.id !== (r.proposal?.id ?? null) ? null : r.fills);
  const filling = toLink.filter((r) => Object.keys(fillsOf(r) || {}).length).length;

  const list = (picked, describe) => `${picked.slice(0, 10).map((r) => `${spaces(r.ledger)} → ${describe(r)}`).join('; ')}${picked.length > 10 ? `; and ${picked.length - 10} more` : ''}.`;
  const go = () => {
    const parts = [toLink.length ? `link ${plural(toLink.length, 'customer', 'customers')}` : '', toMake.length ? `make ${plural(toMake.length, 'customer', 'customers')}` : ''].filter(Boolean);
    const total = toLink.length + toMake.length;
    ask(`${parts.join(' and ').replace(/^./, (c) => c.toUpperCase())}?`,
      [
        toLink.length ? `Link: ${list(toLink, (r) => label(people.get(choice[r.ledger].id) || { name: '?' }))}` : '',
        toLink.length ? `An app customer's empty phone, GSTIN or address is filled from Tally${filling ? ` (about ${plural(filling, 'customer', 'customers')})` : ''}; nothing already there is changed.` : '',
        toMake.length ? `Make: ${list(toMake, (r) => label(choice[r.ledger]))} Each gets its GSTIN and address from its latest Tally invoice. A customer the app already has with that name and phone is linked instead of made again.` : '',
      ].filter(Boolean).join(' '),
      () => run({
        title: parts.length === 2 ? 'Linking and making customers' : toLink.length ? 'Linking customers' : 'Making customers',
        finish: (n) => (n === total ? `${plural(n, 'Tally customer', 'Tally customers')} done.` : `${plural(n, 'customer', 'customers')} of ${total.toLocaleString('en-IN')} done.`),
        after: () => load(state),
        steps: [
          toLink.length ? { label: 'Linking', rows: toLink, size: LINK_BATCH, url: API,
            body: (b) => ({ action: 'link_parties', rows: b.map((r) => ({ ledger: r.ledger, customerId: choice[r.ledger].id })) }) } : null,
          toMake.length ? { label: 'Making customers', rows: toMake, size: MAKE_BATCH, url: API,
            body: (b) => ({ action: 'make_parties', rows: b.map((r) => ({ ledger: r.ledger, name: spaces(choice[r.ledger].name), phone: choice[r.ledger].phone })) }) } : null,
        ].filter(Boolean),
      }));
  };

  const unlink = (r) => ask(`Unlink ${spaces(r.ledger)}?`,
    `It goes back to the lists to decide again. The app customer stays as it is, with anything filled in from Tally.`,
    () => send('PATCH', { action: 'unlink_party', ledger: r.ledger }, `${spaces(r.ledger)} unlinked.`, API).then((json) => { if (json) load(state); }));

  const q = spaces(find).toUpperCase();
  const visible = rows.filter((r) => !q || `${spaces(r.ledger)} ${r.phones.join(' ')}`.toUpperCase().includes(q));
  const page = visible.slice(0, shown);
  const selectable = visible.filter(tickable);
  const unready = visible.filter((r) => !tickable(r) && !r.link);
  const tickAll = (on) => setChoice((c) => { const next = { ...c }; for (const r of selectable) next[r.ledger] = { ...next[r.ledger], on }; return next; });
  const actionLabel = [toLink.length ? `Link ${plural(toLink.length, 'customer', 'customers')}` : '', toMake.length ? `Make ${plural(toMake.length, 'customer', 'customers')}` : ''].filter(Boolean).join(' · ');

  const rowView = (r) => {
    const c = choice[r.ledger] || {};
    const p = r.proposal;
    const candidates = r.link ? [r.link.targetId] : p?.ids ?? (p?.id ? [p.id] : []);
    const value = c.to === 'create' ? 'create' : c.id && candidates.includes(c.id) ? String(c.id) : c.id || typed[r.ledger] != null ? 'other' : '';
    const [tone, word] = STATE_CHIP[r.link ? 'linked' : p.state];
    const { name, locality } = tidyParty(r.ledger);
    const fills = fillsOf(r);
    return (
      <div key={r.ledger} ref={r.ledger === aim ? seeRow : null} className={`${rowClass(changed(r))} ${COLS}`}>
        {r.link ? <span /> : <RowCheck label={`Include ${spaces(r.ledger)}`} checked={c.on} disabled={!tickable(r)} onChange={(on) => set(r.ledger, { on })} />}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <b className="font-medium" title={r.ledger}>{name}</b>
            {locality ? <span className={SUBTLE}>{locality}</span> : null}
            <Chip tone={tone}>{word}</Chip>
          </div>
          <div className={SUBTLE}>
            {plural(r.invoices, 'invoice', 'invoices')} · last {day(r.lastDate)}
            {r.phones.length ? ` · ${r.phones.slice(0, 3).join(', ')}` : ' · no phone yet'}
            {r.link ? ` · linked${r.link.by ? ` by ${r.link.by}` : ''} ${day(r.link.at)}` : ''}
          </div>
          {p?.why === 'dispatch' ? <div className={SUBTLE}>From the dispatches linked to its invoices</div> : null}
          {p?.samePhone?.length ? <div className="text-xs font-medium text-amber-700 dark:text-amber-400">Same phone as {p.samePhone.slice(0, 2).join(' · ')}{p.samePhone.length > 2 ? ` +${p.samePhone.length - 2}` : ''}: a different name, so a different customer</div> : null}
        </div>
        <div className="col-start-2 min-w-0 space-y-2 md:col-start-auto">
          {r.link ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{label(people.get(r.link.targetId) || { name: `#${r.link.targetId}` })}</span>
              <button type="button" className={PILL_BUTTON_CLASS} onClick={() => unlink(r)}><Unlink /> Unlink</button>
            </div>
          ) : (
            <>
              <SelectField aria-label={`App customer for ${spaces(r.ledger)}`} value={value} className={FORM_INPUT_CLASS}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === 'create') set(r.ledger, { to: 'create', name: c.name ?? r.create.name, phone: c.phone ?? r.create.phone, on: Boolean(r.phones.length) });
                  else if (v === 'other') { set(r.ledger, { to: 'customer', id: null, on: false }); setTyped((t) => ({ ...t, [r.ledger]: '' })); }
                  else set(r.ledger, { to: 'customer', id: v ? Number(v) : null, on: Boolean(v) });
                }}>
                <option value="">Pick…</option>
                {candidates.map((id) => <option key={id} value={id}>{label(people.get(id) || { name: `#${id}` })}</option>)}
                <option value="other">Another app customer…</option>
                {r.phones.length ? <option value="create">Make a new customer</option> : null}
              </SelectField>
              {value === 'other' ? (
                <input aria-label={`Find the app customer for ${spaces(r.ledger)}`} list="tally-customers-list" placeholder="Type a name or phone"
                  value={typed[r.ledger] ?? (c.id ? label(people.get(c.id) || { name: '' }) : '')} className={FORM_INPUT_CLASS}
                  onChange={(e) => { const id = byLabel.get(e.target.value) ?? null; setTyped((t) => ({ ...t, [r.ledger]: e.target.value })); set(r.ledger, { to: 'customer', id, on: Boolean(id) }); }} />
              ) : null}
              {c.to === 'create' ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_9rem]">
                  <input aria-label={`New customer name for ${spaces(r.ledger)}`} value={c.name ?? ''} className={FORM_INPUT_CLASS} onChange={(e) => set(r.ledger, { name: e.target.value })} />
                  <SelectField aria-label="Phone" value={c.phone ?? ''} className={FORM_INPUT_CLASS} onChange={(e) => set(r.ledger, { phone: e.target.value })}>
                    {r.phones.map((ph) => <option key={ph} value={ph}>{ph}</option>)}
                  </SelectField>
                  {r.create.address || r.create.gstin ? <span className={`${SUBTLE} sm:col-span-2`}>{[r.create.gstin, r.create.address].filter(Boolean).join(' · ')}</span> : null}
                </div>
              ) : null}
              {fills && Object.keys(fills).length ? <Chip tone="blue" title={Object.values(fills).join('\n')}>Fills {Object.keys(fills).map((k) => FILL_WORDS[k]).join(', ')} from Tally</Chip> : null}
            </>
          )}
        </div>
      </div>
    );
  };

  const waiting = data.waiting;
  return (
    <div className={`${CLASSES.card} mt-2 space-y-4`}>
      <div className="space-y-1">
        <h3 className={SECTION}>Customers</h3>
        <p className={SUBTLE}>
          Which app customer each Tally party is. Tick the rows (or select all), then link or make them together. Linking fills
          only an app customer&apos;s empty phone, GSTIN and address; new customers are made only for parties with a phone on their
          invoices and a sale in the last 12 months.
        </p>
        {note ? <p role="status" className="text-xs font-medium text-amber-700 dark:text-amber-400">{note}</p> : null}
        {data.counts.waiting ? (
          <p className={SUBTLE}>
            {plural(data.counts.waiting, 'party waits', 'parties wait')}: {plural(waiting['no-phone'], 'has', 'have')} no phone on the invoices
            loaded so far (older invoices are still coming from the Tally PC){waiting.old ? `, ${plural(waiting.old, 'has', 'have')} no sale in the last 12 months` : ''}{waiting['other-godowns'] ? `, ${plural(waiting['other-godowns'], 'bought', 'bought')} only at godowns where trucks don't load in the app (no app customer needed)` : ''}.
          </p>
        ) : null}
      </div>
      <TabTrack role="tablist" aria-label="Customer states">
        {STATES.map(([s, title]) => (
          <button key={s} type="button" role="tab" aria-selected={state === s} disabled={!data.counts[s]} className={`${tabButtonClass(state === s)} disabled:opacity-40`}
            onClick={() => { aimed.current = null; setNote(''); setData(null); setFind(''); load(s); }}>
            {title}
            <span className="rounded-full bg-muted px-2 text-[11px] font-semibold tabular-nums text-slate-600 dark:text-slate-300">{data.counts[s].toLocaleString('en-IN')}</span>
          </button>
        ))}
      </TabTrack>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={SUBTLE}>{STATE_NOTE[state]}</p>
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input aria-label="Find a customer" placeholder="Find a name or phone" value={find} onChange={(e) => { aimed.current = null; setFind(e.target.value); setShown(PAGE); }} className={SEARCH_CLASS} />
        </div>
      </div>
      <div className={LIST_CLASS}>
        <div className={`${HEAD_CLASS} ${COLS}`}><span /><span>Tally customer</span><span>App customer</span></div>
        {page.map(rowView)}
        {!page.length ? <p className={`px-4 py-6 text-center ${SUBTLE}`}>No customers{q ? ` with "${spaces(find)}"` : ''} here.</p> : null}
      </div>
      {visible.length > shown ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, visible.length - shown)} more of {(visible.length - shown).toLocaleString('en-IN')}</button> : null}
      <datalist id="tally-customers-list">{data.customers.map((c) => <option key={c.id} value={label(c)} />)}</datalist>
      {state !== 'linked' ? (
        <SelectBar total={selectable.length} selected={selectable.filter((r) => choice[r.ledger]?.on).length}
          label={q ? 'Select all found' : 'Select all here'} onAll={tickAll}
          note={unready.length ? `${plural(unready.length, 'row needs', 'rows need')} an answer first` : null}>
          {actionLabel ? <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={go}>{actionLabel}</button> : null}
        </SelectBar>
      ) : null}
    </div>
  );
}

const MERGE_BATCH = 20;
const MERGE_COLS = 'grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)]';
const who = (c) => `${label(c)} (${plural(c.dispatches, 'dispatch', 'dispatches')})`;

/**
 * Below the customer lists: the numbers on linked parties' invoices that can
 * join their customers, and parties with several app entries under their name
 * to merge into one. Nothing changes until confirmed.
 */
export function TallyCustomerExtras({ ask, send, run }) {
  const [numbers, setNumbers] = useState(null);
  const [dups, setDups] = useState(null);
  const [off, setOff] = useState(new Set()); // merge rows a person unticked
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    const get = (view) => fetch(`${API}?view=${view}`, { cache: 'no-store' }).then(async (res) => {
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load');
      return json;
    });
    Promise.all([get('numbers'), get('duplicates')])
      .then(([n, d]) => { setNumbers(n); setDups(d); setOff(new Set()); })
      .catch((err) => setError(err.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!numbers || !dups) return error ? <p className="mt-4 text-xs font-medium text-rose-700 dark:text-rose-400">{error}</p> : null;

  const { toAdd, shared } = numbers;
  const addNumbers = () => ask(`Add ${plural(toAdd.numbers, 'number', 'numbers')} to ${plural(toAdd.customers, 'customer', 'customers')}?`,
    'Each linked customer gets the other numbers on its Tally party\'s invoices, so the forms find it by any of them. Its main phone stays as it is, and nothing is removed. Numbers on more than one party, and our staff\'s numbers, are left out.',
    () => send('PATCH', { action: 'add_party_phones' }, 'Numbers added.', API).then((json) => { if (json) load(); }));

  const picked = dups.groups.filter((g) => !off.has(g.ledger));
  const entries = picked.reduce((n, g) => n + g.merge.length, 0);
  const merge = () => ask(`Merge ${plural(entries, 'entry', 'entries')} into ${plural(picked.length, 'customer', 'customers')}?`,
    `${picked.slice(0, 8).map((g) => `${spaces(g.ledger)}: ${g.merge.map(label).join(', ')} → ${label(g.keep)}`).join('; ')}${picked.length > 8 ? `; and ${picked.length - 8} more` : ''}. `
      + 'Their dispatches, invoices and orders move to the kept customer, which gets their numbers and any details it lacks, and is linked to the Tally party. The merged entries are deleted; the audit log keeps them, for an undo.',
    () => run({
      title: 'Merging customers',
      finish: (n) => `${plural(n, 'party', 'parties')} merged.`,
      after: load,
      steps: [{ label: 'Merging', rows: picked, size: MERGE_BATCH, url: API, body: (b) => ({ action: 'merge_parties', ledgers: b.map((g) => g.ledger) }) }],
    }));

  return (
    <>
      <div className={`${CLASSES.card} mt-4 space-y-3`}>
        <h3 className={SECTION}>Numbers from Tally</h3>
        <p className={SUBTLE}>
          {toAdd.numbers
            ? `${plural(toAdd.numbers, 'number', 'numbers')} on linked parties' invoices ${toAdd.numbers === 1 ? 'is' : 'are'} not on ${toAdd.customers === 1 ? 'its customer' : 'their customers'} yet (${plural(toAdd.customers, 'customer', 'customers')}). New invoices add theirs as they arrive.`
            : 'Every linked customer has the numbers on its Tally invoices. New invoices add theirs as they arrive.'}
        </p>
        {toAdd.numbers ? <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={addNumbers}>Add {plural(toAdd.numbers, 'number', 'numbers')}</button> : null}
        {shared.length ? (
          <details>
            <summary className={`cursor-pointer ${SUBTLE}`}>{plural(shared.length, 'number is', 'numbers are')} on more than one Tally party, so {shared.length === 1 ? 'it stays' : 'they stay'} off every customer</summary>
            <div className={`mt-2 max-h-80 overflow-y-auto ${LIST_CLASS}`}>
              {shared.map((s) => (
                <div key={s.phone} className={`${rowClass(false)} grid-cols-[8rem_minmax(0,1fr)] text-xs`}>
                  <span className="tabular-nums">{s.phone}{s.staff ? <Chip tone="amber">Staff</Chip> : null}</span>
                  <span className="min-w-0">{s.ledgers.map(spaces).join(' · ')}</span>
                </div>
              ))}
            </div>
          </details>
        ) : null}
      </div>
      <div className={`${CLASSES.card} mt-4 space-y-3`}>
        <h3 className={SECTION}>Same customer, several entries ({dups.groups.length.toLocaleString('en-IN')})</h3>
        <p className={SUBTLE}>
          One Tally party is one customer. These parties have more than one app entry with their name (other phones or
          spellings); each row merges them into the kept one. Entries under other names stay apart: they may be a contractor&apos;s clients.
          {dups.skipped ? ` ${plural(dups.skipped, 'party is', 'parties are')} left out because an entry also belongs to another party.` : ''}
        </p>
        {dups.groups.length ? (
          <>
            <div className={`max-h-[32rem] overflow-y-auto ${LIST_CLASS}`}>
              <div className={`${HEAD_CLASS} ${MERGE_COLS}`}><span /><span>Tally party</span><span>Keep</span><span>Merge into it</span></div>
              {dups.groups.map((g) => (
                <label key={g.ledger} className={`${rowClass(!off.has(g.ledger))} cursor-pointer ${MERGE_COLS} text-xs`}>
                  <RowCheck label={`Merge ${spaces(g.ledger)}`} checked={!off.has(g.ledger)}
                    onChange={(on) => setOff((o) => { const next = new Set(o); if (on) next.delete(g.ledger); else next.add(g.ledger); return next; })} />
                  <span className="min-w-0 font-medium">{spaces(g.ledger)}</span>
                  <span className="col-start-2 min-w-0 md:col-start-auto">{who(g.keep)}</span>
                  <span className="col-start-2 min-w-0 text-slate-500 md:col-start-auto">{g.merge.map(who).join(', ')}</span>
                </label>
              ))}
            </div>
            <SelectBar total={dups.groups.length} selected={picked.length} onAll={(on) => setOff(on ? new Set() : new Set(dups.groups.map((g) => g.ledger)))}>
              {picked.length ? <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={merge}>Merge {plural(picked.length, 'party', 'parties')}</button> : null}
            </SelectBar>
          </>
        ) : null}
      </div>
    </>
  );
}
