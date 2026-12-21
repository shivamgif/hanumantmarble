'use client';

// Tally invoices as "To load" dispatches (Phase 4A): the loaders' list, the
// Load sheet's lines and bar, and the "Matches Tally" line approvers read.
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useFormContext, useWatch } from 'react-hook-form';
import { AlertTriangle, CheckCircle2, Search, Send, Truck } from 'lucide-react';
import { isOverStock } from '@/lib/stock-piece-balance';
import { atGodown } from '@/lib/location-stock.mjs';
import { unitTotals } from '@/lib/tally-drafts.mjs';
import { tidyName } from '@/lib/tally-display.mjs';
import { itemStockSummary, SaveKey } from './stock-form-fields';
import { EmptyList } from './list-tools';
import { FORM_INPUT_CLASS, PANEL_SECTION_CLASS, PILL_PRIMARY_BUTTON_CLASS, SUBMIT_BUTTON_CLASS } from '../lib/stock-utils';

const fill = (text, values) => String(text || '').replace(/\{(\w+)\}/g, (_, k) => values[k] ?? '');
const day = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '');

/** "30 Boxes + 10 Bags" from unitTotals. */
export function qtyText(totals, tc) {
  const label = { box: tc.boxes, piece: tc.pieces, bag: tc.bagsTab, sqft: 'sqft', broken: tc.brokenShort };
  return Object.entries(totals).filter(([, n]) => n > 0)
    .map(([unit, n]) => `${n.toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${label[unit]}`).join(' + ');
}

const listTotals = (row) => ({ box: row.box || 0, piece: row.pcs || 0, bag: row.bags || 0, sqft: row.sqft || 0, broken: row.broken || 0 });
const age = (n, tc) => (n <= 0 ? tc.toLoadToday : fill(tc.toLoadDays, { n }));

/** What to sort out before a bill loads cleanly, or [] when it is ready. */
const reasons = (row, tc) => [
  ...(row.short || []).map((s) => fill(tc.toLoadShort, s)),
  row.customer_id == null ? tc.toLoadNoCustomer : null,
].filter(Boolean);

/** Why a Tally bill is not in To load at all. */
const blockedWhy = (bill, tc) => [
  bill.held ? tc.toLoadHeld : null,
  bill.items.length ? fill(tc.toLoadNoProduct, { items: bill.items.map(tidyName).join(', ') }) : null,
  bill.part_qty.length ? fill(tc.toLoadPartQty, { items: bill.part_qty.map(tidyName).join(', ') }) : null,
].filter(Boolean).join(' · ');

const GROUP_CLASS = 'border-b border-border bg-muted/60 px-4 py-2 text-xs font-semibold text-foreground';

