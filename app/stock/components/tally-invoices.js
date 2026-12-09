'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { SelectField } from '@/components/ui/select';
import PaginationControls from '@/components/ui/pagination-controls';
import { getPageCount } from '@/lib/pagination';
import { FORM_INPUT_CLASS, formatDateTime } from '../lib/stock-utils';
import { ErrorBox } from './error-box';

// Invoices → From Tally. Read-only: what the Tally sync stored. No payment status (payments live only in Tally).
const rupees = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const spaces = (s) => String(s || '').replace(/\s{2,}/g, ' · ').trim();
const qty = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
const KIND = { sale: 'Sale', credit_note: 'Credit note' };
const TAG = 'rounded-md px-2 py-0.5 text-xs font-medium';

export function TallyInvoices({ openId = null }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [differs, setDiffers] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState({ invoices: [], total: 0, differsCount: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openingId, setOpeningId] = useState(openId);

  useEffect(() => { const timer = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300); return () => clearTimeout(timer); }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (query) params.set('search', query);
    if (kind) params.set('kind', kind);
    if (differs) params.set('differs', '1');
    setLoading(true);
    fetch(`/api/stock/tally-invoices?${params}`, { signal: controller.signal })
      .then(async (res) => { const json = await res.json(); if (!res.ok) throw new Error(json.error || 'Could not load'); return json; })
      .then((json) => { setData(json); setError(''); })
      .catch((err) => { if (err.name !== 'AbortError') setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, kind, differs, page, pageSize]);

  return (
    <section className="glass-panel overflow-hidden rounded-lg">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tally number or party"
            aria-label="Search Tally invoices" className={`${FORM_INPUT_CLASS} pl-9`} />
        </div>
        <SelectField aria-label="Kind" value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }} className={`${FORM_INPUT_CLASS} w-40`}>
          <option value="">Sales and credit notes</option>
          <option value="sale">Sales</option>
          <option value="credit_note">Credit notes</option>
        </SelectField>
        <button type="button" aria-pressed={differs} onClick={() => { setDiffers((v) => !v); setPage(1); }}
          className={`${TAG} border ${differs ? 'border-amber-500 bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'border-border text-slate-600 dark:text-slate-300'}`}>
          Customer differs ({data.differsCount})
        </button>
      </div>
      {differs ? (
        <p className="border-b border-border px-4 py-2 text-xs text-slate-500">
          Linked to an app dispatch whose customer doesn&apos;t look like the Tally party. Open one to compare.
        </p>
      ) : null}
      {error ? <div className="p-4"><ErrorBox error={error} /></div> : null}
      {!loading && !data.invoices.length && !error ? <p className="p-6 text-sm text-slate-500">No Tally invoices match.</p> : null}
      <ul className="divide-y divide-border">
        {data.invoices.map((v) => (
          <li key={v.id}>
            <button type="button" onClick={() => setOpeningId(v.id)}
              className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-muted/50">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{v.voucher_number}</span>
                  <span className="text-xs text-slate-500">{KIND[v.kind]} · {v.voucher_type}</span>
                  {v.customerDiffers ? <span className={`${TAG} bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300`}>Customer differs</span> : null}
                  {v.deleted ? <span className={`${TAG} bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300`}>Deleted in Tally</span> : null}
                  {v.state === 'held' ? <span className={`${TAG} bg-muted`}>Held</span> : null}
                </div>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{spaces(v.party_ledger)}</p>
                <p className="text-xs text-slate-500">
                  {formatDateTime(v.date)}
                  {v.kind === 'sale' ? ` · ${v.dispatches ? `${v.dispatches} dispatch${v.dispatches === 1 ? '' : 'es'}` : 'no dispatch'}` : ''}
                </p>
              </div>
              <span className="text-sm font-semibold tabular-nums">{rupees(v.grand_total)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="border-t border-border px-4 py-3">
        <PaginationControls page={page} pageCount={getPageCount(data.total, pageSize)} total={data.total} pageSize={pageSize}
          onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>
      <TallyInvoiceSheet id={openingId} onClose={() => setOpeningId(null)} />
    </section>
  );
}

function TallyInvoiceSheet({ id, onClose }) {
  const [state, setState] = useState({ loading: false, error: '', doc: null });

  useEffect(() => {
    if (!id) return undefined;
    const controller = new AbortController();
    setState({ loading: true, error: '', doc: null });
    fetch(`/api/stock/tally-invoices/${id}`, { signal: controller.signal })
      .then(async (res) => { const json = await res.json(); if (!res.ok) throw new Error(json.error || 'Could not load'); return json; })
      .then((doc) => setState({ loading: false, error: '', doc }))
      .catch((err) => { if (err.name !== 'AbortError') setState({ loading: false, error: err.message, doc: null }); });
    return () => controller.abort();
  }, [id]);

  const { doc } = state;
  const inv = doc?.invoice;
  return (
    <Sheet open={Boolean(id)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className="w-full max-w-none overflow-y-auto bg-white dark:bg-slate-950 md:w-[70vw] md:max-w-[900px]">
        <SheetHeader className="border-b border-border pb-4">
          <SheetTitle className="text-base">{inv ? `Tally ${inv.voucher_number}` : 'Tally invoice'}</SheetTitle>
          <SheetDescription className="text-xs">
            {inv ? `${KIND[inv.kind]} · ${inv.voucher_type} · ${formatDateTime(inv.date)}` : 'As the Tally sync stored it.'}
          </SheetDescription>
        </SheetHeader>
        {state.error ? <div className="p-4"><ErrorBox error={state.error} /></div> : null}
        {state.loading ? <p className="p-4 text-sm text-slate-500">Loading…</p> : null}
        {inv ? (
          <div className="space-y-5 p-4 text-sm">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {[
                ['Party', spaces(inv.party_ledger)],
                ['Party GSTIN', inv.party_gstin],
                ['Place of supply', inv.place_of_supply],
                ['Vehicle', inv.vehicle],
                ['Salesperson', inv.salesman_raw],
                ['Original invoice', inv.reference],
                ['Address', inv.address.join(', ')],
                ['Narration', inv.narration],
              ].filter(([, value]) => value).map(([label, value]) => (
                <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd>{value}</dd></div>
              ))}
            </dl>
            {inv.deleted_in_tally_at ? <p className="text-sm text-rose-700 dark:text-rose-400">Deleted in Tally.</p> : null}

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Items</h3>
              {inv.lines_loaded ? (
                <div className="mt-2 overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 text-left text-slate-500">
                      <tr><th className="px-3 py-2">Item</th><th className="px-3 py-2">Godown</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Rate</th><th className="px-3 py-2 text-right">GST</th><th className="px-3 py-2 text-right">Amount</th></tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {doc.lines.map((l) => (
                        <tr key={`${l.line_no}-${l.batch_no}`}>
                          <td className="px-3 py-2">{spaces(l.tally_item)}</td>
                          <td className="px-3 py-2">{l.godown || '—'}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{qty(l.qty)} {l.unit}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{rupees(l.rate)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{l.gst_rate != null ? `${Number(l.gst_rate)}%` : '—'}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{rupees(l.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-1 text-xs text-slate-500">Item lines not loaded: this invoice came from the year&apos;s history, which holds the header only.</p>
              )}
            </div>

            {inv.lines_loaded ? (
              <dl className="ml-auto max-w-xs space-y-1 text-xs">
                <div className="flex justify-between"><dt>Taxable</dt><dd className="tabular-nums">{rupees(inv.taxable)}</dd></div>
                {inv.charges.map((c) => (
                  <div key={c.name} className="flex justify-between"><dt>{spaces(c.name)}</dt><dd className="tabular-nums">{rupees(c.amount)}</dd></div>
                ))}
              </dl>
            ) : null}
            <div className="ml-auto flex max-w-xs justify-between text-sm font-semibold"><span>Total</span><span className="tabular-nums">{rupees(inv.grand_total)}</span></div>

            {inv.kind === 'sale' ? (
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">App dispatches</h3>
                {doc.dispatches.length ? (
                  <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
                    {doc.dispatches.map((d) => (
                      <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                        <span>
                          <Link href={`/stock?view=dispatches&entityType=outbound_shipment&entityId=${d.id}`} className="font-medium hover:underline">{d.shipment_number}</Link>
                          {' · '}{formatDateTime(d.date)} · {d.customer || '—'}
                        </span>
                        <span className="flex items-center gap-2">
                          {d.customerDiffers ? <span className={`${TAG} bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300`}>Customer differs</span> : null}
                          <span className="text-slate-500">{d.approval_status}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-1 text-xs text-slate-500">No app dispatch linked.</p>}
              </div>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
