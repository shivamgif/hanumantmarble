'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Download, PackageCheck } from 'lucide-react';
import { SelectField } from '@/components/ui/select';
import { exportToCSV, fetchAllPages, LIST_PERIODS, PILL_BUTTON_CLASS } from '../lib/stock-utils';
import { tr } from '@/lib/translations';

/** How far back the dispatch or purchase list goes. */
export function PeriodSelect({ value, onChange, t }) {
  return (
    <SelectField aria-label={t('period')} value={value || 'all'} onChange={(event) => onChange(event.target.value === 'all' ? '' : event.target.value)} className="h-9 w-auto shrink-0 text-[13px] font-medium">
      {LIST_PERIODS.map((days) => <option key={days || 'all'} value={days || 'all'}>{t(`period_${days || 'all'}`)}</option>)}
    </SelectField>
  );
}

/** Downloads what the list shows (its search and period), every page of it. */
export function ExportButton({ fetchPage, rowsKey, filename, columns, onToast, t }) {
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      const rows = await fetchAllPages(fetchPage, rowsKey);
      if (rows.length) exportToCSV(`${filename}_${new Date().toISOString().split('T')[0]}.csv`, rows, columns);
      else onToast({ type: 'warning', message: t('nothingToExport') });
    } catch (err) {
      onToast({ type: 'error', message: err.message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" onClick={run} disabled={busy} className={PILL_BUTTON_CLASS} title={t('exportCsv')}>
      <Download className="h-4 w-4" />
      {t(busy ? 'exporting' : 'exportCsv')}
    </button>
  );
}

/** What a purchase or dispatch carries, each part in its own unit. Broken tiles only when there are some. */
export function ShipmentQty({ row, t }) {
  const parts = [
    [row.total_sqft_qty, tr('sqft')], [row.total_bag_qty, t('bagsUnit')], [row.total_whole_qty, t('boxes').toLowerCase()], [row.total_broken_qty, t('brokenShort')],
  ].filter(([n]) => Number(n) > 0);
  return (parts.length ? parts : [[0, t('boxes').toLowerCase()]]).map(([n, unit]) => (
    <span key={unit} className="whitespace-nowrap font-medium tabular-nums text-foreground">
      {Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })} <span className="text-xs font-normal text-muted-foreground">{unit}</span>
    </span>
  ));
}

/** A table's column name; pressing it sorts, and the arrow shows which way. */
export function SortHead({ id, label, align, title, sort, onSort }) {
  const on = sort.key === id;
  const Arrow = on && sort.direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={align === 'right' ? 'text-right' : ''} aria-sort={on ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" onClick={() => onSort(id)} title={title} className={`group/th inline-flex items-center gap-1 rounded transition-colors hover:text-foreground focus-ring ${align === 'right' ? 'flex-row-reverse' : ''} ${on ? 'text-foreground' : ''}`}>
        {label}
        <Arrow className={`h-3 w-3 shrink-0 transition-opacity ${on ? '' : 'opacity-0 group-hover/th:opacity-40'}`} aria-hidden="true" />
      </button>
    </th>
  );
}

/** An empty list, with a way out only when a search or period caused it. */
export function EmptyList({ message, onClear, clearLabel }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
      <PackageCheck className="h-6 w-6 text-slate-400" aria-hidden="true" />
      <p className="text-sm text-slate-500 dark:text-slate-400">{message}</p>
      {onClear ? <button type="button" onClick={onClear} className={PILL_BUTTON_CLASS}>{clearLabel}</button> : null}
    </div>
  );
}
