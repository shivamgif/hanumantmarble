'use client';

import { useCallback, useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import { CLASSES, FORM_INPUT_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { SelectField } from '@/components/ui/select';
import { parseWordList, unitKind } from '@/lib/tally-products.mjs';
import { TallyItems } from './tally-items';

/**
 * Settings → Tally → Tally products: spelling fixes for the words in Tally's
 * item names, what each Tally stock group is in the app (brand, type,
 * division), then each item's product (tally-items.js). The app proposes;
 * nothing is saved until a person confirms.
 */

const API = '/api/stock/tally-sync/products';
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const SECTION = 'text-sm font-semibold text-slate-900 dark:text-slate-100';
const spaces = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const plural = (n, one, many) => `${Number(n).toLocaleString('en-IN')} ${Number(n) === 1 ? one : many}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const PAGE = 40;
const FIELDS = [['brand', 'brands', 'Brand'], ['type', 'types', 'Type'], ['division', 'divisions', 'Division']];

// A brand/type/division choice as a select value: 'id:5' or 'new'.
const fromProposal = (p) => (p?.id ? `id:${p.id}` : p?.create ? 'new' : '');
const asChoice = (value, name) => (value.startsWith('id:') ? { id: Number(value.slice(3)) } : { create: name.trim() });

export function TallyProducts({ ask, send }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [words, setWords] = useState({}); // WORD → { fix } | { keep: true }
  const [edits, setEdits] = useState({}); // WORD → typed correction
  const [shown, setShown] = useState(PAGE);
  const [choice, setChoice] = useState({}); // 'group\tunit|field' → value
  const [newNames, setNewNames] = useState({}); // same key → typed name
  const [pasted, setPasted] = useState('');
  const [pasteNote, setPasteNote] = useState('');

  const load = useCallback(() => {
    fetch(API, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not load Tally products');
        setData(json);
        setWords({});
        setEdits({});
        setChoice({});
        setNewNames({});
        setPasted('');
        setPasteNote('');
      })
      .catch((err) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  if (!data) return <div className={CLASSES.card}><p className={SUBTLE}>{error || 'Loading Tally products…'}</p></div>;

  // ---- Spelling ----
  const fixOf = (w) => (edits[w.word] ?? w.fix);
  const decidedWords = Object.entries(words);
  const saveWords = () => {
    const rows = decidedWords.map(([word, d]) => ({ word, fix: d.keep ? null : d.fix }));
    ask(`Save ${plural(rows.length, 'word', 'words')}?`,
      `${rows.slice(0, 15).map((r) => (r.fix ? `${r.word} → ${r.fix}` : `${r.word} is right`)).join('; ')}${rows.length > 15 ? `; and ${rows.length - 15} more` : ''}. Fixes apply to every product name the app makes from Tally, now and later.`,
      () => send('PATCH', { action: 'fix_words', words: rows }, `${plural(rows.length, 'word', 'words')} saved.`, API).then((json) => { if (json) load(); }));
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
    setPasteNote([
      `${plural(list.size, 'word', 'words')} marked`,
      other ? `${other} of them not on the list (saved too)` : '',
      bad.length ? `${plural(bad.length, 'line', 'lines')} not understood: ${bad.slice(0, 3).join(' · ')}${bad.length > 3 ? ' …' : ''}` : '',
    ].filter(Boolean).join('; ') + '. Check, then Save.');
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
    return v === 'new' ? `new "${newNameOf(g, field).trim()}"` : data[list].find((r) => `id:${r.id}` === v)?.name ?? '?';
  };
  const label = (g) => `${spaces(g.group) || 'No group'} (${g.unit || 'no unit'})`;
  const saveGroups = () => {
    const rows = pendingGroups;
    ask(`Confirm ${plural(rows.length, 'stock group', 'stock groups')}?`,
      `${rows.slice(0, 10).map((g) => `${label(g)} → ${FIELDS.map(([f, list]) => nameOf(g, f, list)).join(' · ')}`).join('; ')}${rows.length > 10 ? `; and ${rows.length - 10} more` : ''}.`,
      () => send('PATCH', {
        action: 'link_groups',
        groups: rows.map((g) => ({ group: g.group, unit: g.unit, ...Object.fromEntries(FIELDS.map(([f]) => [f, asChoice(valueOf(g, f), newNameOf(g, f))])) })),
      }, `${plural(rows.length, 'group', 'groups')} linked.`, API).then((json) => { if (json) load(); }));
  };
  const groupStatus = (g) => {
    if (g.link && !changed(g)) return <span className="text-emerald-600">Linked{g.link.by ? ` by ${g.link.by}` : ''} {day(g.link.at)}</span>;
    if (!ready(g)) return <span className="text-amber-600">Pick all three</span>;
    if (g.link) return <span className="text-amber-600">Changed: confirm to save</span>;
    return 'Proposed';
  };

  return (
    <div className={CLASSES.card}>
      <h2 className={`${CLASSES.title} flex items-center gap-2`}><Package className="h-4 w-4" /> Tally products</h2>
      <p className={`mt-1 ${SUBTLE}`}>
        Before Tally&apos;s items become app products: fix the spelling in their names, and say what each Tally stock group is.
        Tally itself is never changed.
      </p>

      <div className="mt-4 space-y-2">
        <h3 className={SECTION}>Spelling ({data.words.length} to look at)</h3>
        <p className={SUBTLE}>
          Words that look like a slip of a more common word. Many are real design names: keep those as they are.
          A word with a digit (a product code) is never changed.
        </p>
        {data.words.slice(0, shown).map((w) => {
          const d = words[w.word];
          return (
            <div key={w.word} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/40 px-4 py-2 text-sm">
              <div className="min-w-[12rem]">
                <b>{w.word}</b> <span className={SUBTLE}>in {plural(w.uses, 'name', 'names')}</span>
                {w.example ? <div className={SUBTLE} title={w.example}>e.g. {spaces(w.example)}</div> : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input aria-label={`Correction for ${w.word}`} value={fixOf(w)} className={`${FORM_INPUT_CLASS} max-w-[11rem] uppercase`}
                  onChange={(e) => {
                    const fix = e.target.value.toUpperCase();
                    setEdits((m) => ({ ...m, [w.word]: fix }));
                    if (d && !d.keep) setWords((m) => ({ ...m, [w.word]: { fix } }));
                  }} />
                <span className={SUBTLE}>({plural(w.fixUses, 'name', 'names')})</span>
                <button type="button" aria-pressed={!!d && !d.keep} disabled={!fixOf(w).trim() || fixOf(w).trim() === w.word}
                  className={d && !d.keep ? PILL_PRIMARY_BUTTON_CLASS : PILL_BUTTON_CLASS} onClick={() => mark(w, { fix: fixOf(w).trim() })}>Fix</button>
                <button type="button" aria-pressed={!!d?.keep} className={d?.keep ? PILL_PRIMARY_BUTTON_CLASS : PILL_BUTTON_CLASS}
                  onClick={() => mark(w, { keep: true })}>Right as it is</button>
              </div>
            </div>
          );
        })}
        {!data.words.length ? <p className={SUBTLE}>Nothing to look at. Words come from Tally&apos;s item list.</p> : null}
        <details className="text-sm">
          <summary className={`cursor-pointer ${SUBTLE}`}>Paste a list</summary>
          <p className={`mt-1 ${SUBTLE}`}>
            One word a line: <b>WORD → FIX</b>, or <b>WORD ok</b> when it is right as it is. The words are marked here;
            nothing is saved until you press Save.
          </p>
          <textarea aria-label="Spelling list" rows={6} value={pasted} onChange={(e) => setPasted(e.target.value)}
            placeholder={'TIOLET → TOILET\nARCADIA ok'} className={`${FORM_INPUT_CLASS} mt-2 w-full font-mono`} />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className={PILL_BUTTON_CLASS} disabled={!pasted.trim()} onClick={markPasted}>Mark these words</button>
            {pasteNote ? <span className={SUBTLE}>{pasteNote}</span> : null}
          </div>
        </details>
        <div className="flex flex-wrap gap-2">
          {decidedWords.length ? <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={saveWords}>Save {plural(decidedWords.length, 'word', 'words')}</button> : null}
          {data.words.length > shown ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, data.words.length - shown)} more</button> : null}
        </div>
        {data.decided.length ? (
          <details className="text-sm">
            <summary className={`cursor-pointer ${SUBTLE}`}>{plural(data.decided.length, 'word', 'words')} decided</summary>
            <div className="mt-2 space-y-1">
              {data.decided.map((d) => (
                <div key={d.word} className="flex items-center justify-between gap-2 px-4">
                  <span><b>{d.word}</b> {d.fix ? <>→ <b>{d.fix}</b></> : <span className={SUBTLE}>right as it is</span>}
                    <span className={SUBTLE}> · {d.confirmed_by || 'someone'} {day(d.confirmed_at)}</span></span>
                  <button type="button" className={PILL_BUTTON_CLASS} onClick={() => ask(`Undo ${d.word}?`,
                    'The word goes back on the list to look at. Product names already made are not changed.',
                    () => send('PATCH', { action: 'undo_word', word: d.word }, `${d.word} is back on the list.`, API).then((json) => { if (json) load(); }))}>Undo</button>
                </div>
              ))}
            </div>
          </details>
        ) : null}
      </div>

      <div className="mt-6 space-y-2">
        <h3 className={SECTION}>Stock groups ({data.groups.length})</h3>
        <p className={SUBTLE}>
          Each Tally stock group and unit, with the items that have stock or moved this year. The brand, type and division
          picked here are what new products from that group get; each product can still be changed when it is made.
        </p>
        {data.groups.map((g, i) => {
          const category = unitKind(g.unit).category;
          return (
            <div key={gKey(g)} id={`tally-group-${i}`} className="rounded-lg border border-border/40 px-4 py-2 text-sm">
              <b>{label(g)}</b>
              <div className={SUBTLE}>{plural(g.items, 'item', 'items')} · {groupStatus(g)}</div>
              <div className={SUBTLE} title={g.examples.join('\n')}>e.g. {g.examples.map(spaces).join(' · ')}</div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {FIELDS.map(([field, list, title]) => {
                  const k = `${gKey(g)}|${field}`;
                  const options = field === 'type' ? data.types.filter((t) => t.category === category) : data[list];
                  return (
                    <div key={field} className="flex items-center gap-1">
                      <SelectField aria-label={`${title} for ${label(g)}`} value={valueOf(g, field)} className={`${FORM_INPUT_CLASS} w-44`}
                        onChange={(e) => setChoice((c) => ({ ...c, [k]: e.target.value }))}>
                        <option value="">{title}…</option>
                        {options.map((r) => <option key={r.id} value={`id:${r.id}`}>{r.name}</option>)}
                        <option value="new">New {title.toLowerCase()}…</option>
                      </SelectField>
                      {valueOf(g, field) === 'new' ? (
                        <input aria-label={`New ${title.toLowerCase()} for ${label(g)}`} value={newNameOf(g, field)} placeholder={`${title} name`}
                          className={`${FORM_INPUT_CLASS} max-w-[11rem]`} onChange={(e) => setNewNames((n) => ({ ...n, [k]: e.target.value }))} />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        {!data.groups.length ? <p className={SUBTLE}>No Tally items yet. They arrive with the sync script, or from an import.</p> : null}
        {pendingGroups.length ? (
          <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={saveGroups}>
            Confirm {plural(pendingGroups.length, 'stock group', 'stock groups')}
          </button>
        ) : null}
      </div>

      <TallyItems groups={data.groups} gaps={data.gaps} wordsLeft={data.words.length} ask={ask} send={send} reload={load} />
    </div>
  );
}
