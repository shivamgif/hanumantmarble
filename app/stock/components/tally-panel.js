'use client';

import { Loading } from '@/components/ui/flower';
import { toast } from '@/app/stock/components/stock-toast';
import Link from 'next/link';
import { useCallback, useContext, useEffect, useState } from 'react';
import { StockSessionContext } from '@/lib/auth-client';
import { AlertTriangle, Copy, Link2, ListChecks, Package, Plug, RefreshCw, Tags, Truck, Users, Warehouse } from 'lucide-react';
import { CHIP_ROW_CLASS, CLASSES, FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS, tabButtonClass } from '../lib/stock-utils';
import { ErrorBox } from './error-box';
import { PageHeader } from './page-header';
import { TabTrack } from './tab-track';
import { SelectField } from '@/components/ui/select';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import { useSearchParams } from 'next/navigation';
import { AutoAddCard } from './tally-auto';
import { TallyNames } from './tally-names';
import { HeldSales, TallyGodowns } from './tally-godowns';
import { TallySuppliers } from './tally-suppliers';
import { TallyProducts } from './tally-products';
import { TallyCustomerExtras, TallyCustomers } from './tally-customers';
import { ChangedAfterLoading, CountLaterCard, ToLoadCard } from './tally-to-load';
import { BatchDialog, Chip, HEAD_CLASS, LIST_CLASS, RowCheck, SelectBar, rowClass, useBatchRun } from './tally-batch';
import { pcStatus, TALLY_SCRIPT_VERSION } from '@/lib/tally-display.mjs';
import { formatDay as day, formatDayTime } from '@/lib/dates.mjs';
import { tr } from '@/lib/translations';

/**
 * The Tally page. The Tally PC's script sends every sale, credit note and
 * transfer here. At the top, what needs a person, counted; below, one tab per
 * job: the connection, what to review (new series, held vouchers, vouchers gone
 * from Tally), Tally's names, its products and customers, and old dispatches to link to their
 * Tally invoice. Nothing changes without a button here, and every button asks first.
 */

const API = '/api/stock/tally-sync/admin';
const KIND_LABELS = { sale: 'Sale', credit_note: 'Credit note (return)', transfer: 'Godown transfer', purchase: 'Purchase (stored only)', ignore: 'Not synced' };
const STATE_LABELS = { ok: 'Checked', held: 'Needs a decision', accepted: 'Accepted', ignored: 'Ignored', history: 'Old (headers only)' };
const SUBTLE = 'text-xs text-slate-500 dark:text-slate-400';
const SECTION = 'text-sm font-semibold text-slate-900 dark:text-slate-100';
const ROW = 'rounded-lg border border-border p-4';
const PC_BADGE = { online: 'bg-emerald-100 text-emerald-700', quiet: 'bg-amber-100 text-amber-700', offline: 'bg-rose-100 text-rose-700' };

const when = (value) => formatDayTime(value, { year: false }) || tr('never');
const rupees = (n) => (n == null ? '' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const spaces = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const count = (n) => Number(n || 0).toLocaleString('en-IN');

/** "4 min ago", "3 h ago", "2 days ago". */
function ago(value) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 60) return tr`${minutes} min ago`;
  if (minutes < 48 * 60) return tr`${Math.round(minutes / 60)} h ago`;
  return tr`${Math.round(minutes / 1440)} days ago`;
}

/**
 * How the Tally PCs are doing. Each checks in at least every 20 minutes
 * (pcStatus: online / quiet / offline); with several PCs, how many are online.
 */
function health(sources) {
  const on = sources.filter((s) => s.enabled);
  const seen = on.map((s) => s.last_seen_at).filter(Boolean).sort().at(-1);
  if (!on.length) return { tone: 'bg-slate-400', text: tr('Not connected') };
  if (!seen) return { tone: 'bg-rose-500', text: tr('Never seen') };
  const online = on.filter((s) => pcStatus(s.last_seen_at) === 'online').length;
  const problem = on.some((s) => s.company_open === false || (s.pc_name && !s.tally_url) || (s.last_error_at && s.last_error_at > (s.last_push_at || '')));
  return {
    tone: !online ? (pcStatus(seen) === 'quiet' ? 'bg-amber-500' : 'bg-rose-500') : online < on.length || problem ? 'bg-amber-500' : 'bg-emerald-500',
    text: on.length > 1 ? tr`${online}/${on.length} online` : ago(seen),
  };
}

/** A voucher on one line; a sale or credit note opens as the invoice it is. */
function Voucher({ v }) {
  const name = `${spaces(v.voucher_type)} ${v.voucher_number}`;
  return (
    <span>
      {['sale', 'credit_note'].includes(v.kind)
        ? <Link href={`/stock/invoices/tally/${v.id}`} className="font-semibold text-brand-primary hover:underline">{name}</Link>
        : <b>{name}</b>}
      {' '}· {day(v.voucher_date)} · {spaces(v.party_ledger)} {v.grand_total != null ? `· ${rupees(v.grand_total)}` : ''}
    </span>
  );
}

