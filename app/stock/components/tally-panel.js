'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, Link2, Plug, RefreshCw } from 'lucide-react';
import { CLASSES, FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';
import { SelectField } from '@/components/ui/select';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import { TallyNames } from './tally-names';
import { TallyProducts } from './tally-products';
import { pcStatus, TALLY_SCRIPT_VERSION } from '@/lib/tally-display.mjs';

/**
 * Settings → Tally (Phase 1: store and check, no stock effect).
 *
 * The Tally PC's script sends every sale, credit note and transfer here. This
 * panel shows whether it is connected and what needs a person: a new Tally
 * company or series to confirm, vouchers held because Tally's figures don't add
 * up, vouchers gone from Tally, and old dispatches to link to their Tally
 * invoice. Nothing changes without a button here, and every button asks first.
 */

const API = '/api/stock/tally-sync/admin';
const KIND_LABELS = { sale: 'Sale', credit_note: 'Credit note (return)', transfer: 'Godown transfer', purchase: 'Purchase (stored only)', ignore: 'Not synced' };
const STATE_LABELS = { ok: 'Checked', held: 'Needs a decision', accepted: 'Accepted', ignored: 'Ignored', history: 'Old (headers only)' };
const SUBTLE = 'text-[11px] font-bold text-slate-500';
const SECTION = 'text-xs font-black uppercase tracking-widest text-slate-500';
const ROW = 'rounded-lg border border-border/60 p-4';
const PC_BADGE = { online: 'bg-emerald-100 text-emerald-700', quiet: 'bg-amber-100 text-amber-700', offline: 'bg-rose-100 text-rose-700' };

const when = (value) => (value
  ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
  : 'never');
const rupees = (n) => (n == null ? '' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const day = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const spaces = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function Voucher({ v }) {
  return (
    <span>
      <b>{spaces(v.voucher_type)} {v.voucher_number}</b> · {day(v.voucher_date)} · {spaces(v.party_ledger)} {v.grand_total != null ? `· ${rupees(v.grand_total)}` : ''}
    </span>
  );
}

export function TallyPanel() {
  const [data, setData] = useState(null);
  const [links, setLinks] = useState(null);
  const [kinds, setKinds] = useState({});
  const [picked, setPicked] = useState({});
  const [form, setForm] = useState({ label: '', businessId: '' });
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [feedback, setFeedback] = useState({ kind: '', message: '' });

  const load = useCallback(() => {
    fetch(API, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not load Tally status');
        setData(json);
      })
      .catch((err) => setFeedback({ kind: 'error', message: err.message }));
  }, []);
  useEffect(load, [load]);

  const loadLinks = useCallback(() => {
    setBusy(true);
    fetch(`${API}?view=links`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not find links');
        setLinks(json);
        setPicked({});
      })
      .catch((err) => setFeedback({ kind: 'error', message: err.message }))
      .finally(() => setBusy(false));
  }, []);

  async function send(method, body, success, url = API) {
    setBusy(true);
    setFeedback({ kind: '', message: '' });
    try {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Request failed');
      const rechecked = json.rechecked ? Object.entries(json.rechecked).filter(([, n]) => n).map(([s, n]) => `${n} ${STATE_LABELS[s]?.toLowerCase() || s}`) : [];
      setFeedback({ kind: 'success', message: `${success}${rechecked.length ? ` Checked again: ${rechecked.join(', ')}.` : ''}` });
      load();
      return json;
    } catch (err) {
      setFeedback({ kind: 'error', message: err.message });
      return null;
    } finally {
      setBusy(false);
    }
  }

  // Every change asks first and says what will happen.
  const ask = (title, description, run, { reason = false, required = false, confirmText = 'Confirm' } = {}) => setDialog({
    title, description, confirmText, required, inputType: reason ? undefined : 'none',
    placeholder: reason ? (required ? 'Why (required)' : 'Note (optional)') : undefined,
    onSubmit: run,
  });

  if (!data) {
    return (
      <div className={CLASSES.card}>
        <p className="py-8 text-center text-xs font-bold text-slate-400">{feedback.message || 'Loading…'}</p>
      </div>
    );
  }

  const newCompanies = data.companies.filter((c) => !c.confirmed_at);
  const newTypes = data.types.filter((t) => !t.confirmed_at);
  const kindOf = (t) => kinds[t.id] || t.proposed_kind;
  const totals = Object.fromEntries(data.totals.map((t) => [t.state, t]));

  return (
    <div className="space-y-4">
      <div className={CLASSES.card}>
        <h2 className={`${CLASSES.title} flex items-center gap-2`}><Plug className="h-4 w-4" /> Tally connection</h2>
        <p className={`mt-1 ${SUBTLE}`}>
          A small script on the PC running Tally reads new sales, credit notes and transfers every two minutes and sends
          them here. It only reads from Tally, never writes. For now the app stores and checks them; stock does not change.
        </p>

        {data.sources.length ? (
          <p className="mt-3 text-sm font-bold">
            {data.sources.filter((s) => s.enabled && pcStatus(s.last_seen_at) === 'online').length} of {data.sources.filter((s) => s.enabled).length} PCs online
          </p>
        ) : null}
        <div className="mt-2 space-y-2">
          {data.sources.length ? data.sources.map((s) => (
            <div key={s.id} className={`${ROW} flex flex-wrap items-center justify-between gap-2 ${s.enabled ? '' : 'opacity-60'}`}>
              <div className="text-sm">
                <span className={`mr-2 rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${PC_BADGE[pcStatus(s.last_seen_at)]}`}>
                  {pcStatus(s.last_seen_at)}
                </span>
                <b>{s.label}</b> · {s.business_name}
                {s.pc_name ? (
                  <div className={SUBTLE}>
                    On PC {s.pc_name} · {s.tally_url ? `Tally answering at ${s.tally_url}` : <span className="text-rose-500">no Tally answering</span>}
                  </div>
                ) : null}
                <div className={SUBTLE}>
                  Last seen {when(s.last_seen_at)} · last sent {when(s.last_push_at)}
                  {s.last_seen_at ? ` · script ${s.script_version || 'from before 2026-12-10'}` : ''}
                  {s.company_open === false ? <span className="text-amber-600"> · Tally company not open on that PC</span> : null}
                  {!s.enabled ? ' · switched off' : ''}
                </div>
                {s.last_seen_at && !s.script_version ? (
                  <div className="text-[11px] font-bold text-amber-600">
                    That PC runs an old copy of the sync script that cannot update itself; the current one is {TALLY_SCRIPT_VERSION}. Ask whoever installed it to install the new one.
                  </div>
                ) : s.script_version && data.scriptRelease && data.scriptRelease > s.script_version ? (
                  <div className="text-[11px] font-bold text-amber-600">
                    Version {data.scriptRelease} is ready: that PC installs it at its next check-in.
                  </div>
                ) : null}
                {s.last_error ? <div className="text-[11px] font-bold text-rose-500">Last problem ({when(s.last_error_at)}): {s.last_error}</div> : null}
              </div>
              <button
                type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                onClick={() => ask(
                  s.enabled ? `Switch off "${s.label}"?` : `Switch on "${s.label}"?`,
                  s.enabled ? 'The app will refuse what this PC sends until it is switched on again. Nothing stored is removed.' : 'The app will accept what this PC sends again.',
                  () => send('PATCH', { action: 'set_source_enabled', id: s.id, enabled: !s.enabled }, s.enabled ? 'Switched off.' : 'Switched on.')
                )}
              >
                {s.enabled ? 'Switch off' : 'Switch on'}
              </button>
            </div>
          )) : <p className={SUBTLE}>No Tally PC connected yet.</p>}
        </div>

        <form
          className={`mt-4 flex flex-wrap items-end gap-2 ${ROW}`}
          onSubmit={(e) => {
            e.preventDefault();
            const business = data.businesses.find((b) => String(b.id) === form.businessId);
            ask(
              'Make a new connection?',
              `A one-time key for "${form.label.trim()}" (${business?.trade_name || 'pick a business'}). Vouchers it sends must carry GSTIN ${business?.gstin || '—'}. The key is shown once: paste it into the installer on the Tally PC.`,
              () => send('POST', form, 'Connection made. Copy the key now: it is not shown again.').then((json) => {
                if (json) { setToken(json.token); setForm({ label: '', businessId: '' }); }
              })
            );
          }}
        >
          <div className="min-w-[12rem] flex-1">
            <label className={FORM_LABEL_CLASS} htmlFor="tally-label">New connection</label>
            <input id="tally-label" required value={form.label} placeholder="Office server PC" className={FORM_INPUT_CLASS}
              onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} />
          </div>
          <div>
            <label className={FORM_LABEL_CLASS} htmlFor="tally-business">Business</label>
            <SelectField id="tally-business" required value={form.businessId} className={FORM_INPUT_CLASS}
              onChange={(e) => setForm((f) => ({ ...f, businessId: e.target.value }))}>
              <option value="">Pick…</option>
              {data.businesses.map((b) => <option key={b.id} value={b.id}>{b.trade_name} ({b.gstin || 'no GSTIN'})</option>)}
            </SelectField>
          </div>
          <button type="submit" disabled={busy} className={PILL_PRIMARY_BUTTON_CLASS}>Make key</button>
        </form>
        {token ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
            <code className="break-all text-xs">{token}</code>
            <button type="button" className={PILL_BUTTON_CLASS} onClick={() => navigator.clipboard?.writeText(token)}>
              <Copy className="h-3.5 w-3.5" /> Copy
            </button>
            <p className={`w-full ${SUBTLE}`}>Shown once. Anyone with this key can send vouchers for this business: keep it only on the Tally PC.</p>
          </div>
        ) : null}

        <p className={`mt-4 ${SUBTLE}`}>
          Stored: {Object.entries(STATE_LABELS).map(([s, label]) => `${label} ${totals[s]?.n || 0}`).join(' · ')}.
          {' '}Tally names not linked to the app yet: {data.notLinked.items} items, {data.notLinked.godowns} godowns, {data.notLinked.salesmen} salespeople (link them under Tally names, below).
        </p>
      </div>

      {newCompanies.length || newTypes.length ? (
        <div className={CLASSES.card}>
          <h2 className={CLASSES.title}>New in Tally: confirm what it is</h2>
          <p className={`mt-1 ${SUBTLE}`}>Vouchers from a company or series nobody has confirmed are held. Confirming checks them again.</p>
          {newCompanies.map((c) => (
            <div key={c.id} className={`mt-2 flex flex-wrap items-center justify-between gap-2 ${ROW}`}>
              <div className="text-sm"><b>{c.name}</b> <span className={SUBTLE}>books {day(c.fy_start)} to {day(c.fy_end)}</span></div>
              <button type="button" disabled={busy} className={PILL_PRIMARY_BUTTON_CLASS}
                onClick={() => ask(`Confirm the Tally company "${c.name}"?`,
                  `Its vouchers will be accepted for checking as the books of ${day(c.fy_start)} to ${day(c.fy_end)}. Held vouchers from it are checked again.`,
                  () => send('PATCH', { action: 'confirm_company', id: c.id }, 'Company confirmed.'))}>
                Confirm company
              </button>
            </div>
          ))}
          {newTypes.length ? (
            <div className="mt-4 space-y-2">
              <h3 className={SECTION}>Series ({newTypes.length})</h3>
              <div className="max-h-96 space-y-1 overflow-y-auto">
                {newTypes.map((t) => (
                  <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/40 px-4 py-2 text-sm">
                    <span>{spaces(t.name)} <span className={SUBTLE}>under {t.parent || '—'}</span></span>
                    <SelectField aria-label={`Meaning of ${t.name}`} value={kindOf(t)} className={`${FORM_INPUT_CLASS} w-56`}
                      onChange={(e) => setKinds((k) => ({ ...k, [t.id]: e.target.value }))}>
                      {Object.entries(KIND_LABELS).map(([k, label]) => <option key={k} value={k}>{label}{k === t.proposed_kind ? ' (proposed)' : ''}</option>)}
                    </SelectField>
                  </div>
                ))}
              </div>
              <button type="button" disabled={busy} className={PILL_PRIMARY_BUTTON_CLASS}
                onClick={() => {
                  const count = Object.fromEntries(Object.keys(KIND_LABELS).map((k) => [k, newTypes.filter((t) => kindOf(t) === k).length]));
                  const changed = newTypes.filter((t) => kindOf(t) !== t.proposed_kind).length;
                  ask(`Confirm these ${newTypes.length} series?`,
                    `${Object.entries(count).filter(([, n]) => n).map(([k, n]) => `${n} ${KIND_LABELS[k].toLowerCase()}`).join(', ')}${changed ? `; ${changed} changed from the proposal` : ''}. Held vouchers are checked again.`,
                    () => send('PATCH', { action: 'confirm_types', types: newTypes.map((t) => ({ id: t.id, kind: kindOf(t) })) }, 'Series confirmed.'));
                }}>
                Confirm {newTypes.length} series
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={CLASSES.card}>
        <h2 className={CLASSES.title}>Needs a decision ({data.held.length})</h2>
        <p className={`mt-1 ${SUBTLE}`}>
          Held because Tally&apos;s own figures look wrong or unclear. Fixing it in Tally checks it again by itself; otherwise
          accept it as it is (with a reason) or ignore it (never used by the app).
        </p>
        <div className="mt-2 space-y-2">
          {data.held.map((v) => (
            <div key={v.id} className={ROW}>
              <div className="text-sm"><Voucher v={v} /></div>
              <ul className="mt-1 list-disc pl-4 text-xs text-slate-600 dark:text-slate-300">
                {v.problems.map((p, i) => <li key={i}>{p.message}</li>)}
              </ul>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                  onClick={() => ask(`Accept ${spaces(v.voucher_type)} ${v.voucher_number} as it is?`,
                    'The app will use it with the problems above. If Tally changes it later with a new problem, it is held again.',
                    (note) => send('PATCH', { action: 'accept', id: v.id, note }, 'Accepted.'), { reason: true, required: true, confirmText: 'Accept' })}>
                  Accept as is
                </button>
                <button type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                  onClick={() => ask(`Ignore ${spaces(v.voucher_type)} ${v.voucher_number}?`,
                    'It stays stored for the record, but the app will never act on it, even if Tally changes it.',
                    (note) => send('PATCH', { action: 'ignore', id: v.id, note }, 'Ignored.'), { reason: true, confirmText: 'Ignore' })}>
                  Ignore
                </button>
              </div>
            </div>
          ))}
          {!data.held.length ? <p className={SUBTLE}>Nothing waiting.</p> : null}
        </div>
      </div>

      {data.missing.length ? (
        <div className={CLASSES.card}>
          <h2 className={CLASSES.title}>Gone from Tally ({data.missing.length})</h2>
          <p className={`mt-1 ${SUBTLE}`}>The script no longer finds these in Tally. Check Tally: if deleted there, confirm it; if it is still there, keep it.</p>
          <div className="mt-2 space-y-2">
            {data.missing.map((v) => (
              <div key={v.id} className={`${ROW} flex flex-wrap items-center justify-between gap-2`}>
                <div className="text-sm"><Voucher v={v} /> <span className={SUBTLE}>missing since {when(v.missing_since)}</span></div>
                <div className="flex gap-2">
                  <button type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                    onClick={() => ask(`Confirm ${spaces(v.voucher_type)} ${v.voucher_number} was deleted in Tally?`,
                      'It is kept for the record and marked deleted.',
                      () => send('PATCH', { action: 'confirm_deleted', id: v.id }, 'Marked deleted.'))}>
                    Deleted in Tally
                  </button>
                  <button type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                    onClick={() => ask(`Keep ${spaces(v.voucher_type)} ${v.voucher_number}?`,
                      'The flag is cleared. If the next check still cannot find it, it comes back here.',
                      () => send('PATCH', { action: 'keep', id: v.id }, 'Kept.'))}>
                    Still in Tally
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <TallyNames ask={ask} send={send} />

      <TallyProducts ask={ask} send={send} />

      <div className={CLASSES.card}>
        <h2 className={`${CLASSES.title} flex items-center gap-2`}><Link2 className="h-4 w-4" /> Dispatch links</h2>
        <p className={`mt-1 ${SUBTLE}`}>
          Dispatches typed before the sync carry the Tally number staff typed. Each is matched to the Tally sale with that
          number (same series, within 7 days). Nothing is linked until you confirm.
        </p>
        <button type="button" disabled={busy} className={`mt-2 ${PILL_BUTTON_CLASS}`} onClick={loadLinks}>
          <RefreshCw className="h-3.5 w-3.5" /> {links ? 'Find again' : 'Find links'}
        </button>
        {links ? <LinkLists links={links} picked={picked} setPicked={setPicked} busy={busy} ask={ask}
          link={(pairs, success) => send('PATCH', { action: 'link_dispatches', links: pairs }, success).then((json) => { if (json) loadLinks(); })} /> : null}
      </div>

      {feedback.message ? (
        <p className={`text-xs font-bold ${feedback.kind === 'error' ? 'text-rose-500' : 'text-emerald-600'}`}>{feedback.message}</p>
      ) : null}
      <ReasonDialog request={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}

const SAMPLE = 100;

function LinkLists({ links, picked, setPicked, busy, ask, link }) {
  const agree = links.exact.filter((m) => m.nameAgrees);
  const differ = links.exact.filter((m) => !m.nameAgrees);
  const d = (x) => `${x.number || `#${x.id}`} (Tally no. ${x.tallyNumber}, ${day(x.date)}${x.customer ? `, ${x.customer}` : ''})`;
  const v = (x) => `${x.number} · ${day(x.date)} · ${spaces(x.party)} · ${rupees(x.total)}`;
  const WHY = {
    prefix: 'Branch prefix left off or different (BHM/, AHM/)',
    late: 'Loaded 8–31 days after the invoice',
  };
  const pickList = (title, note, rows) => (rows.length ? (
    <div>
      <h3 className={SECTION}>{title}</h3>
      {note ? <p className={SUBTLE}>{note}</p> : null}
      <div className="mt-2 space-y-2">
        {rows.map((m) => (
          <div key={m.dispatch.id} className={`${ROW} text-xs`}>
            <div>{d(m.dispatch)}</div>
            {m.why ? <div className={SUBTLE}>{WHY[m.why]}</div> : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <SelectField aria-label="Tally sale" value={picked[m.dispatch.id] || ''} className={`${FORM_INPUT_CLASS} max-w-xl`}
                onChange={(e) => setPicked((p) => ({ ...p, [m.dispatch.id]: e.target.value }))}>
                <option value="">Pick the Tally sale…</option>
                {m.vouchers.map((x) => <option key={x.id} value={x.id}>{v(x)}</option>)}
              </SelectField>
              <button type="button" disabled={busy || !picked[m.dispatch.id]} className={PILL_BUTTON_CLASS}
                onClick={() => {
                  const x = m.vouchers.find((o) => String(o.id) === String(picked[m.dispatch.id]));
                  ask('Link this dispatch?', `${d(m.dispatch)} → ${v(x)}`,
                    () => link([{ dispatchId: m.dispatch.id, voucherId: x.id }], 'Linked.'));
                }}>
                Link
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  ) : null);
  return (
    <div className="mt-4 space-y-4">
      <div>
        <h3 className={SECTION}>One match each ({links.exact.length})</h3>
        <p className={SUBTLE}>Same series and number, invoice within 7 days of the dispatch.</p>
        {agree.length ? (
          <>
            <h4 className="mt-3 text-xs font-semibold">Customer agrees ({agree.length})</h4>
            <div className="mt-1 max-h-72 overflow-y-auto rounded-lg border border-border/40">
              {agree.slice(0, SAMPLE).map((m) => (
                <div key={m.dispatch.id} className="border-b border-border/30 px-4 py-2 text-xs last:border-0">
                  {d(m.dispatch)} → <b>{v(m.voucher)}</b>
                </div>
              ))}
            </div>
            {agree.length > SAMPLE ? <p className={SUBTLE}>The first {SAMPLE} of {agree.length}, to look over.</p> : null}
            <button type="button" disabled={busy} className={`mt-2 ${PILL_PRIMARY_BUTTON_CLASS}`}
              onClick={() => ask(`Link all ${agree.length} dispatches?`,
                `Each is linked to the Tally sale with the same number, dated within 7 days, whose party matches the dispatch's customer.`,
                () => link(agree.map((m) => ({ dispatchId: m.dispatch.id, voucherId: m.voucher.id })), `${agree.length} dispatches linked.`))}>
              Link all {agree.length}
            </button>
          </>
        ) : null}
        {differ.length ? (
          <>
            <h4 className="mt-4 text-xs font-semibold">Customer looks different: please check ({differ.length})</h4>
            <p className={SUBTLE}>The number fits, but the app customer and the Tally party don't look alike. Link only if it is the same buyer.</p>
            <div className="mt-1 max-h-96 overflow-y-auto rounded-lg border border-border/40">
              {differ.map((m) => (
                <div key={m.dispatch.id} className="flex items-center justify-between gap-2 border-b border-border/30 px-4 py-2 text-xs last:border-0">
                  <span>{d(m.dispatch)} → <b>{v(m.voucher)}</b></span>
                  <button type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                    onClick={() => ask('Link this dispatch?', `${d(m.dispatch)} → ${v(m.voucher)}`,
                      () => link([{ dispatchId: m.dispatch.id, voucherId: m.voucher.id }], 'Linked.'))}>
                    Link
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : null}
        {!links.exact.length ? <p className={SUBTLE}>None.</p> : null}
      </div>

      {pickList(`More than one Tally sale fits (${links.choose.length})`, null, links.choose)}
      {pickList(`Possible match: please check (${links.suggest.length})`,
        'The typed Tally number has no exact match, but this sale fits it nearly. Compare the customer before linking.',
        links.suggest)}

      <div>
        <h3 className={SECTION}>No Tally sale found ({links.noneCount})</h3>
        <p className={SUBTLE}>Usually a typing slip in the Tally number, or a sale not in the Tally books loaded so far. Listed only.</p>
        {links.none.length ? (
          <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-border/40">
            {links.none.map((x) => <div key={x.id} className="border-b border-border/30 px-4 py-2 text-xs last:border-0">{d(x)}</div>)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
