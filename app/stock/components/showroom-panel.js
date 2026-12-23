'use client';

import { PhoneNew } from '@/components/stock/layout/StockTopbar';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Search, Store } from 'lucide-react';
import { ErrorBox } from './error-box';
import PaginationControls from '@/components/ui/pagination-controls';
import { paginateRows } from '@/lib/pagination';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  FORM_INPUT_CLASS, PILL_BUTTON_CLASS, csvDate, formatDateTime, exportToCSV, EXPORT_PERIOD_PRESETS, filterRowsByPeriod,
  normalizeSearchValue, matchesQuery, SHOWROOM_ACTIONS, showroomActionOf, formatShowroomQty, PANEL_ACTIONS_CLASS, PANEL_SECTION_CLASS,
  LIST_HEAD_CLASS, LIST_TOOLBAR_CLASS,
} from '../lib/stock-utils';
import { tr } from '@/lib/translations';

const HISTORY_PAGE = 1000; // the route's own cap

/**
 * Every warehouse <-> showroom move, across all items. The per-item view lives
 * in the item preview sheet; this is the audit surface.
 *
 * ponytail: fetches every move (1,000 a request) and filters/paginates
 * client-side, the same way the Current Stock tab treats items. Showroom moves
 * are a handful a week.
 * If this ever gets slow, push search + paging into the route's existing
 * limit/offset params.
 */
