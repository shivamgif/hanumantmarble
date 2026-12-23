import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownWideNarrow, Pencil, Search, X } from 'lucide-react';
import { approvalQueue } from '@/lib/approval-queue.mjs';
import { paginateRows } from '@/lib/pagination';
import PaginationControls from '@/components/ui/pagination-controls';
import { SwipeAction, SwipeRow } from '@/components/ui/swipe-row';
import { FORM_INPUT_CLASS, LIST_HEAD_CLASS, LIST_TOOLBAR_CLASS, PILL_BUTTON_CLASS } from '../lib/stock-utils';
import { formatDay, formatDayTime } from '@/lib/dates.mjs';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function WaitingTime({ submitted, time, hi }) {
  if (!Number.isFinite(time)) return null;
  const hours = Math.max(0, Math.floor((Date.now() - time) / 3600000));
  const relative = hours >= 24 ? Math.floor(hours / 24) + (hi ? ' दिन' : 'd') : (hours || '<1') + (hi ? ' घंटे' : 'h');
  return <time dateTime={submitted} title={formatDayTime(time)}>
    {hi ? relative + ' से लंबित' : 'Waiting ' + relative}
  </time>;
}

function Quantities({ item, hi }) {
  const parts = [
    [item.total_whole_qty, hi ? 'साबुत' : 'whole'],
    [item.total_bag_qty, hi ? 'बैग' : 'bags'],
    [item.total_sqft_qty, hi ? 'वर्ग फुट' : 'sq ft'],
    [item.total_broken_qty, hi ? 'टूटे' : 'broken'],
  ].filter(([value]) => Number(value) > 0);
  return parts.length ? parts.map(([value, unit]) => Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' ' + unit).join(' · ') : '—';
}