/** One card: a title with its count, one line on what it is for, and the longer story folded away. */
function Card({ icon: Icon, title, n, lead, how, children }) {
  return (
    <div className={CLASSES.card}>
      <h2 className={`${CLASSES.title} flex items-center gap-2`}>
        {Icon ? <Icon className="h-4 w-4 text-slate-400" /> : null}{title}
        {n != null ? <span className="font-normal text-slate-500">{count(n)}</span> : null}
      </h2>
      {lead ? <p className={`mt-1 ${SUBTLE}`}>{lead}</p> : null}
      {how ? (
        <details className="mt-1">
          <summary className={`cursor-pointer ${SUBTLE} hover:text-foreground`}>{tr('How this works')}</summary>
          <p className={`mt-1 max-w-3xl ${SUBTLE}`}>{how}</p>
        </details>
      ) : null}
      <div className="mt-4">{children}</div>
    </div>
  );
}

// What holds bills up (lib/tally-attention.mjs), and the tab that fixes it.
const STUCK = {
  item: { chip: 'Product', why: 'no app product yet, so not in To load', action: 'Link product', go: 'products' },
  party: { chip: 'Customer', why: 'in To load, with no app customer yet', action: 'Link customer', go: 'customers' },
  qty: { chip: 'Quantity', why: 'part of a box, piece or bag, which the app cannot load: correct it in Tally, or enter the dispatch by hand' },
};

const TABS = [
  { key: 'review', label: 'Review', icon: AlertTriangle },
  { key: 'connection', label: 'Connection', icon: Plug },
  { key: 'names', label: 'Names', icon: Tags },
  { key: 'products', label: 'Products', icon: Package },
  { key: 'customers', label: 'Customers', icon: Users },
  { key: 'suppliers', label: 'Suppliers', icon: Truck },
  { key: 'links', label: 'Dispatches', icon: Link2 },
  { key: 'godowns', label: 'Godowns', icon: Warehouse },
];
const REVIEW = ['review'];
const MATCHING = ['names', 'products', 'customers', 'suppliers', 'links'];
const SETUP = ['connection', 'godowns'];