export function ShowroomPanel({ onMove, tc, pageSize, setPageSize, refreshKey }) {
  const [movements, setMovements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // The whole history: search and "All time" must not stop at the newest page.
      const all = new Map();
      for (let offset = 0, total = 1; offset < total; offset += HISTORY_PAGE) {
        const response = await fetch(`/api/stock/movements?limit=${HISTORY_PAGE}&offset=${offset}`);
        const json = await response.json();
        if (!response.ok) throw new Error(json.error || tr('Request failed'));
        for (const movement of json.movements || []) all.set(movement.id, movement);
        total = json.movements?.length ? Number(json.total) || 0 : 0;
      }
      setMovements([...all.values()]);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const rows = useMemo(() => movements.filter((movement) => {
    const query = normalizeSearchValue(search);
    if (!query) return true;
    const action = showroomActionOf(movement);
    return [
      movement.sku, movement.name, movement.created_by, movement.notes,
      action ? SHOWROOM_ACTIONS[action].short : movement.movement_type,
    ].some((value) => matchesQuery(value, query));
  }), [movements, search]);

  const pagination = useMemo(() => paginateRows(rows, page, pageSize), [rows, page, pageSize]);

  return (
    <div className="stock-tab-panel" key="stock-panel-showroom">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <div className={PANEL_ACTIONS_CLASS}>
        {onMove ? <button type="button" onClick={onMove} className={PILL_BUTTON_CLASS}><Store className="h-4 w-4" /> {tc.moveToShowroom}</button> : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={loading || Boolean(error)}
            className={PILL_BUTTON_CLASS}
            title={tr('Export Showroom Movements to CSV')}
          >
            <Download className="h-4 w-4" />
            {tr('Export')}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {EXPORT_PERIOD_PRESETS.map((preset) => (
            <DropdownMenuItem
              key={preset.id}
              onClick={() => {
                const dateStr = new Date().toISOString().split('T')[0];
                const columns = [
                  { id: 'date', label: tr('Date'), value: (row) => csvDate(row.created_at) },
                  { id: 'sku', label: 'SKU', value: (row) => row.sku || '' },
                  { id: 'name', label: tr('Item'), value: (row) => row.name || '' },
                  { id: 'action', label: tr('Action'), value: (row) => SHOWROOM_ACTIONS[showroomActionOf(row)]?.label || row.movement_type },
                  { id: 'qty', label: tr('Quantity'), value: (row) => formatShowroomQty(row) },
                  { id: 'by', label: tr('Recorded By'), value: (row) => row.created_by || '' },
                  { id: 'notes', label: tr('Notes'), value: (row) => row.notes || '' },
                ];
                const filtered = filterRowsByPeriod(rows, ['created_at'], preset.id);
                const suffix = preset.id === 'all' ? '' : `_${preset.id}`;
                exportToCSV(`Showroom_Export${suffix}_${dateStr}.csv`, filtered, columns);
              }}
            >
              {preset.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <PhoneNew />
        </div>
      </div>
      <section id="showroom" className={PANEL_SECTION_CLASS}>

        <div className={LIST_TOOLBAR_CLASS}>
          <div className="relative group">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(1); }}
              placeholder={tr('Search item, SKU, action or person…')}
              className={`${FORM_INPUT_CLASS} pl-10`}
            />
          </div>
        </div>

        {error ? <div className="p-4"><ErrorBox error={error} onRetry={load} /></div> : null}
        {/* Phones: one row a move, item and action left, quantity right, so nothing scrolls sideways. */}
        <ul className={`divide-y divide-border md:hidden ${error ? 'hidden' : ''}`}>
          {pagination.rows.map((movement) => {
            const action = showroomActionOf(movement);
            return (
              <li key={movement.id} className="flex items-start justify-between gap-2 px-4 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">{movement.name}</p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    <span className={`font-semibold ${action ? SHOWROOM_ACTIONS[action].tone : ''}`}>{action ? SHOWROOM_ACTIONS[action].short : movement.movement_type}</span>
                    {' · '}{formatDateTime(movement.created_at)}{movement.created_by ? ` · ${movement.created_by}` : ''}
                  </p>
                  {movement.notes ? <p className="truncate text-xs italic text-slate-500">{movement.notes}</p> : null}
                </div>
                <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatShowroomQty(movement)}</p>
              </li>
            );
          })}
          {pagination.total === 0 ? (
            <li className="px-4 py-8 text-center text-xs font-medium text-slate-400">
              {loading ? tr('Loading…') : search ? tr('No matching movements') : tr('Nothing has moved to the showroom yet')}
            </li>
          ) : null}
        </ul>
        <div className={`hidden max-xl:overflow-x-auto md:block ${error ? '!hidden' : ''}`}>
          <table className="w-full text-left whitespace-nowrap border-collapse">
            <thead className={LIST_HEAD_CLASS}>
              <tr className="border-b border-border/60">
                {[tr('Date'), 'SKU', tr('Item'), tr('Action'), tr('Qty'), tr('By'), tr('Notes')].map((label, index) => (
                  <th
                    key={label}
                    className={`px-4 py-4 text-xs font-medium text-muted-foreground ${index === 4 ? 'text-right' : ''}`}
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pagination.rows.map((movement) => {
                const action = showroomActionOf(movement);
                return (
                  <tr key={movement.id} className="transition-colors duration-150 hover:bg-muted/50">
                    <td className="px-4 py-2 tabular-nums text-xs font-bold text-slate-500">{formatDateTime(movement.created_at)}</td>
                    <td className="px-4 py-2">
                      <span className="text-xs font-bold tracking-tight text-slate-700 dark:text-white/90 bg-slate-100 dark:bg-white/5 px-2 py-1 rounded-lg border border-slate-200/60 dark:border-white/5">
                        {movement.sku}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-xs font-bold text-slate-900 dark:text-white">{movement.name}</td>
                    <td className={`px-4 py-2 text-xs font-semibold ${action ? SHOWROOM_ACTIONS[action].tone : 'text-slate-500'}`}>
                      {action ? SHOWROOM_ACTIONS[action].short : movement.movement_type}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-xs font-bold text-slate-900 dark:text-white">{formatShowroomQty(movement)}</td>
                    <td className="px-4 py-2 text-xs font-bold text-slate-400">{movement.created_by}</td>
                    <td className="px-4 py-2 text-xs text-slate-500 italic max-w-xs truncate">{movement.notes || '—'}</td>
                  </tr>
                );
              })}
              {pagination.total === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center">
                    <Store className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-700" />
                    <div className="mt-2 text-xs font-medium text-slate-400">
                      {loading ? tr('Loading…') : search ? tr('No matching movements') : tr('Nothing has moved to the showroom yet')}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-4 border-t border-border">
          <PaginationControls
            page={pagination.page}
            pageCount={pagination.pageCount}
            total={pagination.total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            labels={{
              showing: tc.paginationShowing,
              of: tc.paginationOf,
              previous: tc.paginationPrevious,
              next: tc.paginationNext,
              page: tc.paginationPage,
            }}
          />
        </div>
      </section>
    </div>
  );
}

export default ShowroomPanel;
