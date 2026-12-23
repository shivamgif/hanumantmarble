'use client';

import { Loading } from '@/components/ui/flower';
import { toast } from '@/app/stock/components/stock-toast';
import { useCallback, useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import { CLASSES, FORM_INPUT_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS, tabButtonClass, SEGMENT_TRACK_CLASS, segmentClass } from '../lib/stock-utils';
import { SelectField } from '@/components/ui/select';
import { parseWordList, unitKind } from '@/lib/tally-products.mjs';
import { TallyDivisionGaps, TallyItems } from './tally-items';
import { TabTrack } from './tab-track';
import { TallyTwins } from './tally-twins';
import { Chip, HEAD_CLASS, LIST_CLASS, RowCheck, SelectBar, rowClass } from './tally-batch';
import { formatDay as day } from '@/lib/dates.mjs';
import { tr } from '@/lib/translations';

/**
 * Tally → Tally products: spelling fixes for the words in Tally's
 * item names, what each Tally stock group is in the app (brand, type,
 * division), then each item's product (tally-items.js). The app proposes;
 * nothing is saved until a person confirms.
 */

const API = '/api/stock/tally-sync/products';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const SECTION = 'text-sm font-semibold text-slate-900 dark:text-slate-100';
const spaces = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const plural = (n, one, many) => `${Number(n).toLocaleString('en-IN')} ${Number(n) === 1 ? one : many}`;
const PAGE = 40;
const FIELDS = [['brand', 'brands', 'Brand'], ['type', 'types', 'Type'], ['division', 'divisions', 'Division']];

// A brand/type/division choice as a select value: 'id:5' or 'new'.
const fromProposal = (p) => (p?.id ? `id:${p.id}` : p?.create ? 'new' : '');
const asChoice = (value, name) => (value.startsWith('id:') ? { id: Number(value.slice(3)) } : { create: name.trim() });

const toggled = (set, keys, on) => { const next = new Set(set); for (const k of keys) { if (on) next.add(k); else next.delete(k); } return next; };

export function TallyProducts({ ask, send, run, startAt = null, aim = null }) {
  const [wsel, setWsel] = useState(new Set()); // spelling words ticked
  const [gsel, setGsel] = useState(new Set()); // stock groups ticked
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [words, setWords] = useState({}); // WORD → { fix } | { keep: true }
  const [edits, setEdits] = useState({}); // WORD → typed correction
  const [shown, setShown] = useState(PAGE);
  const [choice, setChoice] = useState({}); // 'group\tunit|field' → value
  const [newNames, setNewNames] = useState({}); // same key → typed name
  const [pasted, setPasted] = useState('');

  // After a save only that part's own unsaved marks are cleared; the others keep theirs.
  const load = useCallback((done, savedGroups = []) => {
    setError('');
    fetch(API, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || tr('Could not load Tally products'));
        setData(json);
        if (!done || done === 'words') { setWords({}); setEdits({}); setPasted(''); setWsel(new Set()); }
        if (done === 'groups') {
          const committed = new Set(savedGroups);
          const clearSaved = (values) => Object.fromEntries(Object.entries(values).filter(([k]) => !committed.has(k.slice(0, k.lastIndexOf('|')))));
          setChoice(clearSaved);
          setNewNames(clearSaved);
          setGsel((old) => toggled(old, committed, false));
        }
      })
      .catch((err) => setError(err.message));
  }, []);
  useEffect(() => load(), [load]);
  const [part, setPart] = useState(() => (aim ? 'items' : typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('part') ?? startAt));
  // Missing group from the Items part: over to Groups, at that group.
  const goToGroup = useCallback((key) => {
    setPart('groups');
    requestAnimationFrame(() => document.getElementById(`tally-group-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }, []);

  if (!data) return error ? <div className={CLASSES.card}><p className="text-xs font-medium text-rose-700 dark:text-rose-400">{error}</p></div> : <Loading className="h-64" />;

  // ---- Spelling ----
  const fixOf = (w) => (edits[w.word] ?? w.fix);
  const decidedWords = Object.entries(words);
  const saveWords = () => {
    const rows = decidedWords.map(([word, d]) => ({ word, fix: d.keep ? null : d.fix }));
    ask(tr`Save ${plural(rows.length, tr('word'), tr('words'))}?`,
      tr`${rows.slice(0, 15).map((r) => (r.fix ? `${r.word} → ${r.fix}` : tr`${r.word} is right`)).join('; ')}${rows.length > 15 ? tr`; and ${rows.length - 15} more` : ''}. Fixes apply to every product name the app makes from Tally, now and later.`,
      () => run({ title: tr`Saving ${plural(rows.length, tr('word'), tr('words'))}`, finish: (n) => tr`${plural(n, tr('word'), tr('words'))} saved.`, after: () => load('words'),
        steps: [{ label: tr('Saving'), rows, size: 500, url: API, body: (b) => ({ action: 'fix_words', words: b }) }] }));
  };
  // Marks every ticked word at once: with its correction, or as right as it is.
  const markTicked = (keep) => {
    setWords((m) => {
      const next = { ...m };
      for (const w of data.words) {
        if (!wsel.has(w.word)) continue;
        const fix = fixOf(w).trim();
        if (keep) next[w.word] = { keep: true };
        else if (fix && fix !== w.word) next[w.word] = { fix };
      }
      return next;
    });
    setWsel(new Set());
  };
  // A pasted list only marks the words; Save (with its confirm step) stores them.
  const markPasted = () => {
    const { words: list, bad } = parseWordList(pasted);
    setWords((m) => {
      const next = { ...m };
      for (const [word, fix] of list) next[word] = fix ? { fix } : { keep: true };
      return next;
    });
    setEdits((m) => ({ ...m, ...Object.fromEntries([...list].filter(([, fix]) => fix)) }));
    const listed = new Set(data.words.map((w) => w.word));
    const other = [...list.keys()].filter((w) => !listed.has(w)).length;
    toast({ type: bad.length ? 'warning' : 'success', message: [
      tr`${plural(list.size, tr('word'), tr('words'))} marked`,
      other ? tr`${other} of them not on the list (saved too)` : '',
      bad.length ? tr`${plural(bad.length, tr('line'), tr('lines'))} not understood: ${bad.slice(0, 3).join(' · ')}${bad.length > 3 ? ' …' : ''}` : '',
    ].filter(Boolean).join('; ') + tr('. Check, then Save.') });
  };
  const mark = (w, decision) => setWords((m) => {
    const next = { ...m };
    if (!decision || (m[w.word] && JSON.stringify(m[w.word]) === JSON.stringify(decision))) delete next[w.word];
    else next[w.word] = decision;
    return next;
  });

  // ---- Groups ----
  const gKey = (g) => `${g.group}\t${g.unit}`;
  const linkedValue = (g, field) => (g.link ? `id:${g.link[`${field}Id`]}` : '');
  const valueOf = (g, field) => choice[`${gKey(g)}|${field}`] ?? (linkedValue(g, field) || fromProposal(g.proposal[field]));
  const newNameOf = (g, field) => newNames[`${gKey(g)}|${field}`] ?? g.proposal[field]?.create ?? '';
  const ready = (g) => FIELDS.every(([f]) => { const v = valueOf(g, f); return v.startsWith('id:') || (v === 'new' && newNameOf(g, f).trim().length >= 2); });
  const changed = (g) => !g.link || FIELDS.some(([f]) => valueOf(g, f) !== linkedValue(g, f));
  const pendingGroups = data.groups.filter((g) => ready(g) && changed(g));
  const nameOf = (g, field, list) => {
    const v = valueOf(g, field);
    return v === 'new' ? tr`new "${newNameOf(g, field).trim()}"` : data[list].find((r) => `id:${r.id}` === v)?.name ?? '?';
  };
  const label = (g) => `${spaces(g.group) || tr('No group')} (${g.unit || tr('no unit')})`;
  const tickedGroups = pendingGroups.filter((g) => gsel.has(gKey(g)));
  const saveGroups = () => {
    const rows = tickedGroups;
    ask(tr`Confirm ${plural(rows.length, tr('stock group'), tr('stock groups'))}?`,
      `${rows.slice(0, 10).map((g) => `${label(g)} → ${FIELDS.map(([f, list]) => nameOf(g, f, list)).join(' · ')}`).join('; ')}${rows.length > 10 ? tr`; and ${rows.length - 10} more` : ''}.`,
      () => run({ title: tr`Confirming ${plural(rows.length, tr('stock group'), tr('stock groups'))}`, finish: (n) => tr`${plural(n, tr('group'), tr('groups'))} linked.`, after: (sent) => load('groups', rows.slice(0, sent).map(gKey)),
        steps: [{ label: tr('Confirming'), rows, size: 50, url: API, body: (b) => ({
          action: 'link_groups',
          groups: b.map((g) => ({ group: g.group, unit: g.unit, ...Object.fromEntries(FIELDS.map(([f]) => [f, asChoice(valueOf(g, f), newNameOf(g, f))])) })),
        }) }] }));
  };
  const groupStatus = (g) => {
    if (g.link && !changed(g)) return <Chip tone="green" title={`${g.link.by || ''} ${day(g.link.at)}`}>{tr('Linked')}</Chip>;
    if (!ready(g)) return <Chip tone="amber">{tr('Pick all three')}</Chip>;
    if (g.link) return <Chip tone="amber">{tr('Changed')}</Chip>;
    return <Chip tone="blue">{tr('Proposed')}</Chip>;
  };
  const WORD_COLS = 'grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,1.3fr)_minmax(0,1fr)_auto]';
  const GROUP_COLS = 'grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,1.4fr)_repeat(3,minmax(0,1fr))]';
  const shownWords = data.words.slice(0, shown);

  // Five separate jobs, one shown at a time; each keeps its unsaved work while another is open.
  const itemsToDo = data.groups.reduce((n, g) => n + ['check', 'pick', 'create', 'match'].reduce((m, k) => m + (g.products?.[k] || 0), 0), 0);
  const parts = [
    ['spelling', tr('Spelling'), data.words.length],
    ['groups', tr('Stock groups'), data.groups.filter((g) => !g.link).length],
    ['items', tr('Products'), itemsToDo],
    ['twins', tr('Duplicates'), null],
    ['divisions', tr('Divisions'), data.gaps.length],
  ];
  // Opens on the first job with work, in the order they are best done.
  const current = parts.some(([k]) => k === part) ? part : (parts.slice(0, 3).find(([, , n]) => n)?.[0] ?? 'items');

  return (
    <div className={CLASSES.card}>
      <h2 className={`${CLASSES.title} flex items-center gap-2`}><Package className="h-4 w-4" />{tr(' Tally products')}</h2>
      <p className={`mt-1 ${SUBTLE}`}>
        {tr("Before Tally's items become app products: fix the spelling in their names, and say what each Tally stock group is. Tally itself is never changed.")}
      </p>
      {error ? <p role="alert" className="text-sm text-rose-700">{error} <button type="button" className={PILL_BUTTON_CLASS} onClick={() => load('retry')}>{tr('Retry')}</button></p> : null}
      <div className="mt-4"><TabTrack role="tablist" aria-label={tr('Tally product jobs')}>
        {parts.map(([key, title, n]) => (
          <button key={key} type="button" role="tab" aria-selected={current === key} onClick={() => setPart(key)} className={tabButtonClass(current === key)}>
            {title}
            {n ? <span className="rounded-full bg-muted px-2 text-[11px] font-semibold tabular-nums text-amber-700 dark:text-amber-400">{n.toLocaleString('en-IN')}</span> : null}
          </button>
        ))}
      </TabTrack></div>

      <div className="mt-4 space-y-2" hidden={current !== 'spelling'}>
        <h3 className={SECTION}>{tr`Spelling (${data.words.length} to look at)`}</h3>
        <p className={SUBTLE}>
          {tr('Words that look like a slip of a more common word. Many are real design names: keep those as they are. A word with a digit (a product code) is never changed.')}
        </p>
        {data.words.length ? (
          <div className={LIST_CLASS}>
            <div className={`${HEAD_CLASS} ${WORD_COLS}`}><span /><span>{tr('Word in Tally')}</span><span>{tr('Correction')}</span><span>{tr('Decision')}</span></div>
            {shownWords.map((w) => {
              const d = words[w.word];
              return (
                <div key={w.word} className={`${rowClass(wsel.has(w.word))} ${WORD_COLS}`}>
                  <RowCheck label={tr`Select ${w.word}`} checked={wsel.has(w.word)} onChange={(on) => setWsel((x) => toggled(x, [w.word], on))} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="font-semibold tracking-wide">{w.word}</b>
                      <span className={SUBTLE}>{tr`in ${plural(w.uses, tr('name'), tr('names'))}`}</span>
                      {d ? <Chip tone={d.keep ? 'grey' : 'green'}>{d.keep ? tr('Right as it is') : `→ ${d.fix}`}</Chip> : null}
                    </div>
                    {w.example ? <div className={`truncate ${SUBTLE}`} title={w.example}>e.g. {spaces(w.example)}</div> : null}
                  </div>
                  <div className="col-start-2 flex items-center gap-2 md:col-start-auto">
                    <input aria-label={tr`Correction for ${w.word}`} value={fixOf(w)} className={`${FORM_INPUT_CLASS} min-w-0 flex-1 uppercase`}
                      onChange={(e) => {
                        const fix = e.target.value.toUpperCase();
                        setEdits((m) => ({ ...m, [w.word]: fix }));
                        if (d && !d.keep) setWords((m) => ({ ...m, [w.word]: { fix } }));
                      }} />
                    <span className={`whitespace-nowrap ${SUBTLE}`} title={tr('How many Tally names already spell it this way')}>{tr`already in ${plural(w.fixUses, tr('name'), tr('names'))}`}</span>
                  </div>
                  <div className={`${SEGMENT_TRACK_CLASS} col-start-2 w-fit md:col-start-auto`} role="group" aria-label={tr`Decision for ${w.word}`}>
                    <button type="button" aria-pressed={!!d && !d.keep} disabled={!fixOf(w).trim() || fixOf(w).trim() === w.word}
                      className={segmentClass(d && !d.keep)} onClick={() => mark(w, { fix: fixOf(w).trim() })}>{tr('Fix')}</button>
                    <button type="button" aria-pressed={!!d?.keep} className={segmentClass(d?.keep)} onClick={() => mark(w, { keep: true })}>{tr('Right as it is')}</button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
        {!data.words.length ? <p className={SUBTLE}>{tr("Nothing to look at. Words come from Tally's item list.")}</p> : null}
        <details className="text-sm">
          <summary className={`cursor-pointer ${SUBTLE}`}>{tr('Paste a list')}</summary>
          <p className={`mt-1 ${SUBTLE}`}>
            {tr('One word a line: ')}<b>WORD → FIX</b>{tr(', or ')}<b>WORD ok</b>{tr(' when it is right as it is. The words are marked here; nothing is saved until you press Save.')}
          </p>
          <textarea aria-label={tr('Spelling list')} rows={6} value={pasted} onChange={(e) => setPasted(e.target.value)}
            placeholder={'TIOLET → TOILET\nARCADIA ok'} className={`${FORM_INPUT_CLASS} mt-2 w-full font-mono`} />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className={PILL_BUTTON_CLASS} disabled={!pasted.trim()} onClick={markPasted}>{tr('Mark these words')}</button>
          </div>
        </details>
        {data.words.length > shown ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => setShown((n) => n + PAGE)}>{tr`Show ${Math.min(PAGE, data.words.length - shown)} more`}</button> : null}
        {data.words.length || decidedWords.length ? (
          <SelectBar total={shownWords.length} selected={shownWords.filter((w) => wsel.has(w.word)).length}
            onAll={(on) => setWsel(on ? new Set(shownWords.map((w) => w.word)) : new Set())}
            note={decidedWords.length ? tr`${plural(decidedWords.length, tr('word'), tr('words'))} marked, not saved yet` : null}>
            {wsel.size ? (
              <>
                <button type="button" className={PILL_BUTTON_CLASS} onClick={() => markTicked(false)}>{tr('Fix with the correction')}</button>
                <button type="button" className={PILL_BUTTON_CLASS} onClick={() => markTicked(true)}>{tr('Right as it is')}</button>
              </>
            ) : null}
            {decidedWords.length ? <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={saveWords}>{tr`Save ${plural(decidedWords.length, tr('word'), tr('words'))}`}</button> : null}
          </SelectBar>
        ) : null}
        {data.decided.length ? (
          <details className="text-sm">
            <summary className={`cursor-pointer ${SUBTLE}`}>{tr`${plural(data.decided.length, tr('word'), tr('words'))} decided`}</summary>
            <div className="mt-2 space-y-1">
              {data.decided.map((d) => (
                <div key={d.word} className="flex items-center justify-between gap-2 px-4">
                  <span><b>{d.word}</b> {d.fix ? <>→ <b>{d.fix}</b></> : <span className={SUBTLE}>{tr('right as it is')}</span>}
                    <span className={SUBTLE}> · {d.confirmed_by || tr('someone')} {day(d.confirmed_at)}</span></span>
                  <button type="button" className={PILL_BUTTON_CLASS} onClick={() => ask(tr`Undo ${d.word}?`,
                    tr('The word goes back on the list to look at. Product names already made are not changed.'),
                    () => send('PATCH', { action: 'undo_word', word: d.word }, tr`${d.word} is back on the list.`, API).then((json) => { if (json) load('undo'); }))}>{tr('Undo')}</button>
                </div>
              ))}
            </div>
          </details>
        ) : null}
      </div>

      <div className="mt-4 space-y-2" hidden={current !== 'groups'}>
        <h3 className={SECTION}>{tr`Stock groups (${data.groups.length})`}</h3>
        <p className={SUBTLE}>
          {tr('Each Tally stock group and unit, with the items that have stock or moved this year. The brand, type and division picked here are what new products from that group get; each product can still be changed when it is made.')}
        </p>
        {data.groups.length ? (
          <div className={LIST_CLASS}>
            <div className={`${HEAD_CLASS} ${GROUP_COLS}`}><span /><span>{tr('Tally stock group')}</span>{FIELDS.map(([, , title]) => <span key={title}>{tr(title)}</span>)}</div>
            {data.groups.map((g) => {
              const category = unitKind(g.unit).category;
              const can = pendingGroups.includes(g);
              return (
                <div key={gKey(g)} id={`tally-group-${gKey(g)}`} className={`${rowClass(can && gsel.has(gKey(g)))} ${GROUP_COLS} scroll-mt-24`}>
                  <RowCheck label={tr`Select ${label(g)}`} checked={can && gsel.has(gKey(g))} disabled={!can} onChange={(on) => setGsel((x) => toggled(x, [gKey(g)], on))} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><b className="font-medium">{spaces(g.group) || tr('No group')}</b><Chip dot={false}>{g.unit || tr('no unit')}</Chip>{groupStatus(g)}</div>
                    <div className={`truncate ${SUBTLE}`} title={g.examples.join('\n')}>{plural(g.items, tr('item'), tr('items'))} · e.g. {g.examples.map(spaces).join(' · ')}</div>
                  </div>
                  {FIELDS.map(([field, list, english]) => {
                    const title = tr(english);
                    const k = `${gKey(g)}|${field}`;
                    const options = field === 'type' ? data.types.filter((t) => t.category === category) : data[list];
                    return (
                      <div key={field} className="col-start-2 min-w-0 space-y-1 md:col-start-auto">
                        <SelectField aria-label={tr`${title} for ${label(g)}`} value={valueOf(g, field)} className={FORM_INPUT_CLASS}
                          onChange={(e) => { setChoice((c) => ({ ...c, [k]: e.target.value })); setGsel((x) => toggled(x, [gKey(g)], true)); }}>
                          <option value="">{title}…</option>
                          {options.map((r) => <option key={r.id} value={`id:${r.id}`}>{r.name}</option>)}
                          <option value="new">{tr`New ${title.toLowerCase()}…`}</option>
                        </SelectField>
                        {valueOf(g, field) === 'new' ? (
                          <input aria-label={tr`New ${title.toLowerCase()} for ${label(g)}`} value={newNameOf(g, field)} placeholder={tr`${title} name`}
                            className={FORM_INPUT_CLASS} onChange={(e) => setNewNames((n) => ({ ...n, [k]: e.target.value }))} />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        ) : null}
        {!data.groups.length ? <p className={SUBTLE}>{tr('No Tally items yet. They arrive with the sync script, or from an import.')}</p> : null}
        {pendingGroups.length ? (
          <SelectBar total={pendingGroups.length} selected={tickedGroups.length} label={tr('Select all to confirm')}
            onAll={(on) => setGsel(on ? new Set(pendingGroups.map(gKey)) : new Set())}>
            {tickedGroups.length ? (
              <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={saveGroups}>
                {tr`Confirm ${plural(tickedGroups.length, tr('stock group'), tr('stock groups'))}`}
              </button>
            ) : null}
          </SelectBar>
        ) : null}
      </div>

      <div hidden={current !== 'items'}>
        <TallyItems aim={aim} groups={data.groups} wordsLeft={data.words.length} ask={ask} send={send} run={run} reload={() => load('items')} onGoGroup={goToGroup} />
      </div>
      {current === 'twins' ? <TallyTwins ask={ask} run={run} /> : null}
      {current === 'divisions' ? <TallyDivisionGaps gaps={data.gaps} ask={ask} send={send} reload={() => load('divisions')} /> : null}
    </div>
  );
}
