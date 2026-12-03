'use client';

import { useState } from 'react';
import { Download, PackageCheck } from 'lucide-react';
import { SelectField } from '@/components/ui/select';
import { exportToCSV, fetchAllPages, LIST_PERIODS, PILL_BUTTON_CLASS } from '../lib/stock-utils';

/** How far back the dispatch or purchase list goes. */
export function PeriodSelect({ value, onChange, t }) {
  return (
    <SelectField aria-label={t('period')} value={value || 'all'} onChange={(event) => onChange(event.target.value === 'all' ? '' : event.target.value)} className="h-10 w-auto shrink-0 text-[13px] font-medium">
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
