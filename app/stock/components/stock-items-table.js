'use client';

import { useCallback, useState } from 'react';
import { ArrowRightLeft, ClipboardCheck, ClipboardList, Download, Boxes, ChevronUp, ChevronDown, IndianRupee, Package, Plus, Search } from 'lucide-react';
import { ItemEditBar, ItemInputs } from './item-edit';
import { CountSheets } from './count-sheets';
import { PhoneNew } from '@/components/stock/layout/StockTopbar';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import PaginationControls from '@/components/ui/pagination-controls';
import { DEFAULT_PAGE_SIZE } from '@/lib/pagination';
import { CHIP_ROW_CLASS, FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, exportToCSV, countedUnit, fillText, LIST_HEAD_CLASS, LIST_TOOLBAR_CLASS } from '../lib/stock-utils';
import { showroomSplit } from '@/lib/stock-showroom';
import { SelectField } from '@/components/ui/select';
import { tr } from '@/lib/translations';

const fmtQty = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

// Bags show kg per bag, stone the last slab size received (it varies per
// delivery), tiles their size.
function stockSpec(item) {
  if (item.unit_of_measure === 'bag') return item.weight_per_unit_kg ? `${fmtQty(item.weight_per_unit_kg)} kg/bag` : item.type_name;
  if (item.unit_of_measure === 'sqft') return item.last_slab_size_label ? `${item.last_slab_size_label} (last)` : item.type_name;
  return item.size_label;
}

// The headline figure for a row, in the item's own unit. low = at or below its
// reorder level, which is what someone scanning this list is looking for.
function stockQty(item, t) {
  const reorder = Number(item.reorder_level || 0);
  if (item.unit_of_measure === 'bag') {
    const n = Number(item.current_whole_qty || 0);
    return { value: fmtQty(n), unit: tr(countedUnit(item)), low: reorder > 0 && n <= reorder };
  }
  if (item.unit_of_measure === 'sqft') {
    const n = Number(item.current_sqft || 0);
    return { value: fmtQty(n), unit: tr('sqft'), low: reorder > 0 && n <= reorder };
  }
  const n = Number(item.current_whole_qty || 0);
  const pieces = Number(item.current_piece_remainder || 0);
  return { value: fmtQty(n), unit: t('boxes').toLowerCase(), extra: pieces > 0 ? `+${pieces} pc` : null, low: reorder > 0 && n <= reorder };
}