export function TallyPanel({ title }) {
  const [data, setData] = useState(null);
  // ?tally=products (links from To load and the stock page): that tab first.
  const params = useSearchParams();
  const tab = TABS.find((t) => t.key === params.get('tally'))?.key || 'review';
  const [aim, setAim] = useState(null);
  function openTab(key, thing = null) {
    setAim(thing);
    window.history.replaceState(null, '', '/stock/tally?tally=' + key);
  }
  const [links, setLinks] = useState(null);
  const [kinds, setKinds] = useState({});
  const [picked, setPicked] = useState({});
  const [form, setForm] = useState({ label: '', businessId: '' });
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [feedback, setFeedback] = useState({ kind: '', message: '' });
  const [gone, setGone] = useState(new Set()); // vouchers gone from Tally, ticked
  // The review cards that load their own lists report how many rows they hold
  // (null until they have loaded), so the count and "Nothing to review" agree.
  const [extra, setExtra] = useState({ changed: null, held: null, later: null });
  const onChanged = useCallback((n) => setExtra((e) => ({ ...e, changed: n })), []);
  const onHeld = useCallback((n) => setExtra((e) => ({ ...e, held: n })), []);
  const onLater = useCallback((n) => setExtra((e) => ({ ...e, later: n })), []);
  const [toLoad, setToLoad] = useState(null); // { loadFrom, loading } from the To load settings
  const batch = useBatchRun();
  const { waiting, refreshWaiting } = useContext(StockSessionContext) || {}; // the badge on the Tally menu

  const load = useCallback(() => {
    fetch(API, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || tr('Could not load Tally status'));
        setData(json);
      })
      .catch((err) => { setFeedback({ kind: 'error', message: err.message }); toast.error(err.message); });
  }, []);
  useEffect(load, [load]);

  const loadToLoad = useCallback(() => {
    fetch('/api/stock/to-load?view=settings', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : false))
      .then(setToLoad)
      .catch(() => setToLoad(false)); // false: not shown
  }, []);
  useEffect(loadToLoad, [loadToLoad]);

  const loadLinks = useCallback(() => {
    setBusy(true);
    fetch(`${API}?view=links`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || tr('Could not find links'));
        setLinks(json);
        setPicked({});
      })
      .catch((err) => toast.error(err.message))
      .finally(() => setBusy(false));
  }, []);
  // The matches are worked out when the tab is first opened, not with the page.
  useEffect(() => { if (tab === 'links' && !links) loadLinks(); }, [tab, links, loadLinks]);

  async function send(method, body, success, url = API) {
    setBusy(true);
    try {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Request failed'));
      const rechecked = json.rechecked ? Object.entries(json.rechecked).filter(([, n]) => n).map(([s, n]) => `${n} ${tr(STATE_LABELS[s] || s).toLowerCase()}`) : [];
      toast.success(`${success}${rechecked.length ? tr` Checked again: ${rechecked.join(', ')}.` : ''}`);
      load();
      refreshWaiting?.();
      return json;
    } catch (err) {
      toast.error(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  // Long lists go in batches, with the progress pop-up; the panel reloads when it closes.
  const run = (opts) => batch.run({ ...opts, after: (sent) => { opts.after?.(sent); load(); refreshWaiting?.(); } });

  // Every change asks first and says what will happen.
  const ask = (title, description, run, { reason = false, required = false, confirmText = tr('Confirm'), details } = {}) => setDialog({
    title, description, details, confirmText, required, inputType: reason ? undefined : 'none',
    placeholder: reason ? (required ? tr('Why (required)') : tr('Note (optional)')) : undefined,
    onSubmit: run,
  });

  if (!data) {
    return (
      <div className="space-y-4">
        <PageHeader title={title} />
        {feedback.message ? <ErrorBox error={feedback.message} onRetry={load} /> : <Loading className="h-64" />}
      </div>
    );
  }

  const newCompanies = data.companies.filter((c) => !c.confirmed_at);
  const newTypes = data.types.filter((t) => !t.confirmed_at);
  const kindOf = (t) => kinds[t.id] || t.proposed_kind;
  const totals = Object.fromEntries(data.totals.map((t) => [t.state, t]));
  const extraRows = Object.values(extra).reduce((n, v) => n + (v || 0), 0);
  // Things holding bills up, each fixed on its own tab.
  const stuck = data.stuck || [];
  const toReview = stuck.length + newCompanies.length + newTypes.length + data.held.length + data.missing.length + extraRows;
  const extrasLoaded = Object.values(extra).every((v) => v != null);
  const namesToLink = (data.notLinked.godowns || 0) + (data.notLinked.salesmen || 0);
  const status = health(data.sources);
  const counts = { names: namesToLink, products: data.notLinked.items, links: data.notLinked.dispatches };
  // Three tabs; the jobs of the open one sit under it. Review shows the menu badge's number.
  const groups = [
    [tr('Review'), REVIEW, waiting?.tally || toReview],
    [tr('Matching'), MATCHING, MATCHING.reduce((sum, key) => sum + (counts[key] || 0), 0)],
    [tr('Setup'), SETUP, 0],
  ];
  const group = [REVIEW, MATCHING, SETUP].find((keys) => keys.includes(tab));

  return (
    <div className="space-y-4">
      <PageHeader
        title={title}
        tabs={(
          <TabTrack aria-label={tr('Tally')}>
            {groups.map(([label, keys, n]) => (
              <button key={label} type="button" aria-pressed={keys === group} className={tabButtonClass(keys === group)}
                onClick={() => { if (keys !== group) openTab(keys.find((key) => counts[key]) || keys[0]); }}>
                {label}{n ? <span className="text-xs font-semibold tabular-nums text-muted-foreground">{count(n)}</span> : null}
              </button>
            ))}
          </TabTrack>
        )}
      />
      <div className={`text-[13px] text-muted-foreground ${CHIP_ROW_CLASS}`}>
        <button type="button" onClick={() => openTab('connection')} className="hit-area flex items-center gap-2 py-1 hover:underline">
          <span className={`h-2 w-2 rounded-full ${status.tone}`} />
          {data.sources.filter((s) => s.enabled).length > 1 ? tr('Tally PCs') : tr('Tally PC')} · {status.text}
        </button>
        {toLoad ? (
          <button type="button" onClick={() => openTab('godowns')} className="hit-area py-1 hover:underline">
            {tr`· To load: ${toLoad.loadFrom ? tr`on from ${day(toLoad.loadFrom)}` : tr('off')}`}
          </button>
        ) : null}
      </div>

      {group.length > 1 ? (
        <nav className={`tally-nav ${CHIP_ROW_CLASS}`} aria-label={groups.find(([, keys]) => keys === group)[0]}>
          {TABS.filter(({ key }) => group.includes(key)).map(({ key, label, icon: Icon }) => (
            <button key={key} type="button" aria-current={tab === key || undefined} onClick={() => openTab(key)}
              className="stock-control flex min-h-9 items-center gap-1.5 rounded-full border border-border px-3 text-[13px] hover:bg-muted">
              <Icon size={15} />{tr(label)}
              {counts[key] ? <span className="text-xs font-semibold tabular-nums text-muted-foreground">{count(counts[key])}</span> : null}
            </button>
          ))}
        </nav>
      ) : null}

      {tab === 'connection' ? (
        <Card icon={Plug} title={tr('Tally connection')}
          lead={tr('The Tally PC sends new sales, credit notes and transfers every two minutes. It only reads from Tally.')}
          how={tr('A small script on the PC running Tally reads new vouchers every two minutes and sends them here. It never writes to Tally. The app stores and checks each voucher. Stock moves only at godowns set to follow Tally (the Godowns tab); elsewhere it moves when a truck is loaded in the app. Each PC gets its own key, made below; switching a PC off makes the app refuse what it sends, and nothing stored is removed.')}>
          <div className="space-y-2">
            {data.sources.length ? (
              <p className="text-sm font-medium">
                {tr`${data.sources.filter((s) => s.enabled && pcStatus(s.last_seen_at) === 'online').length} of ${data.sources.filter((s) => s.enabled).length} PCs online`}
              </p>
            ) : null}
            {data.sources.length ? data.sources.map((s) => (
              <div key={s.id} className={`${ROW} flex flex-wrap items-center justify-between gap-2 ${s.enabled ? '' : 'opacity-60'}`}>
                <div className="text-sm">
                  <span className={`mr-2 rounded-full px-2 py-0.5 text-xs font-medium capitalize ${PC_BADGE[pcStatus(s.last_seen_at)]}`}>
                    {tr(pcStatus(s.last_seen_at))}
                  </span>
                  <span className="font-medium">{s.label}</span> <span className="text-slate-500">· {s.business_name}</span>
                  {s.pc_name ? (
                    <div className={SUBTLE}>
                      {tr`On PC ${s.pc_name} · `}{s.tally_url ? tr`Tally answering at ${s.tally_url}` : <span className="text-rose-700 dark:text-rose-400">{tr('no Tally answering')}</span>}
                    </div>
                  ) : null}
                  <div className={SUBTLE}>
                    {tr`Last seen ${when(s.last_seen_at)} · last sent ${when(s.last_push_at)}${s.last_seen_at ? tr` · script ${s.script_version || tr('from before 2026-12-10')}` : ''}`}
                    {s.company_open === false ? <span className="text-amber-700 dark:text-amber-400">{tr(' · Tally company not open on that PC')}</span> : null}
                    {!s.enabled ? tr(' · switched off') : ''}
                  </div>
                  {s.last_seen_at && !s.script_version ? (
                    <div className="text-xs text-amber-700 dark:text-amber-400">
                      {tr`That PC runs an old copy of the sync script that cannot update itself; the current one is ${TALLY_SCRIPT_VERSION}. Ask whoever installed it to install the new one.`}
                    </div>
                  ) : s.script_version && data.scriptRelease && data.scriptRelease > s.script_version ? (
                    <div className="text-xs text-amber-700 dark:text-amber-400">{tr`Version ${data.scriptRelease} is ready: that PC installs it at its next check-in.`}</div>
                  ) : null}
                  {s.last_error ? <div className="text-xs text-rose-700 dark:text-rose-400">{tr`Last problem (${when(s.last_error_at)}): ${s.last_error}`}</div> : null}
                </div>
                <button
                  type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                  onClick={() => ask(
                    s.enabled ? tr`Switch off "${s.label}"?` : tr`Switch on "${s.label}"?`,
                    s.enabled ? tr('The app will refuse what this PC sends until it is switched on again. Nothing stored is removed.') : tr('The app will accept what this PC sends again.'),
                    () => send('PATCH', { action: 'set_source_enabled', id: s.id, enabled: !s.enabled }, s.enabled ? tr('Switched off.') : tr('Switched on.'))
                  )}
                >
                  {s.enabled ? tr('Switch off') : tr('Switch on')}
                </button>
              </div>
            )) : <p className={SUBTLE}>{tr('No Tally PC connected yet.')}</p>}
          </div>

          <form
            className={`mt-4 flex flex-wrap items-end gap-2 ${ROW}`}
            onSubmit={(e) => {
              e.preventDefault();
              const business = data.businesses.find((b) => String(b.id) === form.businessId);
              ask(
                tr('Make a new connection?'),
                tr`A one-time key for "${form.label.trim()}" (${business?.trade_name || tr('pick a business')}). Vouchers it sends must carry GSTIN ${business?.gstin || '—'}. The key is shown once: paste it into the installer on the Tally PC.`,
                () => send('POST', form, tr('Connection made. Copy the key now: it is not shown again.')).then((json) => {
                  if (json) { setToken(json.token); setForm({ label: '', businessId: '' }); }
                })
              );
            }}
          >
            <div className="min-w-[12rem] flex-1">
              <label className={FORM_LABEL_CLASS} htmlFor="tally-label">{tr('New connection')}</label>
              <input id="tally-label" required value={form.label} placeholder={tr('Office server PC')} className={FORM_INPUT_CLASS}
                onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} />
            </div>
            <div>
              <label className={FORM_LABEL_CLASS} htmlFor="tally-business">{tr('Business')}</label>
              <SelectField id="tally-business" required value={form.businessId} className={FORM_INPUT_CLASS}
                onChange={(e) => setForm((f) => ({ ...f, businessId: e.target.value }))}>
                <option value="">{tr('Pick…')}</option>
                {data.businesses.map((b) => <option key={b.id} value={b.id}>{b.trade_name} ({b.gstin || tr('no GSTIN')})</option>)}
              </SelectField>
            </div>
            <button type="submit" disabled={busy} className={PILL_PRIMARY_BUTTON_CLASS}>{tr('Make key')}</button>
          </form>
          {token ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
              <code className="break-all text-xs">{token}</code>
              <button type="button" className={PILL_BUTTON_CLASS} onClick={() => (navigator.clipboard
                ? navigator.clipboard.writeText(token).then(() => toast.success(tr('Key copied.')), () => toast.error(tr('Could not copy: select the key and copy it by hand.')))
                : toast.error(tr('Could not copy: select the key and copy it by hand.')))}>
                <Copy className="h-3.5 w-3.5" />{tr(' Copy')}
              </button>
              <p className={`w-full ${SUBTLE}`}>{tr('Shown once. Anyone with this key can send vouchers for this business: keep it only on the Tally PC.')}</p>
            </div>
          ) : null}

          <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
            {Object.entries(STATE_LABELS).map(([s, label]) => (
              <div key={s}>
                <dt className={SUBTLE}>{tr(label)}</dt>
                <dd className="text-sm font-semibold tabular-nums">
                  {count(totals[s]?.n)}{totals[s]?.today ? <span className={`ml-1 font-normal ${SUBTLE}`}>{tr`+${count(totals[s].today)} today`}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : null}

      {tab === 'review' ? (
        <>
          <AutoAddCard ask={ask} openTab={openTab} onDone={() => { load(); refreshWaiting?.(); }} />
          {stuck.length ? (
            <Card icon={AlertTriangle} title={tr('Bill blockers')} n={stuck.length}
              lead={tr('Tally bills wait for these. Fix them first: the bills go on by themselves.')}>
              <div className={LIST_CLASS}>
                {stuck.map((s) => {
                  const { chip, why, action, go } = STUCK[s.kind];
                  return (
                    <div key={`${s.kind}|${s.name}`} className={`${rowClass(false)} md:grid-cols-[6rem_minmax(0,1fr)_auto]`}>
                      <span><Chip tone="amber">{tr(chip)}</Chip></span>
                      <span className="min-w-0"><span className="font-medium">{spaces(s.name)}</span><span className={`block ${SUBTLE}`}>{count(s.bills)} {s.bills === 1 ? tr('bill') : tr('bills')} · {tr(why)}</span></span>
                      {go ? <button type="button" className={PILL_BUTTON_CLASS} onClick={() => openTab(go, s)}>{tr(action)}</button> : null}
                    </div>
                  );
                })}
              </div>
            </Card>
          ) : null}

          {!toReview && extrasLoaded && waiting?.tally > 0 && (
            <button type="button" className={PILL_BUTTON_CLASS} onClick={() => { load(); refreshWaiting?.(); }}>
              <RefreshCw />{tr(' Refresh decisions')}
            </button>
          )}
          {/* ponytail: these three load when the tab opens, so their rows join the counts from then on. */}
          <ChangedAfterLoading ask={ask} onCount={onChanged} />
          <HeldSales run={run} onCount={onHeld} />
          <CountLaterCard ask={ask} onCount={onLater} />
          {!toReview && extrasLoaded && !waiting?.tally ? (
            <div className={CLASSES.card}>
              <p className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300"><ListChecks className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />{tr(' Nothing to review. Everything Tally sent checks out.')}</p>
            </div>
          ) : null}

          {newCompanies.length || newTypes.length ? (
            <Card title={tr('New in Tally: confirm what it is')} n={newCompanies.length + newTypes.length}
              lead={tr('Vouchers from a company or series nobody has confirmed are held. Confirming checks them again.')}>
              {newCompanies.map((c) => (
                <div key={c.id} className={`mb-2 flex flex-wrap items-center justify-between gap-2 ${ROW}`}>
                  <div className="text-sm"><span className="font-medium">{c.name}</span> <span className={SUBTLE}>{tr`books ${day(c.fy_start)} to ${day(c.fy_end)}`}</span></div>
                  <button type="button" disabled={busy} className={PILL_PRIMARY_BUTTON_CLASS}
                    onClick={() => ask(tr`Confirm the Tally company "${c.name}"?`,
                      tr`Its vouchers will be accepted for checking as the books of ${day(c.fy_start)} to ${day(c.fy_end)}. Held vouchers from it are checked again.`,
                      () => send('PATCH', { action: 'confirm_company', id: c.id }, tr('Company confirmed.')))}>
                    {tr('Confirm company')}
                  </button>
                </div>
              ))}
              {newTypes.length ? (
                <div className="space-y-2">
                  <h3 className={SECTION}>{tr('Series ')}<span className="font-normal text-slate-500">{newTypes.length}</span></h3>
                  <div className={`${LIST_CLASS} max-h-[28rem] overflow-y-auto`}>
                    <div className={`${HEAD_CLASS} sticky top-0 z-[1] md:grid-cols-[minmax(0,1fr)_14rem]`}><span>{tr('Series')}</span><span>{tr('What it is')}</span></div>
                    {newTypes.map((t) => (
                      <div key={t.id} className={`${rowClass(false)} md:grid-cols-[minmax(0,1fr)_14rem]`}>
                        <span className="min-w-0">
                          <span className="font-medium">{spaces(t.name)}</span>
                          <span className={`block ${SUBTLE}`}>{tr`under ${t.parent || '—'}`}</span>
                        </span>
                        <SelectField aria-label={tr`Meaning of ${t.name}`} value={kindOf(t)} className={FORM_INPUT_CLASS}
                          onChange={(e) => setKinds((k) => ({ ...k, [t.id]: e.target.value }))}>
                          {Object.entries(KIND_LABELS).map(([k, label]) => <option key={k} value={k}>{tr(label)}{k === t.proposed_kind ? tr(' (proposed)') : ''}</option>)}
                        </SelectField>
                      </div>
                    ))}
                  </div>
                  <button type="button" disabled={busy} className={PILL_PRIMARY_BUTTON_CLASS}
                    onClick={() => {
                      const n = Object.fromEntries(Object.keys(KIND_LABELS).map((k) => [k, newTypes.filter((t) => kindOf(t) === k).length]));
                      const changed = newTypes.filter((t) => kindOf(t) !== t.proposed_kind).length;
                      ask(tr`Confirm these ${newTypes.length} series?`,
                        tr`${Object.entries(n).filter(([, c]) => c).map(([k, c]) => `${c} ${tr(KIND_LABELS[k]).toLowerCase()}`).join(', ')}${changed ? tr`; ${changed} changed from the proposal` : ''}. Held vouchers are checked again.`,
                        () => send('PATCH', { action: 'confirm_types', types: newTypes.map((t) => ({ id: t.id, kind: kindOf(t) })) }, tr('Series confirmed.')));
                    }}>
                    {tr`Confirm ${newTypes.length} series`}
                  </button>
                </div>
              ) : null}
            </Card>
          ) : null}

          {data.held.length ? (
            <Card title={tr('Needs a decision')} n={data.held.length}
              lead={tr("Tally's own figures look wrong or unclear. Fix it in Tally, or decide here.")}
              how={tr('Fixing the voucher in Tally checks it again by itself. Otherwise accept it as it is (with a reason): the app then uses it with these problems, and holds it again if Tally changes it with a new problem. Or ignore it: it stays stored for the record, but the app never acts on it.')}>
              <div className={LIST_CLASS}>
                <div className={`${HEAD_CLASS} md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_auto]`}><span>{tr('Voucher')}</span><span>{tr('What looks wrong')}</span><span /></div>
                {data.held.map((v) => (
                  <div key={v.id} className={`${rowClass(false)} md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_auto]`}>
                    <div className="min-w-0 text-sm"><Voucher v={v} /></div>
                    <ul className="list-disc pl-4 text-xs text-slate-600 dark:text-slate-300">
                      {v.problems.map((p, i) => <li key={i}>{p.message}</li>)}
                    </ul>
                    <div className="flex flex-wrap gap-2 md:justify-end">
                      <button type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                        onClick={() => ask(tr`Accept ${spaces(v.voucher_type)} ${v.voucher_number} as it is?`,
                          tr('The app will use it with the problems above. If Tally changes it later with a new problem, it is held again.'),
                          (note) => send('PATCH', { action: 'accept', id: v.id, note }, 'Accepted.'), { reason: true, required: true, confirmText: tr('Accept') })}>
                        {tr('Accept as is')}
                      </button>
                      <button type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                        onClick={() => ask(tr`Ignore ${spaces(v.voucher_type)} ${v.voucher_number}?`,
                          tr('It stays stored for the record, but the app will never act on it, even if Tally changes it.'),
                          (note) => send('PATCH', { action: 'ignore', id: v.id, note }, 'Ignored.'), { reason: true, confirmText: tr('Ignore') })}>
                        {tr('Ignore')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}

          {data.missing.length ? (
            <Card title={tr('Gone from Tally')} n={data.missing.length}
              lead={tr('The script no longer finds these in Tally. Check Tally: confirm a deletion, or keep it.')}>
              <div className={LIST_CLASS}>
                {data.missing.map((v) => (
                  <div key={v.id} className={`${rowClass(gone.has(v.id))} grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,1fr)_auto]`}>
                    <RowCheck label={tr`Select ${spaces(v.voucher_type)} ${v.voucher_number}`} checked={gone.has(v.id)}
                      onChange={(on) => setGone((g) => { const next = new Set(g); if (on) next.add(v.id); else next.delete(v.id); return next; })} />
                    <div className="min-w-0 text-sm"><Voucher v={v} /> <span className={`block ${SUBTLE}`}>{tr`missing since ${when(v.missing_since)}`}</span></div>
                    <div className="col-span-2 flex gap-2 md:col-span-1">
                      <button type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                        onClick={() => ask(tr`Confirm ${spaces(v.voucher_type)} ${v.voucher_number} was deleted in Tally?`,
                          tr('It is kept for the record and marked deleted.'),
                          () => send('PATCH', { action: 'confirm_deleted', id: v.id }, tr('Marked deleted.')))}>
                        {tr('Deleted in Tally')}
                      </button>
                      <button type="button" disabled={busy} className={PILL_BUTTON_CLASS}
                        onClick={() => ask(tr`Keep ${spaces(v.voucher_type)} ${v.voucher_number}?`,
                          tr('The flag is cleared. If the next check still cannot find it, it comes back here.'),
                          () => send('PATCH', { action: 'keep', id: v.id }, 'Kept.'))}>
                        {tr('Still in Tally')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <SelectBar total={data.missing.length} selected={data.missing.filter((v) => gone.has(v.id)).length}
                onAll={(on) => setGone(on ? new Set(data.missing.map((v) => v.id)) : new Set())}>
                {[['confirm_deleted', tr('Deleted in Tally'), tr('marked deleted'), tr('Each is kept for the record and marked deleted.')],
                  ['keep', tr('Still in Tally'), 'kept', tr('The flags are cleared. Any the next check still cannot find come back here.')]].map(([action, label, done, what]) => {
                  const rows = data.missing.filter((v) => gone.has(v.id));
                  return rows.length ? (
                    <button key={action} type="button" className={PILL_BUTTON_CLASS}
                      onClick={() => ask(tr`${label}: ${rows.length} vouchers?`, `${rows.slice(0, 8).map((v) => `${spaces(v.voucher_type)} ${v.voucher_number}`).join(', ')}${rows.length > 8 ? tr` and ${rows.length - 8} more` : ''}. ${what}`,
                        () => run({ title: tr`${label}: ${rows.length} vouchers`, finish: (k) => `${k} ${done}.`, after: () => setGone(new Set()),
                          steps: [{ label: tr('Saving'), rows, size: 1, url: API, body: ([v]) => ({ action, id: v.id }) }] }))}>
                      {label} ({rows.length})
                    </button>
                  ) : null;
                })}
              </SelectBar>
            </Card>
          ) : null}
        </>
      ) : null}

      {tab === 'suppliers' ? <TallySuppliers ask={ask} run={run} /> : null}

      {tab === 'godowns' ? <><ToLoadCard ask={ask} onChange={loadToLoad} /><TallyGodowns ask={ask} run={run} /></> : null}

      {tab === 'names' ? <TallyNames ask={ask} send={send} run={run} /> : null}

      {tab === 'products' ? <TallyProducts aim={aim} startAt={stuck.some((s) => s.kind === 'item') ? 'items' : null} ask={ask} send={send} run={run} /> : null}

      {tab === 'customers' ? <><TallyCustomers aim={aim?.name} ask={ask} send={send} run={run} /><TallyCustomerExtras ask={ask} send={send} run={run} /></> : null}

      {tab === 'links' ? (
        <Card icon={Link2} title={tr('Dispatch links')} n={data.notLinked.dispatches}
          lead={tr('Dispatches typed before the sync, matched to their Tally sale. Nothing is linked until you confirm.')}
          how={tr("Each dispatch carries the Tally number staff typed. It is matched to the Tally sale with that number in the same series, invoiced within 7 days. Linked, the dispatch's invoice number opens the Tally invoice, and the invoice lists the dispatch.")}>
          <button type="button" disabled={busy} className={PILL_BUTTON_CLASS} onClick={loadLinks}>
            <RefreshCw className={`h-3.5 w-3.5 ${busy && !links ? 'animate-spin' : ''}`} /> {links ? tr('Find again') : tr('Finding…')}
          </button>
          {links ? <LinkLists links={links} picked={picked} setPicked={setPicked} busy={busy} ask={ask}
            link={(pairs, success) => (pairs.length === 1
              ? send('PATCH', { action: 'link_dispatches', links: pairs }, success).then((json) => { if (json) loadLinks(); })
              : run({ title: tr`Linking ${pairs.length} dispatches`, finish: (k) => tr`${k} dispatches linked.`, after: loadLinks,
                steps: [{ label: tr('Linking'), rows: pairs, size: 500, url: API, body: (b) => ({ action: 'link_dispatches', links: b }) }] }))} /> : null}
        </Card>
      ) : null}

      <ReasonDialog request={dialog} onClose={() => setDialog(null)} />
      <BatchDialog job={batch.job} onClose={batch.close} onStop={batch.stop} />
    </div>
  );
}

const SAMPLE = 100;

function LinkLists({ links, picked, setPicked, busy, ask, link }) {
  // "Customer looks different" rows start ticked (Tally's number is final); this holds the ones a person unticked.
  const [unticked, setUnticked] = useState(new Set());
  const agree = links.exact.filter((m) => m.nameAgrees);
  const differ = links.exact.filter((m) => !m.nameAgrees);
  const d = (x) => tr`${x.number || `#${x.id}`} (Tally no. ${x.tallyNumber}, ${day(x.date)}${x.customer ? `, ${x.customer}` : ''})`;
  const v = (x) => `${x.number} · ${day(x.date)} · ${spaces(x.party)} · ${rupees(x.total)}`;
  const WHY = {
    prefix: tr('Branch prefix left off or different (BHM/, AHM/)'),
    late: tr('Loaded 8–31 days after the invoice'),
  };
  const PAIR = 'md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]';
  const head = (cols, a, b) => <div className={`${HEAD_CLASS} sticky top-0 z-[1] ${cols}`}>{a}{b}</div>;
  const list = (pairs) => `${pairs.slice(0, 8).map((p) => p.text).join('; ')}${pairs.length > 8 ? tr`; and ${pairs.length - 8} more` : ''}.`;
  const confirmPairs = (pairs) => ask(tr`Link ${pairs.length === 1 ? tr('this dispatch') : tr`${pairs.length} dispatches`}?`, list(pairs),
    () => link(pairs.map(({ dispatchId, voucherId }) => ({ dispatchId, voucherId })), pairs.length === 1 ? 'Linked.' : tr`${pairs.length} dispatches linked.`));

  const pickList = (title, note, rows) => {
    if (!rows.length) return null;
    const chosen = rows.filter((m) => picked[m.dispatch.id]).map((m) => {
      const x = m.vouchers.find((o) => String(o.id) === String(picked[m.dispatch.id]));
      return { dispatchId: m.dispatch.id, voucherId: x.id, text: `${d(m.dispatch)} → ${v(x)}` };
    });
    return (
      <div>
        <h3 className={SECTION}>{title}</h3>
        {note ? <p className={SUBTLE}>{note}</p> : null}
        <div className={`mt-2 max-h-[32rem] overflow-y-auto ${LIST_CLASS}`}>
          {head(`${PAIR}`, <span>{tr('Dispatch')}</span>, <span>{tr('Tally sale')}</span>)}
          {rows.map((m) => (
            <div key={m.dispatch.id} className={`${rowClass(Boolean(picked[m.dispatch.id]))} ${PAIR}`}>
              <div className="min-w-0 text-xs">
                <div className="font-medium text-slate-800 dark:text-slate-100">{d(m.dispatch)}</div>
                {m.why ? <Chip tone="amber">{WHY[m.why]}</Chip> : null}
              </div>
              <SelectField aria-label={tr('Tally sale')} value={picked[m.dispatch.id] || ''} className={FORM_INPUT_CLASS}
                onChange={(e) => setPicked((p) => ({ ...p, [m.dispatch.id]: e.target.value }))}>
                <option value="">{tr('Pick the Tally sale…')}</option>
                {m.vouchers.map((x) => <option key={x.id} value={x.id}>{v(x)}</option>)}
              </SelectField>
            </div>
          ))}
        </div>
        {chosen.length ? (
          <SelectBar total={chosen.length} selected={chosen.length} label={tr('Picked')} onAll={(on) => { if (!on) setPicked((p) => Object.fromEntries(Object.entries(p).filter(([id]) => !rows.some((m) => String(m.dispatch.id) === id)))); }}>
            <button type="button" disabled={busy} className={PILL_PRIMARY_BUTTON_CLASS} onClick={() => confirmPairs(chosen)}>{tr`Link ${chosen.length} picked`}</button>
          </SelectBar>
        ) : null}
      </div>
    );
  };

  const differTicked = differ.filter((m) => !unticked.has(m.dispatch.id));
  return (
    <div className="mt-4 space-y-6">
      <div>
        <h3 className={SECTION}>{tr`One match each (${links.exact.length})`}</h3>
        <p className={SUBTLE}>{tr('Same series and number, invoice within 7 days of the dispatch.')}</p>
        {agree.length ? (
          <>
            <h4 className="mt-3 flex items-center gap-2 text-xs font-semibold"><Chip tone="green">{tr('Customer agrees')}</Chip> {count(agree.length)}</h4>
            <div className={`mt-2 max-h-80 overflow-y-auto ${LIST_CLASS}`}>
              {head(PAIR, <span>{tr('Dispatch')}</span>, <span>{tr('Tally sale')}</span>)}
              {agree.slice(0, SAMPLE).map((m) => (
                <div key={m.dispatch.id} className={`${rowClass(false)} ${PAIR} text-xs`}>
                  <span className="min-w-0">{d(m.dispatch)}</span>
                  <b className="min-w-0 font-medium">{v(m.voucher)}</b>
                </div>
              ))}
            </div>
            {agree.length > SAMPLE ? <p className={`mt-1 ${SUBTLE}`}>{tr`The first ${SAMPLE} of ${count(agree.length)}, to look over.`}</p> : null}
            <button type="button" disabled={busy} className={`mt-2 ${PILL_PRIMARY_BUTTON_CLASS}`}
              onClick={() => ask(tr`Link all ${agree.length} dispatches?`,
                tr("Each is linked to the Tally sale with the same number, dated within 7 days, whose party matches the dispatch's customer."),
                () => link(agree.map((m) => ({ dispatchId: m.dispatch.id, voucherId: m.voucher.id })), tr`${agree.length} dispatches linked.`))}>
              {tr`Link all ${count(agree.length)}`}
            </button>
          </>
        ) : null}
        {differ.length ? (
          <>
            <h4 className="mt-6 flex items-center gap-2 text-xs font-semibold"><Chip tone="amber">{tr('Customer looks different')}</Chip> {count(differ.length)}</h4>
            <p className={SUBTLE}>{tr("The number fits, but the app customer and the Tally party don't look alike. Tally's number is final: the invoice keeps Tally's party and shows the dispatch customer as delivered to. Untick a row only if the typed number is wrong.")}</p>
            <div className={`mt-2 max-h-[32rem] overflow-y-auto ${LIST_CLASS}`}>
              {head(`md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)]`, <><span /><span>{tr('Dispatch')}</span></>, <span>{tr('Tally sale')}</span>)}
              {differ.map((m) => (
                <label key={m.dispatch.id} className={`${rowClass(!unticked.has(m.dispatch.id))} cursor-pointer grid-cols-[auto_minmax(0,1fr)] text-xs md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)]`}>
                  <RowCheck label={tr`Select dispatch ${m.dispatch.number || m.dispatch.id}`} checked={!unticked.has(m.dispatch.id)}
                    onChange={(on) => setUnticked((t) => { const next = new Set(t); if (on) next.delete(m.dispatch.id); else next.add(m.dispatch.id); return next; })} />
                  <span className="min-w-0">{d(m.dispatch)}</span>
                  <b className="col-start-2 min-w-0 font-medium md:col-start-auto">{v(m.voucher)}</b>
                </label>
              ))}
            </div>
            <SelectBar total={differ.length} selected={differTicked.length}
              onAll={(on) => setUnticked(on ? new Set() : new Set(differ.map((m) => m.dispatch.id)))}>
              {differTicked.length ? (
                <button type="button" disabled={busy} className={PILL_PRIMARY_BUTTON_CLASS}
                  onClick={() => confirmPairs(differTicked.map((m) => ({ dispatchId: m.dispatch.id, voucherId: m.voucher.id, text: `${d(m.dispatch)} → ${v(m.voucher)}` })))}>
                  {tr`Link ${differTicked.length}`}
                </button>
              ) : null}
            </SelectBar>
          </>
        ) : null}
        {!links.exact.length ? <p className={SUBTLE}>{tr('None.')}</p> : null}
      </div>

      {pickList(tr`More than one Tally sale fits (${links.choose.length})`, null, links.choose)}
      {pickList(tr`Possible match: please check (${links.suggest.length})`,
        tr('The typed Tally number has no exact match, but this sale fits it nearly. Compare the customer before linking.'),
        links.suggest)}

      <div>
        <h3 className={SECTION}>{tr`No Tally sale found (${count(links.noneCount)})`}</h3>
        <p className={SUBTLE}>{tr('Usually a typing slip in the Tally number, or a sale not in the Tally books loaded so far. Listed only.')}</p>
        {links.none.length ? (
          <div className={`mt-2 max-h-64 overflow-y-auto ${LIST_CLASS}`}>
            {links.none.map((x) => <div key={x.id} className={`${rowClass(false)} text-xs`}>{d(x)}</div>)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