/** The To load tab: bills that can go now first, then the rest with why; oldest first in each. One Load button per Tally invoice. */
export function ToLoadList({ toLoad, onLoad, onOpen, tc, t, canApprove }) {
  const [search, setSearch] = useState('');
  const blocked = toLoad.blocked || [];
  const [ready, others] = useMemo(() => {
    const q = search.trim().toLowerCase();
    const found = toLoad.items.filter((r) => !q || [r.invoice_number, r.customer_name, r.phone, r.area].some((v) => String(v || '').toLowerCase().includes(q)));
    const isReady = (r) => !r.short?.length && r.customer_id != null;
    return [found.filter(isReady), found.filter((r) => !isReady(r))];
  }, [toLoad.items, search]);

  const rowView = (row) => (
    <div key={row.id} className="grid gap-2 border-b border-border px-4 py-3 transition-colors last:border-b-0 hover:bg-muted/50 md:grid-cols-[8rem_minmax(0,1.2fr)_minmax(0,1fr)_10rem_6.5rem] md:items-center md:gap-4">
      <button type="button" onClick={() => onOpen(row)} className="flex items-baseline justify-between gap-2 text-left md:block">
        <span className="block text-sm font-semibold tabular-nums text-foreground">{row.invoice_number}</span>
        <span className={`text-xs ${row.age_days >= 2 ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
          {day(row.date)} · {age(row.age_days, tc)}
        </span>
      </button>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-foreground">{row.customer_name || '—'}</p>
        <p className="truncate text-xs text-muted-foreground">{[row.area, row.phone].filter(Boolean).join(' · ')}</p>
      </div>
      <div className="min-w-0">
        <p className="text-sm tabular-nums text-foreground">{qtyText(listTotals(row), tc)}</p>
        <p className="text-xs text-muted-foreground">
          {fill(tc.toLoadItems, { n: row.lines })}{row.truck ? <> · <Truck className="inline h-3 w-3" /> {row.truck}</> : null}
        </p>
        {reasons(row, tc).map((why) => <p key={why} className="text-xs font-medium text-amber-700 dark:text-amber-400">{why}</p>)}
        {row.rejected_note ? <p className="text-xs font-medium text-rose-700 dark:text-rose-400">{fill(tc.toLoadRejected, { reason: row.rejected_note })}</p> : null}
      </div>
      <p className="truncate text-xs text-muted-foreground md:text-sm md:text-foreground">
        {[row.salesperson_name, row.location_name].filter(Boolean).join(' · ')}
      </p>
      <button type="button" onClick={() => onLoad(row)} className={`${PILL_PRIMARY_BUTTON_CLASS} w-full justify-center`}>
        <Truck className="h-4 w-4" /> {tc.toLoadLoad}
      </button>
    </div>
  );

  return (
    <section id="to-load" className={PANEL_SECTION_CLASS}>
      <div className="sticky top-0 z-10 border-b border-border bg-card px-4 py-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tc.toLoadSearch} className={`${FORM_INPUT_CLASS} pl-10`} />
        </div>
      </div>
      {!ready.length && !others.length ? <EmptyList message={tc.toLoadEmpty} /> : (
        <div>
          <div className="hidden grid-cols-[8rem_minmax(0,1.2fr)_minmax(0,1fr)_10rem_6.5rem] gap-4 bg-muted px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground md:grid">
            <span>{tc.invoiceNoLabel}</span>
            <span>{t('customer')}</span>
            <span>{t('items')}</span>
            <span>{t('salesperson')}</span>
            <span />
          </div>
          {ready.length ? <h3 className={GROUP_CLASS}>{fill(tc.toLoadReady, { n: ready.length })}</h3> : null}
          {ready.map(rowView)}
          {others.length ? <h3 className={GROUP_CLASS}>{fill(tc.toLoadNotReady, { n: others.length })}</h3> : null}
          {others.map(rowView)}
        </div>
      )}
      {canApprove && blocked.length ? (
        <div className="border-t border-border">
          <h3 className={GROUP_CLASS}>{fill(tc.toLoadBlocked, { n: blocked.length })}</h3>
          {blocked.map((bill) => (
            <div key={bill.id} className="grid gap-1 border-b border-border px-4 py-3 text-sm md:grid-cols-[8rem_minmax(0,1.2fr)_minmax(0,1.6fr)] md:gap-4">
              <Link href={`/stock/invoices/tally/${bill.id}`} className="font-semibold tabular-nums hover:underline">
                {bill.number} <span className="text-xs font-normal text-muted-foreground">{day(bill.date)}</span>
              </Link>
              <span className="truncate">{bill.party}</span>
              <span className="text-xs font-medium text-amber-700 dark:text-amber-400">{blockedWhy(bill, tc)}</span>
            </div>
          ))}
          <p className="px-4 py-3 text-sm"><Link href="/stock/tally?tally=review" className="font-medium text-brand-primary hover:underline">{tc.toLoadFix}</Link></p>
        </div>
      ) : null}
    </section>
  );
}

/** The top of the Load sheet: which Tally invoice, and anything to check first. */
export function LoadBanner({ load, tc }) {
  const { tally } = load;
  if (!tally) return null;
  const party = [tally.partyName, tally.partyArea].filter(Boolean).join(', ');
  return (
    <div className="mt-6 space-y-2">
      <p className="rounded-lg border border-border bg-muted px-4 py-3 text-sm text-foreground">
        {fill(tc.toLoadBanner, { number: tally.number, date: day(tally.date), party })}
      </p>
      {load.rejectedNote ? <p className="rounded-lg border border-rose-500/40 px-4 py-2 text-sm text-rose-700 dark:text-rose-300">{fill(tc.toLoadRejected, { reason: load.rejectedNote })}</p> : null}
      {!tally.customerLinked ? <p className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5" /> {tc.toLoadCheckCustomer}</p> : null}
    </div>
  );
}

const QTY_FIELD = (row) => (row.itemCategory === 'stone' ? 'qtySqft' : row.itemCategory === 'bag' ? 'qtyBags' : row.fromBroken ? 'loadedBrokenQty' : 'loadedWholeQty');
const unitOf = (row, tc, item) => (row.fromBroken ? tc.brokenShort : row.itemCategory === 'bag' ? (item?.unit_label || tc.bagsTab) : row.itemCategory === 'stone' ? 'sqft' : row.sellUnit === 'piece' ? tc.pieces : tc.boxes);

/** One line of the Load sheet: what Tally billed, what is left, and how much goes on this truck. */
export function LoadLineRow({ index, info, allItems, godown, tc }) {
  const { control, setValue, register } = useFormContext();
  const row = useWatch({ control, name: `items.${index}` }) || {};
  const field = QTY_FIELD(row);
  const listed = (allItems || []).find((item) => String(item.id) === String(row.itemId));
  const here = godown ? atGodown(listed, godown.id) : listed;
  const over = here && !row.skip && isOverStock(row, here);
  const unit = unitOf(row, tc, listed);
  const set = (qty, skip) => {
    setValue(`items.${index}.${field}`, String(qty), { shouldDirty: true, shouldValidate: true });
    setValue(`items.${index}.skip`, skip, { shouldDirty: true, shouldValidate: true });
  };
  const chip = (active) => `h-9 sm:h-7 rounded-md px-3 text-xs transition-colors ${active ? 'glass-chip font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'}`;
  const full = !row.skip && Number(row[field]) === info.left;

  return (
    <div className="rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">
            {row.itemLabel || '—'}
            {row.fromBroken ? <span className="ml-2 rounded-md border border-amber-500/60 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">{tc.brokenStockSale}</span> : null}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {fill(tc.toLoadBilled, { billed: `${info.billed} ${unit}`, left: `${info.left} ${unit}` })}
            {row.ratePerUnit ? ` · ₹${Number(row.ratePerUnit).toLocaleString('en-IN')} / ${unit}` : ''}
          </p>
          {here ? (
            <p role="status" className={`mt-1 text-xs ${over ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
              {fill(tc.inStockAt, { godown: godown?.name })} {itemStockSummary(here)}{over ? ` · ${tc.overStock}` : ''}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {row.skip ? (
            <span className="text-xs font-medium text-muted-foreground">{tc.toLoadStays}</span>
          ) : (
            <input
              type="number"
              min="0"
              step={row.itemCategory === 'stone' ? '0.001' : '1'}
              max={info.left}
              aria-label={`${row.itemLabel} (${unit})`}
              className={`${FORM_INPUT_CLASS} w-24 text-right tabular-nums`}
              {...register(`items.${index}.${field}`)}
            />
          )}
          <div role="group" className="flex h-11 sm:h-9 items-center gap-1 rounded-lg bg-muted p-1">
            <button type="button" aria-pressed={full} onClick={() => set(info.left, false)} className={chip(full)}>{tc.toLoadAll}</button>
            <button type="button" aria-pressed={Boolean(row.skip)} onClick={() => set(0, true)} className={chip(row.skip)}>{tc.toLoadNone}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The Load sheet's bottom bar: what this truck takes, what stays, and the send button. */
export function LoadBar({ lines, submitting, disabled, tc }) {
  const { control } = useFormContext();
  const rows = useWatch({ control, name: 'items' }) || [];
  const loading = unitTotals(rows.filter((r) => !r.skip).map(numeric));
  const total = unitTotals(lines);
  const rest = Object.fromEntries(Object.entries(total).map(([u, n]) => [u, Math.max(0, Math.round((n - loading[u]) * 1000) / 1000)]));
  const restText = qtyText(rest, tc);
  const text = restText
    ? fill(tc.toLoadLoadingPart, { qty: qtyText(loading, tc) || '0', total: qtyText(total, tc), rest: restText })
    : fill(tc.toLoadLoadingAll, { qty: qtyText(loading, tc) });
  return (
    <div className="sticky bottom-0 z-10 -mx-6 mt-6 flex flex-col gap-3 sm:flex-row sm:items-center border-t border-border bg-card/95 px-6 py-4 backdrop-blur">
      <p className="min-w-0 flex-1 text-sm font-medium tabular-nums text-foreground" role="status">{text}</p>
      <button type="submit" disabled={disabled} className={`${SUBMIT_BUTTON_CLASS} shrink-0 sm:w-auto sm:min-w-48`}>
        <Send className="h-5 w-5" />
        {submitting ? tc.submitting : tc.toLoadSend}
        <SaveKey />
      </button>
    </div>
  );
}

/** The invoice's goods billed at other godowns: they leave those godowns through Tally, not on this truck. */
export function ElsewhereNote({ lines, tc }) {
  if (!lines?.length) return null;
  const text = lines.map((l) => `${tidyName(l.item)} ${+Number(l.qty).toFixed(3)} ${l.unit || ''}`.trim());
  const godowns = [...new Set(lines.map((l) => l.godown))].join(', ');
  return (
    <p className="mt-4 rounded-lg border border-border bg-muted/60 px-4 py-3 text-sm text-slate-600 dark:text-slate-300">
      {fill(tc.toLoadElsewhere, { godown: godowns, items: text.join(', ') })}
    </p>
  );
}

// Form rows carry text: read them as the numbers unitTotals adds.
const numeric = (r) => ({ ...r, loadedWholeQty: Number(r.loadedWholeQty) || 0, loadedBrokenQty: Number(r.loadedBrokenQty) || 0, qtyBags: Number(r.qtyBags) || 0, qtySqft: Number(r.qtySqft) || 0 });

/** For approvers: does this dispatch fit its Tally invoice? */
export function TallyCheckLine({ tally, tc }) {
  if (!tally) return null;
  const bad = tally.deleted || !tally.fits;
  const rest = qtyText(unitTotals(tally.after || []), tc);
  const text = tally.deleted ? fill(tc.deletedInTally, { number: tally.number })
    : !tally.fits ? fill(tc.differsTally, { number: tally.number })
      : `${fill(tc.matchesTally, { number: tally.number })}${rest ? ` · ${fill(tc.matchesTallyRest, { rest })}` : ''}`;
  return (
    <div className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-sm ${bad ? 'border-rose-500/40 text-rose-700 dark:text-rose-300' : 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300'}`}>
      {bad ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
      <span>{text}{tally.changed && !tally.deleted ? ` ${fill(tc.changedInTally, { number: tally.number })}` : ''}</span>
    </div>
  );
}