/** What an approver is about to change, inside the confirm dialog (ReasonDialog `details`). */
export function ApprovalDetails({ item, hi }) {
  const rows = [
    'supplier_name' in item ? [hi ? 'सप्लायर' : 'Supplier', item.supplier_name || '—'] : [hi ? 'ग्राहक' : 'Customer', item.customer_name || '—'],
    [hi ? 'मात्रा' : 'Quantity', <Quantities key="qty" item={item} hi={hi} />],
    item.total_selling_price_excl != null && [hi ? 'राशि (GST अलग)' : 'Value before GST', money.format(item.total_selling_price_excl)],
    item.godown_name && [hi ? 'गोदाम' : 'Godown', item.godown_name],
    item.maintainer_name && [hi ? 'दर्ज किया' : 'Entered by', item.maintainer_name],
  ].filter(Boolean);
  return (
    <dl className="divide-y divide-border text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 px-3 py-2">
          <dt className="shrink-0 text-muted-foreground">{label}</dt>
          <dd className="min-w-0 text-right font-medium tabular-nums [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ApprovalQueue({ arrivals = [], dispatches = [], busy, t, td, hi, pageSize, setPageSize, preview, edit, approve, reject }) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [newest, setNewest] = useState(false);
  const [page, setPage] = useState(1);
  const all = useMemo(() => approvalQueue(arrivals, dispatches, query, newest), [arrivals, dispatches, query, newest]);
  const purchases = all.filter((row) => row.kind === 'arrival').length;
  const list = paginateRows(filter === 'all' ? all : all.filter((row) => row.kind === filter), page, pageSize);
  const root = useRef(null);
  const last = useRef(null);
  useEffect(() => { setPage(list.page); }, [list.page]);
  useEffect(() => {
    if (busy && last.current) last.current.submitted = true;
    if (!last.current?.submitted || busy) return;
    const { key, index } = last.current;
    last.current = null;
    if (all.some((row) => row.key === key) || !root.current?.offsetWidth) return;
    const choices = root.current.querySelectorAll('[data-preview]');
    (choices[Math.min(index, choices.length - 1)] || root.current.querySelector('input'))?.focus();
  }, [all, busy]);

  return (
    <div ref={root} className="glass-panel overflow-clip rounded-lg">
      <div className={`${LIST_TOOLBAR_CLASS} flex flex-wrap items-center gap-2`}>
        <div className="flex flex-wrap gap-1">
          {[
            ['all', hi ? 'सभी' : 'All', all.length],
            ['arrival', td('purchases'), purchases],
            ['dispatch', td('dispatches'), all.length - purchases],
          ].map(([key, label, count]) => (
            <button key={key} type="button" aria-pressed={filter === key}
              className="stock-control min-h-9 rounded-full px-2.5 text-[13px] font-medium hover:bg-muted"
              onClick={() => { setFilter(key); setPage(1); }}>{label} · {count}</button>
          ))}
        </div>
        <label className="relative ml-auto min-w-0 flex-[1_1_8rem] sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" className={`${FORM_INPUT_CLASS} pl-9`} value={query}
            placeholder={hi ? 'नाम, नंबर या गाड़ी' : 'Party, ref. or vehicle'}
            aria-label={hi ? 'स्वीकृति खोजें' : 'Search approvals'}
            onChange={(e) => { setQuery(e.target.value); setPage(1); }} />
        </label>
        <button type="button" className={PILL_BUTTON_CLASS} onClick={() => { setNewest(!newest); setPage(1); }}>
          <ArrowDownWideNarrow />{newest ? (hi ? 'नए पहले' : 'Newest first') : (hi ? 'पुराने पहले' : 'Oldest first')}
        </button>
      </div>
      {list.total ? (
        <div aria-hidden="true" className={`${LIST_HEAD_CLASS} hidden items-center gap-x-4 border-b border-border bg-muted px-4 py-2 text-xs font-medium text-muted-foreground md:flex`}>
          <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-4">
            <span>{hi ? 'पार्टी' : 'Party'}</span><span>{hi ? 'तारीख' : 'Date'}</span><span className="text-right">{hi ? 'मात्रा' : 'Quantity'}</span>
          </span>
          <span className="w-[13.5rem]" />
        </div>
      ) : null}
      <ul className="divide-y divide-border" aria-busy={Boolean(busy)}>
        {list.rows.map((row, index) => {
          const { item, key, kind, party, date } = row;
          const inbound = kind === 'arrival';
          const type = inbound ? 'inbound-shipments' : 'outbound-shipments';
          const label = inbound ? td('purchases') : td('dispatches');
          const when = (
            <>
              {Number.isFinite(Date.parse(date)) && <span className="block font-medium text-foreground">{formatDay(date)}</span>}
              <WaitingTime submitted={row.submitted} time={row.time} hi={hi} />
            </>
          );
          const remember = () => { last.current = { key, index }; };
          return (
            <SwipeRow key={key} actions={(
              <>
                <SwipeAction icon={Pencil} label={td('edit')} name={item.shipment_number} disabled={Boolean(busy)} onClick={() => edit(inbound ? 'purchases' : 'dispatches', item)} />
                <SwipeAction icon={X} label={t('reject')} name={item.shipment_number} tone="danger" disabled={Boolean(busy)} onClick={() => { remember(); reject(type, item); }} />
              </>
            )}>
            <div className="flex items-center gap-x-4 px-4 py-2 hover:bg-muted/60">
              <button type="button" data-preview="" onClick={() => { remember(); preview(kind, item); }}
                className="grid min-w-0 flex-1 items-center gap-x-4 gap-y-1 rounded-lg py-1 text-left text-sm [overflow-wrap:anywhere] md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
                <span className="font-medium">{party || '—'}
                  <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{label} · {item.shipment_number}</span>
                </span>
                <span className="text-xs text-muted-foreground max-md:hidden">{when}</span>
                <span className="font-medium max-md:flex max-md:flex-wrap max-md:items-baseline max-md:gap-x-2 md:text-right">
                  {!inbound && item.total_selling_price_excl != null && <span className="block">{money.format(item.total_selling_price_excl)}</span>}
                  <span className="text-xs text-muted-foreground"><Quantities item={item} hi={hi} /></span>
                </span>
                <span className="col-span-full text-xs text-muted-foreground">
                  {[item.maintainer_name && `${hi ? 'दर्ज किया' : 'By'} ${item.maintainer_name}`, item.driver_name && `${hi ? 'चालक' : 'Driver'} ${item.driver_name}`, item.truck_license_plate].filter(Boolean).join(' · ')}
                </span>
              </button>
              <div className="ml-auto flex shrink-0 items-center justify-end gap-1 max-md:flex-col max-md:items-end max-md:gap-2 md:w-[13.5rem]" role="group" aria-label={item.shipment_number}>
                <span className="text-right text-xs text-muted-foreground md:hidden">{when}</span>
                <button type="button" className="stock-control min-h-9 rounded-xl px-3 text-[13px] font-medium hover:bg-muted max-md:hidden" disabled={Boolean(busy)}
                  onClick={() => edit(inbound ? 'purchases' : 'dispatches', item)}>{td('edit')}</button>
                <button type="button" className="stock-control min-h-9 rounded-xl px-3 text-[13px] font-medium text-rose-700 hover:bg-muted dark:text-rose-300 max-md:hidden" disabled={Boolean(busy)}
                  onClick={() => { remember(); reject(type, item); }}>{t('reject')}</button>
                <button type="button" className={PILL_BUTTON_CLASS} disabled={Boolean(busy)}
                  onClick={() => { remember(); approve(type, item); }}>{t('approve')}</button>
              </div>
            </div>
            </SwipeRow>
          );
        })}
      </ul>
      {!list.total && <p className="p-6 text-center text-sm text-muted-foreground" role="status">{query ? (hi ? 'कोई मिलान नहीं मिला' : 'No matching records') : t('noPending')}</p>}
      {list.total > 0 && <PaginationControls page={list.page} pageCount={list.pageCount} total={list.total} pageSize={pageSize}
        onPageChange={setPage} onPageSizeChange={setPageSize} className="border-t border-border p-4"
        labels={{ showing: t('paginationShowing'), of: t('paginationOf'), previous: t('paginationPrevious'), next: t('paginationNext'), page: t('paginationPage') }} />}
    </div>
  );
}