export function StockItemsTable({ resetEmpty, allItems = [], kpis, insights = null, insightsLabel, restoreInsights, location = '', setLocation, onQuote = null, pagination, sort, setSort, search, setSearch, openPreview, t, tc, pageSize, setPageSize, userRole, mode, setMode, edits, setEdits, entry, setEntry, onSaved, onToast, godowns = [], myGodownId = null }) {
  // The godown being counted: this person's own unless they pick another. Kept by the
  // page beside the typed quantities, so a visit to another tab can't part them.
  const { from: picked = '', to: toPicked = '' } = entry;
  const godownId = picked || myGodownId;
  // A move goes somewhere else: the first other godown unless picked.
  const toGodownId = (toPicked && String(toPicked) !== String(godownId) ? toPicked : null) ?? godowns.find((g) => String(g.id) !== String(godownId))?.id ?? null;
  // Another godown or job means other quantities: ask before clearing typed ones.
  const [confirm, setConfirm] = useState(null);
  const typedCount = Object.keys(edits).length;
  const afterTyped = (run) => {
    if (!typedCount) { run(); return; }
    setConfirm({
      title: fillText(t('dropTypedTitle'), { n: typedCount }), description: t('dropTypedDesc'), inputType: 'none',
      confirmText: t('dropTyped'), dismissText: t('keepTyped'), tone: 'rose', onSubmit: run,
    });
  };
  const switchMode = (next) => afterTyped(() => setMode(mode === next ? null : next));
  const toggleSort = useCallback((key) => {
    setSort((current) => ({
      key,
      direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc',
    }));
  }, [setSort]);

  return (
    <div className="stock-tab-panel" key="stock-panel-items">
      <div className="mb-2 flex items-center gap-2">
      <div className={`inventory-actions min-w-0 flex-1 max-sm:!mr-0 max-sm:!pr-0 ${CHIP_ROW_CLASS}`}>
        {['admin', 'manager'].includes(userRole) ? (
          <button type="button" aria-pressed={mode === 'rates'} onClick={() => switchMode('rates')} className={PILL_BUTTON_CLASS}><IndianRupee className="h-4 w-4" /> {t('editRates')}</button>
        ) : null}
        {['admin', 'manager', 'stock_maintainer'].includes(userRole) ? (
          <button type="button" aria-pressed={mode === 'count'} onClick={() => switchMode('count')} className={`${PILL_BUTTON_CLASS} keep-label`}><ClipboardCheck className="h-4 w-4" /> {t('countStock')}</button>
        ) : null}
        {['admin', 'manager', 'stock_maintainer'].includes(userRole) ? (
          <button type="button" aria-pressed={mode === 'sheets'} onClick={() => switchMode('sheets')} className={`${PILL_BUTTON_CLASS} keep-label`}><ClipboardList className="h-4 w-4" /> {t('countSheets')}</button>
        ) : null}
        {['admin', 'manager', 'stock_maintainer'].includes(userRole) && godowns.length > 1 ? (
          <button type="button" aria-pressed={mode === 'move'} onClick={() => switchMode('move')} className={PILL_BUTTON_CLASS}><ArrowRightLeft className="h-4 w-4" /> {t('moveStock')}</button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            const dateStr = new Date().toISOString().split('T')[0];
            const columns = [
              { id: 'sku', label: 'SKU', value: (row) => row.sku || '' },
              { id: 'name', label: 'Name', value: (row) => row.name || '' },
              { id: 'brand', label: 'Brand', value: (row) => row.brand_name || '' },
              { id: 'division', label: 'Category/Division', value: (row) => row.division_name || '' },
              { id: 'size', label: 'Size', value: (row) => row.size_label || row.type_name || '' },
              { id: 'whole', label: 'Whole Qty', value: (row) => row.current_whole_qty || '0' },
              { id: 'unit', label: 'Unit', value: (row) => (row.unit_of_measure === 'bag' ? countedUnit(row) : row.unit_of_measure === 'sqft' ? 'sqft' : 'boxes') },
              { id: 'piece_remainder', label: 'Piece Remainder', value: (row) => row.current_piece_remainder || '0' },
              { id: 'broken', label: 'Broken Qty', value: (row) => row.current_broken_qty || '0' },
              { id: 'broken_piece_remainder', label: 'Broken Piece Remainder', value: (row) => row.current_broken_piece_remainder || '0' },
              { id: 'bags', label: 'Counted Goods Qty', value: (row) => row.unit_of_measure === 'bag' ? row.current_whole_qty : '0' },
              { id: 'sqft', label: 'Sqft Left', value: (row) => row.unit_of_measure === 'sqft' ? Number(row.current_sqft || 0) : '0' },
              { id: 'showroom', label: 'At Showroom', value: (row) => showroomSplit(row).total },
              { id: 'showroom_cassette', label: 'Showroom On Cassette', value: (row) => showroomSplit(row).cassette },
              { id: 'showroom_installed', label: 'Showroom Installed', value: (row) => showroomSplit(row).installed },
              { id: 'slab_size', label: 'Last Slab Size', value: (row) => row.last_slab_size_label || '' },
              { id: 'reorder', label: 'Reorder Level', value: (row) => row.reorder_level || '0' },
            ];
            exportToCSV(`Inventory_Export_${dateStr}.csv`, pagination.allRows, columns);
          }}
          className={PILL_BUTTON_CLASS}
          title={tr('Export Inventory to CSV')}
        >
          <Download className="h-4 w-4" />
          {t('exportCsv')}
        </button>
      </div>
      <PhoneNew />
      </div>
      {mode === 'sheets' ? (
        <div className="glass-panel rounded-lg max-sm:-mx-4 max-sm:rounded-none max-sm:border-x-0">
          <CountSheets t={t} onToast={onToast} allItems={allItems} onBack={() => setMode(null)} />
        </div>
      ) : (
      <div id="current-stock" className="glass-panel overflow-clip rounded-lg max-sm:-mx-4 max-sm:rounded-none max-sm:border-x-0">

        {mode && mode !== 'sheets' ? (
          <ItemEditBar
            key={mode} mode={mode} edits={edits} onToast={onToast} onDone={(saved) => { setMode(null); if (saved) onSaved(); }} t={t}
            godowns={godowns} godownId={godownId}
            // Counts typed for one godown are not counts of another.
            onGodown={(id) => afterTyped(() => { setEntry((e) => ({ ...e, from: id })); setEdits({}); })}
            toGodownId={toGodownId} onToGodown={(id) => setEntry((e) => ({ ...e, to: id }))} entry={entry} setEntry={setEntry}
          />
        ) : null}
        {kpis && !mode && <div className="border-b border-border px-4 py-2">{kpis}</div>}
        {/* Stays just under the app bar while the list scrolls. */}
        <div className={LIST_TOOLBAR_CLASS}>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1 [&_input]:pl-9 [&_input]:pr-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="search"
                aria-label={tc.searchItems}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('name') + ' / SKU'}
                className={`${FORM_INPUT_CLASS} pl-10`}
              />
            </div>
            {setLocation && godowns.length > 1 && !mode ? (
              <SelectField
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                aria-label={t('allLocations')}
                className={`${FORM_INPUT_CLASS} w-auto max-w-[45%] shrink-0 truncate sm:max-w-[12rem]`}
              >
                <option value="">{t('allLocations')}</option>
                {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </SelectField>
            ) : null}
          </div>
        </div>
        {/* Seller detail stays available alongside the visible stock totals. */}
        {!mode && insights ? (
          <details id="stock-insights" open={restoreInsights} className="group/insights border-b border-border">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-4 text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
              <span className="tabular-nums">{insightsLabel || t('insights')}</span>
              <ChevronDown className="h-4 w-4 transition-transform group-open/insights:rotate-180" aria-hidden="true" />
            </summary>
            <div className="space-y-4 px-4 pb-4">{insights}</div>
          </details>
        ) : null}

        {/* Phones: a list, product left and quantity right, so nothing scrolls sideways. */}
        <ul className="divide-y divide-border md:hidden">
          {pagination.rows.map((item) => {
            const q = stockQty(item, t);
            const sr = showroomSplit(item);
            return (
              <li key={item.id} className={mode ? undefined : 'flex items-stretch'}>
                {mode ? <div className="px-4 pt-2"><p className="mb-2 text-sm font-medium">{item.name} <span className="text-xs text-muted-foreground">{item.sku}</span></p><ItemInputs mode={mode} item={item} edits={edits} setEdits={setEdits} t={t} godownId={godownId} /></div> : null}
                <button type="button" onClick={() => openPreview(item)} className={`${mode ? 'hidden' : 'flex'} min-w-0 flex-1 items-start justify-between gap-2 py-2 pl-4 text-left active:bg-muted/60 ${onQuote ? 'pr-1' : 'pr-4'}`}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {item.name}
                      {item.unit_of_measure === 'bag' && <span className="ml-2 rounded-lg border border-border px-1 py-px align-middle text-xs font-medium text-slate-600 dark:text-slate-300">{tr(countedUnit(item))}</span>}
                    </p>
                    <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">{[stockSpec(item), item.division_name || item.brand_name].filter(Boolean).join(' · ')}</p>
                    <p className="text-xs text-muted-foreground">{item.sku}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={`text-base font-semibold tabular-nums ${q.low ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-slate-50'}`}>
                      {q.value} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">{q.unit}</span>
                    </p>
                    {q.extra ? <p className="text-xs tabular-nums text-slate-500">{q.extra}</p> : null}
                    {Number(item.current_broken_qty || 0) > 0 && item.unit_of_measure !== 'bag' && item.unit_of_measure !== 'sqft' ? (
                      <p className="text-xs tabular-nums text-amber-700 dark:text-amber-400">{item.current_broken_qty} {t('broken').toLowerCase()}</p>
                    ) : null}
                    {item.promised_qty > 0 ? <p className="text-xs tabular-nums text-violet-700 dark:text-violet-400">{fmtQty(item.promised_qty)} {t(location ? 'promisedAll' : 'promised')}</p> : null}
                    {sr.total ? <p className="text-xs tabular-nums text-slate-500">{fmtQty(sr.total)} {tc.atShowroom ?? 'at showroom'}</p> : null}
                  </div>
                </button>
                {onQuote && !mode ? (
                  <button type="button" onClick={() => onQuote(item)} aria-label={`${t('addToEstimate')}: ${item.name}`} title={t('addToEstimate')}
                    className="group/add flex w-12 shrink-0 items-center justify-center text-brand-primary focus-ring">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-primary/10 transition-transform duration-150 group-active/add:scale-90 group-active/add:duration-80 motion-reduce:transition-none">
                      <Plus className="h-4 w-4" strokeWidth={2.5} />
                    </span>
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>

        <div className="hidden max-xl:overflow-x-auto md:block">
          <table className="w-full border-collapse text-left">
            <thead className={LIST_HEAD_CLASS}>
              <tr className="border-b border-border">
                {[
                  { id: 'name', label: t('name') },
                  { id: 'whole', label: t('whole'), align: 'right' },
                  { id: 'broken', label: t('broken'), align: 'right' },
                  { id: 'showroom', label: tc.atShowroom ?? 'At Showroom', align: 'right' },
                  { id: 'reorder', label: t('reorder'), align: 'right' },
                ].slice(0, mode ? 1 : undefined).map((col) => (
                  <th key={col.id} className={`whitespace-nowrap px-4 py-2 ${col.align === 'right' ? 'text-right' : ''}`}>
                    <button
                      type="button"
                      onClick={() => toggleSort(col.id)}
                      className={`text-xs font-medium hover:text-slate-900 dark:hover:text-slate-100 transition-colors duration-150 inline-flex items-center gap-1 group/th focus-ring rounded-lg ${sort.key === col.id ? 'text-slate-900 dark:text-slate-100' : 'text-muted-foreground'}`}
                    >
                      {col.label}
                      {sort.key === col.id ? (
                        sort.direction === 'asc'
                          ? <ChevronUp className="h-3 w-3 text-brand-primary" />
                          : <ChevronDown className="h-3 w-3 text-brand-primary" />
                      ) : (
                        <ChevronDown className="h-3 w-3 opacity-0 transition-opacity group-hover/th:opacity-40" />
                      )}
                    </button>
                  </th>
                ))}
                {mode ? <th colSpan={4} aria-hidden="true" /> : null}
                {onQuote && !mode ? <th className="w-12 px-2 py-2"><span className="sr-only">{t('addToEstimate')}</span></th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pagination.rows.map((item) => {
                const q = stockQty(item, t);
                const isTile = item.unit_of_measure !== 'bag' && item.unit_of_measure !== 'sqft';
                const { total, cassette, installed, unit } = showroomSplit(item);
                return (
                  <tr
                    key={item.id}
                    className="group/row cursor-pointer transition-colors duration-100 hover:bg-muted/60 focus-visible:bg-muted/60 outline-none"
                    onClick={() => { if (!mode) openPreview(item); }}
                    tabIndex={mode ? -1 : 0}
                    role="button"
                    onKeyDown={(event) => {
                      if (!mode && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        openPreview(item);
                      }
                    }}
                  >
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{item.name}</span>
                        {item.unit_of_measure === 'bag' && (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-px text-xs font-medium text-slate-600 dark:text-slate-300">
                            <Package className="h-2.5 w-2.5" />
                            {tr(countedUnit(item))}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="select-text">{item.sku}</span>
                        {/* Set: the type and the division can both be "Sanitaryware" — say it once (and keep keys unique). */}
                        {[...new Set([stockSpec(item), item.division_name || item.brand_name, Number(item.list_rate) > 0 && `₹${fmtQty(item.list_rate)}`].filter(Boolean))].map((bit) => (
                          <span key={bit} className="contents"><span aria-hidden="true">·</span><span>{bit}</span></span>
                        ))}
                      </div>
                    </td>
                    {mode ? <td colSpan={4} className="px-4 py-2"><ItemInputs mode={mode} item={item} edits={edits} setEdits={setEdits} t={t} godownId={godownId} /></td> : <>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      <div className={`tabular-nums text-sm font-semibold ${q.low ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100'}`} title={q.low ? `At or below reorder level (${item.reorder_level})` : undefined}>
                        {q.value} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">{q.unit}</span>
                      </div>
                      {q.extra ? <div className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{q.extra}</div> : null}
                      {item.promised_qty > 0 ? <div className="text-xs tabular-nums text-violet-700 dark:text-violet-400">{fmtQty(item.promised_qty)} {t(location ? 'promisedAll' : 'promised')}</div> : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      {!isTile ? (
                        <div className="tabular-nums text-sm text-muted-foreground">—</div>
                      ) : (
                        <div className={`tabular-nums text-sm ${item.current_broken_qty > 0 ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
                          {item.current_broken_qty}
                          {Number(item.current_broken_piece_remainder || 0) > 0 && (
                            <span className="ml-1 text-xs font-normal">+{item.current_broken_piece_remainder}pc</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      {/* Stock physically at the showroom: display pieces, cassette
                          slabs. Owned and sellable, but not in the warehouse count. */}
                      {!total ? (
                        <div className="tabular-nums text-sm text-muted-foreground">—</div>
                      ) : (
                        <div className="tabular-nums text-sm font-medium text-slate-900 dark:text-slate-100">
                          {fmtQty(total)}
                          <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">{unit}</span>
                          {/* Installed stock is physically there but not sellable. */}
                          {installed > 0 && (
                            <div className="text-xs font-normal text-amber-700 dark:text-amber-400">
                              {fmtQty(installed)} installed{cassette > 0 ? ` · ${fmtQty(cassette)} on cassette` : ''}
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      <div className="tabular-nums text-sm text-slate-500 dark:text-slate-400">{item.reorder_level}</div>
                    </td>
                    {onQuote ? (
                      <td className="px-2 py-2 text-right">
                        <button type="button" onClick={(event) => { event.stopPropagation(); onQuote(item); }} onKeyDown={(event) => event.stopPropagation()}
                          aria-label={`${t('addToEstimate')}: ${item.name}`} title={t('addToEstimate')}
                          className="hit-area relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-brand-primary transition-[background-color,transform] duration-150 hover:bg-muted active:scale-95 active:duration-80 focus-ring">
                          <Plus className="h-4 w-4" />
                        </button>
                      </td>
                    ) : null}
                    </>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {pagination.total === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-8 text-center">
            <div className="h-10 w-10 rounded-lg flex items-center justify-center border border-border">
              <Boxes className="h-5 w-5 text-slate-400" strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <p className="text-sm text-slate-600 dark:text-slate-300">{tc.noStockItems}</p>
              <button
                type="button"
                onClick={() => { setSearch(''); resetEmpty(); }}
                className="text-sm font-medium text-brand-primary hover:underline underline-offset-4"
              >
                {tc.resetSearch}
              </button>
            </div>
          </div>
        ) : null}
        <div className="px-4 py-4 border-t border-border">
          <PaginationControls
            page={pagination.page}
            pageCount={pagination.pageCount}
            total={pagination.total}
            pageSize={pageSize}
            onPageChange={pagination.setPage}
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
      </div>
      )}
      <ReasonDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
