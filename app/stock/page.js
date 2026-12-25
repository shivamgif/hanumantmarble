'use client';

import { Loading, PageLoading } from '@/components/ui/flower';
import { TabTrack } from './components/tab-track';
import Link from 'next/link';
import { Odometer } from '@/components/ui/motion';
import { useContext, useEffect, useRef, useState, useMemo, useCallback } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { lazyZodResolver } from '@/lib/forms/lazy-zod-resolver';
import { StockSessionContext, useAuthUser } from '@/lib/auth-client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Boxes, PackageCheck, ChevronRight, Send, Store } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation, tr } from '@/lib/translations';
import { PhoneNew } from '@/components/stock/layout/StockTopbar';
import { DEFAULT_PAGE_SIZE, paginateRows } from '@/lib/pagination';
import { usePageSize } from '@/hooks/usePageSize';
import { useFormDraft } from '@/hooks/useFormDraft';
import { attachPhotos } from '@/lib/stock-document-client';
import { useStockAccess } from '@/hooks/useStockAccess';
import { canSell, getRoleFlags } from '@/lib/stock-roles.mjs';
import { istToday } from '@/lib/attendance.mjs';
import { goalTier, goalPercent, nextGoalStep } from './analytics/lib/streak.mjs';
import { leftToSend } from '@/lib/delivery.mjs';
import { useStockFormStore } from '@/lib/stores/stock-form-store';
import {
  createArrivalItemRow,
  createDispatchItemRow,
  createInitialArrivalDraft,
  createInitialDispatchDraft,
  fetchDashboardData,
  fetchArrivals,
  fetchDispatches,
  findMatchingActiveItem,
  findActiveItemByNameAndGrade,
  getSortedRows,
  matchesQuery,
  normalizeSearchValue,
  toNumber,
  trimText,
  parseSizeLabelSqm,
  parseSizeLabelDimensions,
  round3,
  CLASSES,
  fetchShipmentDetails,
  fetchShipmentDocuments,
  invalidateShipmentCache,
  shipmentCache,
  tabButtonClass,
  countedUnit,
} from './lib/stock-utils';
import { ErrorBox } from './components/error-box';
import { StockStatsGrid } from './components/stock-stats-grid';
import { NeedsYou } from './components/needs-you';
import { StockItemsTable } from './components/stock-items-table';
import { PurchasesPanel } from './components/purchases-panel';
import { DispatchesPanel } from './components/dispatches-panel';
import { ShipmentPreviewSheet } from './components/shipment-preview-sheet';
import { ShowroomPanel } from './components/showroom-panel';
import { WRITE_ROLES } from './components/showroom-section';
import { showroomSplit } from '@/lib/stock-showroom';
import { sqftPerBox } from '@/lib/stock-sqft';
import { inventoryAt } from '@/lib/location-stock.mjs';
import { saveList, savedList } from '@/lib/list-return';
import { StockToast, useToastNotice } from './components/stock-toast';
import { useInvoiceText } from './components/invoice-form';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import { qtyText } from './components/to-load';
import { unitTotals } from '@/lib/tally-drafts.mjs';
import { formatDay } from '@/lib/dates.mjs';

// ?view= in the address, and the tab it opens.
const TABLE_VIEWS = { items: 'items', showroom: 'showroom', purchases: 'purchases', arrivals: 'purchases', dispatches: 'dispatches' };

function onHand(item) {
  return item.unit_of_measure === 'sqft'
    ? Number(item.current_sqft || 0)
    : Number(item.current_whole_qty || 0) + Number(item.current_broken_qty || 0);
}

function outOfStockItem(item) {
  return onHand(item) <= 0 && !(Number(item.current_piece_remainder) > 0 || Number(item.current_broken_piece_remainder) > 0);
}


/** The number people know an entry by, for the edit form's title. */
const entryLabel = (rows, id) => {
  const row = rows.find((entry) => Number(entry.id) === Number(id));
  return row?.invoice_number || row?.shipment_number || '';
};

// Saved dispatch lines in the form's row shape: Edit and the Load sheet both open them.
function formItemsOf(items) {
  return items.map((item) => {
    const isBag = item.unit_of_measure === 'bag';
    // Stone carries its quantity in qty_sqft, not loaded_whole_qty.
    const isStone = item.unit_of_measure === 'sqft';
    return {
      itemId: String(item.item_id),
      itemLabel: item.sku ? `${item.sku} - ${item.item_name}` : (item.item_name || ''),
      itemCategory: isBag ? 'bag' : isStone ? 'stone' : 'tile',
      loadedWholeQty: isBag || isStone ? '' : String(item.loaded_whole_qty ?? 0),
      // A line sold from broken stock reopens as one, or saving would zero it.
      fromBroken: !isBag && !isStone && !Number(item.loaded_whole_qty) && Number(item.loaded_broken_qty) > 0,
      loadedBrokenQty: isBag || isStone ? '' : String(item.loaded_broken_qty ?? 0),
      qtyBags: isBag ? String(item.loaded_whole_qty ?? 0) : '',
      qtySqft: isStone ? String(item.qty_sqft ?? 0) : '',
      returnQtySqft: isStone ? (item.returned_qty_sqft != null ? String(item.returned_qty_sqft) : '') : '',
      sellUnit: isBag ? 'bag' : isStone ? 'sqft' : (item.sell_unit || 'box'),
      ratePerUnit: item.rate_per_unit != null
        ? String(item.rate_per_unit)
        : (item.rate_per_box != null ? String(item.rate_per_box) : (item.rate_per_bag != null ? String(item.rate_per_bag) : '')),
      returnWholeQty: isBag || isStone ? '' : (item.returned_whole_qty != null ? String(item.returned_whole_qty) : ''),
      returnBrokenQty: isBag || isStone ? '' : (item.returned_broken_qty != null ? String(item.returned_broken_qty) : ''),
      returnQtyBags: isBag ? (item.returned_whole_qty != null ? String(item.returned_whole_qty) : '') : '',
      notes: item.notes || '',
      skip: false,
    };
  });
}

// What one Load sheet line shows: Tally's billed quantity and what is left for this truck.
const lineKey = (row) => `${Number(row.itemId)}|${row.sellUnit === 'piece'}|${Boolean(row.fromBroken)}`;
const lineQtyOf = (row) => Number(row.fromBroken ? row.loadedBrokenQty : row.itemCategory === 'stone' ? row.qtySqft : row.itemCategory === 'bag' ? row.qtyBags : row.loadedWholeQty) || 0;

export default function StockDashboard() {
  const { language } = useLanguage();
  const t = useCallback(
    (key) => getTranslation(`stock.dashboard.${key}`, language),
    [language]
  );
  
  // The whole section, so a label used anywhere below is never missing.
  const tc = useMemo(() => ({
    ...getTranslation('stock.dashboard', language),
    dateLocale: language === 'hi' ? 'hi-IN' : 'en-IN',
  }), [language]);

  const { user, isLoading: userLoading } = useAuthUser();
  const { accessUser, accessTenant, accessRole: sessionRole, hasResolvedAccessOnce } = useStockAccess(user);
  const { waiting, refreshWaiting } = useContext(StockSessionContext) || {};
  const router = useRouter();
  const searchParams = useSearchParams();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [dashboardReady, setDashboardReady] = useState(false);
  const [error, setError] = useState(null);
  // The shell already knows the role, so the first paint is the right one; the dashboard's answer wins once it arrives.
  // (It used to start as stock_maintainer, so managers saw the loaders' strip for a moment.)
  const [dashboardRole, setAccessRole] = useState(null);
  const accessRole = dashboardRole ?? (hasResolvedAccessOnce ? sessionRole : null);
  const [suggestions, setSuggestions] = useState({});
  const [arrivalSubmitting, setArrivalSubmitting] = useState(false);
  const [dispatchSubmitting, setDispatchSubmitting] = useState(false);
  const [arrivalNotice, setArrivalNotice] = useState(null);
  useToastNotice(arrivalNotice);
  const [dispatchNotice, setDispatchNotice] = useState(null);
  useToastNotice(dispatchNotice);
  const [arrivalSearch, setArrivalSearch] = useState('');
  const [dispatchSearch, setDispatchSearch] = useState('');
  // Back from an estimate opened with a row's ＋: the list as it was left.
  const inventoryKey = `/stock/${accessTenant?.id}/${accessUser?.id}/items`;
  const [stockBack] = useState(() => savedList(inventoryKey, searchParams));
  const [stockSearch, setStockSearch] = useState(stockBack.search || '');
  const [emptyOnly, setEmptyOnly] = useState(Boolean(stockBack.emptyOnly));
  const [stockLocation, setStockLocation] = useState(stockBack.location || '');
  // Typing into the inventory list: 'rates' or 'count', and what was typed so far.
  const [stockMode, setStockModeState] = useState(null);
  const [stockEdits, setStockEdits] = useState({});
  const [stockEntry, setStockEntry] = useState({}); // the godowns, reason and notes those quantities are for: { from, to, reason, notes }
  const setStockMode = useCallback((mode) => { setStockEdits({}); setStockEntry({}); setStockModeState(mode); }, []);
  const [ordersOpen, setOrdersOpen] = useState(null); // 'list' | 'new'
  const [receivingOrder, setReceivingOrder] = useState(null); // the purchase form is for this order
  const [arrivalSort, setArrivalSort] = useState({ key: 'datetime', direction: 'desc' });
  const [dispatchSort, setDispatchSort] = useState({ key: 'datetime', direction: 'desc' });
  const [stockSort, setStockSort] = useState(stockBack.sort || { key: 'sku', direction: 'asc' });
  // Null until the user picks a tab, so the role-based default can win once the
  // dashboard tells us who is looking.
  const [pickedTableView, setActiveTableView] = useState(stockBack.page ? 'items' : TABLE_VIEWS[searchParams.get('view')] || null);
  const [processedDeepLink, setProcessedDeepLink] = useState('');
  const [highlightedShipmentKey, setHighlightedShipmentKey] = useState(null);
  const [arrivalExpandedId, setArrivalExpandedId] = useState(null);
  const [stockPage, setStockPage] = useState(stockBack.page || 1);
  const [arrivalPage, setArrivalPage] = useState(1);
  const [dispatchPage, setDispatchPage] = useState(1);
  const [arrivals, setArrivals] = useState([]);
  const [arrivalTotal, setArrivalTotal] = useState(0);
  const [arrivalFetching, setArrivalFetching] = useState(false);
  const [arrivalError, setArrivalError] = useState('');
  const [arrivalDays, setArrivalDays] = useState('');
  const [debouncedArrivalSearch, setDebouncedArrivalSearch] = useState('');
  const [arrivalRefreshKey, setArrivalRefreshKey] = useState(0);
  const [showroomRefreshKey, setShowroomRefreshKey] = useState(0);
  const [dispatches, setDispatches] = useState([]);
  const [dispatchTotal, setDispatchTotal] = useState(0);
  const [dispatchFetching, setDispatchFetching] = useState(false);
  const [dispatchError, setDispatchError] = useState('');
  const [dispatchDays, setDispatchDays] = useState('');
  const [debouncedDispatchSearch, setDebouncedDispatchSearch] = useState('');
  const [dispatchRefreshKey, setDispatchRefreshKey] = useState(0);
  const [editingArrivalId, setEditingArrivalId] = useState(null);
  const [editingBagArrivalId, setEditingBagArrivalId] = useState(null);
  const [editingDispatchId, setEditingDispatchId] = useState(null);
  // The To load item open in the Load sheet: { id, tally, rows, lines, rejectedNote }.
  const [loadState, setLoadState] = useState(null);
  // Tally invoices waiting to load: { on, items, blocked }.
  const [toLoad, setToLoad] = useState({ on: false, items: [], blocked: [], state: 'ready' }); // state: 'loading' (first time) | 'failed' | 'ready'
  const [toLoadRetry, setToLoadRetry] = useState(0);
  const [dispatchTab, setDispatchTab] = useState('manual');
  // ponytail: once Tally feeds To load, app-made invoices leave the strip and the form's picker (one source of work);
  // their own page and QR still open a prefilled dispatch.
  const appToDispatch = toLoad.on ? [] : (data?.toDispatch || []);
  // Set when the dispatch form was prefilled by scanning an invoice QR; sent with
  // the dispatch so the server links them and checks the items still match.
  const [salesInvoiceId, setSalesInvoiceId] = useState(null);
  // The dispatch form was opened for an invoice, so no unsaved draft belongs in it.
  const [fromInvoice, setFromInvoice] = useState(false);
  const processedInvoiceRef = useRef('');
  // The invoice being loaded into the dispatch form; cleared when the form is
  // opened for something else, so a slow response cannot overwrite it.
  const prefillRef = useRef(null);
  const ti = useInvoiceText();
  const [previewItemsPage, setPreviewItemsPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize();
  const [toast, setToast] = useState(null);
  const [reasonDialog, setReasonDialog] = useState(null);
  const [previewState, setPreviewState] = useState({
    open: false,
    loading: false,
    kind: null,
    title: '',
    description: '',
    record: null,
    items: [],
    documents: [],
    error: null,
  });
  const [shipmentActionLoading, setShipmentActionLoading] = useState(null);

  const arrivalSheetOpen = useStockFormStore((state) => state.arrivalSheetOpen);
  const dispatchSheetOpen = useStockFormStore((state) => state.dispatchSheetOpen);
  const setArrivalSheetOpen = useStockFormStore((state) => state.setArrivalSheetOpen);
  const setDispatchSheetOpen = useStockFormStore((state) => state.setDispatchSheetOpen);
  const arrivalAttachments = useStockFormStore((state) => state.arrivalAttachments);
  const dispatchAttachments = useStockFormStore((state) => state.dispatchAttachments);
  const setArrivalAttachment = useStockFormStore((state) => state.setArrivalAttachment);
  const setDispatchAttachment = useStockFormStore((state) => state.setDispatchAttachment);
  const resetArrivalAttachments = useStockFormStore((state) => state.resetArrivalAttachments);
  const resetDispatchAttachments = useStockFormStore((state) => state.resetDispatchAttachments);

  const arrivalForm = useForm({
    resolver: lazyZodResolver('arrivalFormSchema'),
    defaultValues: createInitialArrivalDraft(),
  });
  const dispatchForm = useForm({
    resolver: lazyZodResolver('dispatchFormSchema'),
    defaultValues: createInitialDispatchDraft(),
  });
  const arrivalItemsFieldArray = useFieldArray({ control: arrivalForm.control, name: 'items' });
  const dispatchItemsFieldArray = useFieldArray({ control: dispatchForm.control, name: 'items' });
  const arrivalDraft = useFormDraft(arrivalForm, 'purchase-tile', {
    userId: accessUser?.id, active: arrivalSheetOpen && !editingArrivalId && !editingBagArrivalId && !receivingOrder,
  });
  // Photos belong to the entry they were added to: closing the form drops them.
  useEffect(() => { if (!arrivalSheetOpen) resetArrivalAttachments(); }, [arrivalSheetOpen, resetArrivalAttachments]);
  useEffect(() => { if (!dispatchSheetOpen) resetDispatchAttachments(); }, [dispatchSheetOpen, resetDispatchAttachments]);
  const dispatchDraft = useFormDraft(dispatchForm, 'dispatch', {
    userId: accessUser?.id, active: dispatchSheetOpen && !editingDispatchId && !fromInvoice,
  });

  const activeTableView = pickedTableView ?? (accessRole === 'salesperson' ? 'items' : 'dispatches');
  const canCreateArrival = !getRoleFlags(accessRole).isReadOnly;

  const refreshDashboard = useCallback(async () => {
    const json = await fetchDashboardData();
    setData(json);
    if (json.role) setAccessRole(json.role);
    if (json.suggestions) setSuggestions(json.suggestions);
    setArrivalRefreshKey((k) => k + 1);
    setDispatchRefreshKey((k) => k + 1);
    setShowroomRefreshKey((k) => k + 1);
    return json;
  }, []);

  // A showroom move changes stock_items counters, so refetch and re-sync the
  // open preview — its record is a snapshot taken when the row was clicked.
  const handleShowroomChanged = useCallback(async () => {
    const json = await refreshDashboard();
    setPreviewState((current) => {
      if (current.kind !== 'stock' || !current.record?.id) return current;
      const fresh = (json?.activeItems || []).find((item) => item.id === current.record.id);
      return fresh ? { ...current, record: fresh } : current;
    });
  }, [refreshDashboard]);

  useEffect(() => {
    let mounted = true;

    async function loadData() {
      setError(null);
      try {
        // A revisit paints the last dashboard at once, then refreshes it.
        const json = await fetchDashboardData((cached) => {
          if (!mounted) return;
          setData(cached);
          if (cached.role) setAccessRole(cached.role);
          setLoading(false);
        });
        if (mounted) {
          setData(json);
          setDashboardReady(true);
          if (json.role) setAccessRole(json.role);
          if (json.suggestions) setSuggestions(json.suggestions);
        }
      } catch (err) {
        if (mounted) setError(err.message);
      } finally {
        if (mounted) setLoading(false);
      }
    }

    if (userLoading) return () => { mounted = false; };
      if (!user) {
        setLoading(false);
        setError(t('unauthorized'));
        return () => { mounted = false; };
      }

    loadData();

    return () => { mounted = false; };
  }, [user?.id, userLoading, t]);

  // Debounce arrival search — reset to page 1 when search text changes
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedArrivalSearch(arrivalSearch);
      setArrivalPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [arrivalSearch]);

  // Reset arrival page when the sort or period changes
  useEffect(() => {
    setArrivalPage(1);
  }, [arrivalSort.key, arrivalSort.direction, arrivalDays]);

  // Fetch arrivals from server whenever page/pageSize/search/sort/refreshKey changes
  useEffect(() => {
    if (!user) return;
    let mounted = true;
    setArrivalFetching(true);
    fetchArrivals({
      page: arrivalPage,
      pageSize,
      search: debouncedArrivalSearch,
      sortKey: arrivalSort.key,
      sortDir: arrivalSort.direction,
      days: arrivalDays,
    }, arrivalRefreshKey ? undefined : (cached) => {
      // Not after a save (refreshKey > 0): the cached rows predate it.
      if (!mounted) return;
      setArrivals(cached.arrivals || []);
      setArrivalTotal(cached.total || 0);
    })
      .then((result) => {
        if (!mounted) return;
        setArrivals(result.arrivals || []);
        setArrivalTotal(result.total || 0);
        setArrivalError('');
      })
      .catch((err) => {
        if (mounted) setArrivalError(err.message);
      })
      .finally(() => {
        if (mounted) setArrivalFetching(false);
      });
    return () => { mounted = false; };
  }, [user?.id, arrivalPage, pageSize, debouncedArrivalSearch, arrivalSort.key, arrivalSort.direction, arrivalDays, arrivalRefreshKey]);

  // Debounce dispatch search — reset to page 1 when search text changes
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedDispatchSearch(dispatchSearch);
      setDispatchPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [dispatchSearch]);

  // Reset dispatch page when the sort or period changes
  useEffect(() => {
    setDispatchPage(1);
  }, [dispatchSort.key, dispatchSort.direction, dispatchDays]);

  // Fetch dispatches from server whenever page/pageSize/search/sort/refreshKey changes
  useEffect(() => {
    if (!user) return;
    let mounted = true;
    setDispatchFetching(true);
    fetchDispatches({
      page: dispatchPage,
      pageSize,
      search: debouncedDispatchSearch,
      sortKey: dispatchSort.key,
      sortDir: dispatchSort.direction,
      days: dispatchDays,
    }, dispatchRefreshKey ? undefined : (cached) => {
      if (!mounted) return;
      setDispatches(cached.dispatches || []);
      setDispatchTotal(cached.total || 0);
    })
      .then((result) => {
        if (!mounted) return;
        setDispatches(result.dispatches || []);
        setDispatchTotal(result.total || 0);
        setDispatchError('');
      })
      .catch((err) => {
        if (mounted) setDispatchError(err.message);
      })
      .finally(() => {
        if (mounted) setDispatchFetching(false);
      });
    return () => { mounted = false; };
  }, [user?.id, dispatchPage, pageSize, debouncedDispatchSearch, dispatchSort.key, dispatchSort.direction, dispatchDays, dispatchRefreshKey]);

  // Tally invoices waiting to load, for the strip and the To load tab.
  useEffect(() => {
    if (!user || !['admin', 'manager', 'stock_maintainer'].includes(accessRole)) return undefined;
    let mounted = true;
    setToLoad((c) => (c.on || c.items.length ? c : { ...c, state: 'loading' }));
    fetch('/api/stock/to-load', { cache: 'no-store' })
      .then((res) => { if (!res.ok) throw new Error('to-load'); return res.json(); })
      .then((json) => { if (mounted) setToLoad({ ...json, state: 'ready' }); })
      .catch(() => { if (mounted) setToLoad((c) => ({ ...c, state: 'failed' })); }); // the list stays as it was, and says so
    return () => { mounted = false; };
  }, [user?.id, accessRole, dispatchRefreshKey, toLoadRetry]);

  const addPhoto = useCallback(async (kind, record, file) => {
    const ok = await attachPhotos({
      entry: { entityType: kind === 'arrival' ? 'inbound_shipment' : 'outbound_shipment', entityId: record.id, documentNumber: record.invoice_number },
      photos: { [kind === 'arrival' ? 'purchase_invoice' : 'sales_invoice']: file },
      onToast: setToast,
      t,
    });
    invalidateShipmentCache(kind, record.id);
    if (!ok) return;
    setToast({ type: 'success', message: t('photoUploaded') });
    const { documents = [] } = await fetchShipmentDocuments(kind, record.id).catch(() => ({}));
    setPreviewState((current) => (current.record?.id === record.id && current.kind === kind ? { ...current, documents } : current));
  }, [t]);

  const closePreview = useCallback(() => {
    setPreviewState((current) => ({ ...current, open: false }));
  }, []);

  const handleShipmentInlineAction = useCallback(async (kind, record, action, body = {}) => {
    if (!record?.id) return;
    const type = kind === 'arrival' ? 'inbound-shipments' : 'outbound-shipments';
    const loadingKey = `${type}-${record.id}-${action}`;
    setShipmentActionLoading(loadingKey);
    try {
      const response = await fetch(`/api/stock/${type}/${record.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...body }),
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || json.detail || 'Could not save. Try again.');
      const nextRecord = json.shipment ? { ...record, ...json.shipment } : record;
      setPreviewState((current) => current.record?.id === record.id ? { ...current, record: nextRecord } : current);
      setToast({ type: 'success', message: `${kind === 'arrival' ? 'Purchase' : 'Dispatch'} ${{ approve: 'approved', reject: 'rejected', request_changes: 'sent back for changes' }[action] || 'updated'}.` });
      refreshWaiting?.();
      await refreshDashboard();
    } catch (err) {
      setToast({ type: 'error', message: err.message || 'Could not save. Try again.' });
    } finally {
      setShipmentActionLoading(null);
    }
  }, [refreshDashboard, refreshWaiting]);

  const onApproveShipment = useCallback((kind, record) => handleShipmentInlineAction(kind, record, 'approve'), [handleShipmentInlineAction]);
  const onRejectShipment = useCallback((kind, record) => {
    setReasonDialog({
      title: 'Reject shipment',
      description: `${record?.shipment_number || 'This shipment'} will be marked rejected. No stock changes apply.`,
      placeholder: 'Reason for rejection (optional)',
      confirmText: 'Reject',
      tone: 'rose',
      onSubmit: (reason) => {
        const text = reason || 'Rejected from preview';
        handleShipmentInlineAction(kind, record, 'reject', { notes: text, reason: text });
      },
    });
  }, [handleShipmentInlineAction]);
  const onCloseDraft = useCallback((record) => {
    setReasonDialog({
      title: t('toLoadCloseTitle'),
      description: t('toLoadCloseDesc').replace('{number}', record?.invoice_number || ''),
      placeholder: t('toLoadClosePlaceholder'),
      required: true,
      isValid: (value) => value.trim().length >= 3,
      confirmText: t('toLoadCloseConfirm'),
      tone: 'rose',
      onSubmit: async (reason) => {
        await handleShipmentInlineAction('dispatch', record, 'close_draft', { notes: reason });
        closePreview();
        setDispatchRefreshKey((k) => k + 1);
      },
    });
  }, [handleShipmentInlineAction, closePreview, t]);
  const onRequestShipmentChanges = useCallback((kind, record) => {
    setReasonDialog({
      title: 'Request changes',
      description: `Send this back to whoever raised ${record?.shipment_number || 'it'}.`,
      placeholder: 'What changes are needed?',
      required: true,
      confirmText: 'Send request',
      onSubmit: (reason) => handleShipmentInlineAction(kind, record, 'request_changes', { notes: reason, reason }),
    });
  }, [handleShipmentInlineAction]);

  const openShipmentPreview = useCallback(async (kind, row) => {
    const shipmentType = kind === 'arrival' ? 'inbound_shipment' : 'outbound_shipment';
    const endpoint = kind === 'arrival'
      ? `/api/stock/inbound-shipments/${row.id}`
      : `/api/stock/outbound-shipments/${row.id}`;
    setPreviewItemsPage(1);

    const cacheKey = `${kind}-${row.id}`;
    if (shipmentCache.has(cacheKey)) {
      const cached = shipmentCache.get(cacheKey);
      setPreviewState({
        open: true,
        loading: false,
        kind,
        title: `${kind === 'arrival' ? (language === 'hi' ? 'खरीद' : 'Purchase') : (language === 'hi' ? 'डिस्पैच' : 'Dispatch')} ${cached.shipment?.shipment_number || row.shipment_number}`,
        description: kind === 'arrival' ? t('inboundPreviewDesc') : t('outboundPreviewDesc'),
        record: cached.shipment || row,
        items: cached.items || [],
        documents: cached.documents || [],
        tally: cached.tally || null,
        error: null,
      });
      return;
    }

    setPreviewState({
      open: true,
      loading: true,
      kind,
      title: `${kind === 'arrival' ? (language === 'hi' ? 'खरीद' : 'Purchase') : (language === 'hi' ? 'डिस्पैच' : 'Dispatch')} ${row.shipment_number}`,
      description: '',
      record: row,
      items: [],
      documents: [],
      error: null,
    });

    try {
      const shipmentJson = await fetchShipmentDetails(kind, row.id);

      setPreviewState({
        open: true,
        loading: false,
        kind,
        title: `${kind === 'arrival' ? (language === 'hi' ? 'खरीद' : 'Purchase') : (language === 'hi' ? 'डिस्पैच' : 'Dispatch')} ${shipmentJson.shipment?.shipment_number || row.shipment_number}`,
        description: kind === 'arrival' ? t('inboundPreviewDesc') : t('outboundPreviewDesc'),
        record: shipmentJson.shipment || row,
        items: shipmentJson.items || [],
        documents: shipmentJson.documents || [],
        tally: shipmentJson.tally || null,
        error: null,
      });
    } catch (fetchError) {
      setPreviewState({
        open: true,
        loading: false,
        kind,
        title: `${kind === 'arrival' ? (language === 'hi' ? 'खरीद' : 'Purchase') : (language === 'hi' ? 'डिस्पैच' : 'Dispatch')} ${row.shipment_number}`,
        description: t('unableToLoadDetails'),
        record: row,
        items: [],
        documents: [],
        error: fetchError.message,
      });
    }
  }, [language, t]);

  const openStockItemPreview = useCallback((item, locationName = null) => {
    setPreviewItemsPage(1);
    setPreviewState({
      open: true,
      loading: false,
      kind: 'stock',
      locationName,
      title: `${item.sku} • ${item.name}`,
      description: t('currentStockDesc'),
      record: item,
      items: [],
      documents: [],
      error: null,
    });
  }, [t]);

  // Checked only once a save was tried: before that, picking a product would mark its empty quantities as mistakes.
  const autoPopulateArrivalItem = useCallback((index, matchedItem) => {
    const item = arrivalForm.getValues(`items.${index}`);
    arrivalForm.setValue(`items.${index}`, {
      ...item,
      itemId: String(matchedItem.id),
      itemName: matchedItem.name || item.itemName,
      brandName: matchedItem.brand_name || item.brandName,
      divisionName: matchedItem.division_name || matchedItem.department || item.divisionName,
      finish: matchedItem.finish || item.finish,
      grade: matchedItem.grade || item.grade,
      sizeLabel: matchedItem.size_label || item.sizeLabel,
      sizeWidthMm: matchedItem.width_mm != null ? String(matchedItem.width_mm) : item.sizeWidthMm,
      sizeLengthMm: matchedItem.length_mm != null ? String(matchedItem.length_mm) : item.sizeLengthMm,
      sizeUnit: matchedItem.size_unit || item.sizeUnit || 'mm',
      thicknessMm: matchedItem.thickness_mm != null ? String(matchedItem.thickness_mm) : item.thicknessMm,
      piecesPerBox: matchedItem.pieces_per_box != null ? String(matchedItem.pieces_per_box) : item.piecesPerBox,
      reorderLevel: matchedItem.reorder_level != null ? String(matchedItem.reorder_level) : item.reorderLevel,
      description: matchedItem.description || item.description,
      hsnCode: matchedItem.hsn_code || item.hsnCode,
      costPerSqm: matchedItem.cost_per_sqm != null ? String(matchedItem.cost_per_sqm) : item.costPerSqm,
    }, { shouldDirty: true, shouldValidate: arrivalForm.formState.isSubmitted });
  }, [arrivalForm]);

  const handleArrivalItemNameChange = useCallback((index, value) => {
    arrivalForm.setValue(`items.${index}.itemName`, value, { shouldDirty: true, shouldValidate: arrivalForm.formState.isSubmitted });
    const matchedItem = findMatchingActiveItem(data?.activeItems, value);
    if (matchedItem) {
      autoPopulateArrivalItem(index, matchedItem);
      return;
    }
    arrivalForm.setValue(`items.${index}.itemId`, '', { shouldDirty: true, shouldValidate: arrivalForm.formState.isSubmitted });
  }, [arrivalForm, data?.activeItems, autoPopulateArrivalItem]);

  const handleArrivalItemGradeChange = useCallback((index, value) => {
    arrivalForm.setValue(`items.${index}.grade`, value, { shouldDirty: true, shouldValidate: arrivalForm.formState.isSubmitted });
    const currentItem = arrivalForm.getValues(`items.${index}`);
    if (!currentItem?.itemId) return;
    const matched = findActiveItemByNameAndGrade(data?.activeItems, currentItem.itemName, value);
    if (matched) {
      autoPopulateArrivalItem(index, matched);
    } else {
      arrivalForm.setValue(`items.${index}.itemId`, '', { shouldDirty: true, shouldValidate: arrivalForm.formState.isSubmitted });
    }
  }, [arrivalForm, data?.activeItems, autoPopulateArrivalItem]);

  const addArrivalItemRow = useCallback(() => { arrivalItemsFieldArray.append(createArrivalItemRow()); }, [arrivalItemsFieldArray]);
  const addDispatchItemRow = useCallback(() => { dispatchItemsFieldArray.append(createDispatchItemRow()); }, [dispatchItemsFieldArray]);

  const handleArrivalSubmit = useCallback(async (values) => {
    setArrivalNotice(null);
    setArrivalSubmitting(true);

    if (!canCreateArrival) {
      setArrivalNotice({ type: 'warning', message: t('insufficientNewPurchase') });
      setArrivalSubmitting(false);
      return;
    }

    try {
      const items = values.items
        .map((item) => {
          const piecesPerBox = toNumber(item.piecesPerBox);
          const wholeQty = toNumber(item.wholeQty);
          const brokenQty = toNumber(item.brokenQty);
          const orderedBoxes = item.orderedBoxes === '' ? null : toNumber(item.orderedBoxes);
          const widthMm = item.sizeWidthMm === '' ? null : toNumber(item.sizeWidthMm);
          const lengthMm = item.sizeLengthMm === '' ? null : toNumber(item.sizeLengthMm);
          const composedSizeLabel = widthMm && lengthMm ? `${widthMm}x${lengthMm}` : trimText(item.sizeLabel);
          const sizeSqm = parseSizeLabelSqm(composedSizeLabel);
          const sqmPerBox = sizeSqm && piecesPerBox > 0 ? sizeSqm * piecesPerBox : null;
          const inferredQtySqm = sqmPerBox != null ? round3((wholeQty + brokenQty) * sqmPerBox) : null;
          const qtySqm = item.qtySqm === '' ? inferredQtySqm : toNumber(item.qtySqm);
          const costPerSqm = item.costPerSqm === '' ? null : toNumber(item.costPerSqm);
          const unitPrice = costPerSqm != null && qtySqm != null ? Number((costPerSqm * qtySqm).toFixed(2)) : 0;

          return {
            itemId: trimText(item.itemId),
            itemName: trimText(item.itemName),
            brandName: trimText(item.brandName),
            divisionName: trimText(item.divisionName),
            finish: trimText(item.finish),
            grade: trimText(item.grade),
            sizeLabel: composedSizeLabel,
            sizeUnit: trimText(item.sizeUnit) || 'mm',
            widthMm,
            lengthMm,
            hsnCode: trimText(item.hsnCode),
            thicknessMm: item.thicknessMm === '' ? null : toNumber(item.thicknessMm),
            piecesPerBox,
            reorderLevel: toNumber(item.reorderLevel),
            description: trimText(item.description),
            orderedBoxes,
            wholeQty,
            brokenQty,
            qtySqm,
            costPerSqm,
            unitPrice,
            discountAmount: toNumber(item.discountAmount),
            notes: trimText(item.notes),
          };
        })
        .filter((item) => item.itemId || item.itemName || item.wholeQty > 0 || item.brokenQty > 0 || item.notes);

      if (items.length === 0) throw new Error(t('addOneItem'));
      if (items.some((item) => !item.itemId && (!item.itemName || !item.brandName || !item.sizeLabel))) throw new Error(t('existingTileError'));
      if (items.some((item) => item.wholeQty === 0 && item.brokenQty === 0)) throw new Error(t('qtyError'));

      const endpoint = editingArrivalId
        ? `/api/stock/inbound-shipments/${editingArrivalId}`
        : '/api/stock/inbound-shipments';

      const response = await fetch(endpoint, {
        method: editingArrivalId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: editingArrivalId ? 'update' : undefined,
          purchaseOrderId: values.purchaseOrderId || undefined,
          purchaseNumber: trimText(values.shipmentNumber) || undefined,
          purchaseDate: values.invoiceDate || undefined,
          shipmentNumber: trimText(values.shipmentNumber) || undefined,
          supplierName: trimText(values.supplierName) || undefined,
          truckLicensePlate: trimText(values.truckLicensePlate) || undefined,
          truckNumber: trimText(values.truckLicensePlate) || undefined,
          driverName: trimText(values.driverName) || undefined,
          invoiceNumber: trimText(values.invoiceNumber) || undefined,
          invoiceDate: values.invoiceDate || undefined,
          originCity: trimText(values.originCity) || undefined,
          destinationWarehouseName: trimText(values.destinationWarehouseName) || undefined,
          transporterName: trimText(values.transporterName) || undefined,
          // Always sent, null included: null means "a delivery of its own",
          // while a missing key would keep the purchase on its current trip.
          tripId: values.tripId || null,
          // The operator's answer, which the server needs before it will start
          // a second trip for a lorry already charged that day.
          tripChoice: values.tripChoice || undefined,
          deliveryCost: toNumber(values.transportCost),
          unloadingLabourCost: toNumber(values.laborCost),
          handlingCostPercent: values.handlingCostPercent === '' ? undefined : toNumber(values.handlingCostPercent),
          fuelCostPercent: values.fuelCostPercent === '' ? undefined : toNumber(values.fuelCostPercent),
          gstPercent: values.gstPercent === '' ? undefined : toNumber(values.gstPercent),
          freightWeightKg: values.freightWeightKg === '' ? undefined : toNumber(values.freightWeightKg),
          discountAmount: values.discountAmount === '' ? 0 : toNumber(values.discountAmount),
          notes: trimText(values.notes) || undefined,
          items: items.map((item) => ({
            itemId: item.itemId ? Number(item.itemId) : undefined,
            itemName: item.itemName || undefined,
            brandName: item.brandName || undefined,
            divisionName: item.divisionName || undefined,
            department: item.divisionName || item.brandName || undefined,
            finish: item.finish || undefined,
            grade: item.grade || undefined,
            sizeLabel: item.sizeLabel || undefined,
            sizeUnit: item.sizeUnit || undefined,
            widthMm: item.widthMm ?? undefined,
            lengthMm: item.lengthMm ?? undefined,
            hsnCode: item.hsnCode || undefined,
            thicknessMm: item.thicknessMm ?? undefined,
            piecesPerBox: item.piecesPerBox || undefined,
            reorderLevel: item.reorderLevel || undefined,
            description: item.description || undefined,
            orderedBoxes: item.orderedBoxes || undefined,
            qtySqm: item.qtySqm ?? undefined,
            costPerSqm: item.costPerSqm ?? undefined,
            unitPrice: item.unitPrice || undefined,
            discountAmount: item.discountAmount,
            wholeQty: item.wholeQty,
            brokenQty: item.brokenQty,
            notes: item.notes || undefined,
          })),
        }),
      });

      const json = await response.json();
      if (!response.ok) throw new Error(json.error || json.detail || 'Failed to submit purchase');

      invalidateShipmentCache('arrival', editingArrivalId);
      if (json.shipment?.id) {
        invalidateShipmentCache('arrival', json.shipment.id);
      }

      if (!editingArrivalId && !receivingOrder) arrivalDraft.clear();
      arrivalForm.reset(createInitialArrivalDraft());
      resetArrivalAttachments();
      setArrivalSheetOpen(false);
      const arrivalSuccessMsg = editingArrivalId
        ? `${language === 'hi' ? 'खरीद' : 'Purchase'} ${json.shipment?.shipment_number || ''} ${language === 'hi' ? 'अपडेट किया गया।' : 'updated.'}`
        : `${language === 'hi' ? 'खरीद' : 'Purchase'} ${json.shipment?.shipment_number || ''} ${t('sentForReview')}`;
      setArrivalNotice({ type: 'success', message: arrivalSuccessMsg });
      setEditingArrivalId(null);

      await attachPhotos({
        entry: { entityType: 'inbound_shipment', entityId: json.shipment?.id, documentNumber: trimText(values.invoiceNumber) },
        photos: { purchase_invoice: arrivalAttachments.purchaseInvoice, transporter_bill: arrivalAttachments.transporterBill },
        onToast: setToast,
        t,
      });

      try {
        await refreshDashboard();
      } catch (refreshError) {
        setToast({ type: 'warning', message: `${t('refreshFailed')} ${refreshError.message}` });
      }
    } catch (submitError) {
      setArrivalNotice({ type: 'error', message: submitError.message });
    } finally {
      setArrivalSubmitting(false);
    }
  }, [canCreateArrival, arrivalForm, arrivalAttachments, resetArrivalAttachments, setArrivalSheetOpen, refreshDashboard, editingArrivalId, language, t, arrivalDraft, receivingOrder]);

  const handleNewArrival = useCallback(() => {
    setEditingArrivalId(null);
    arrivalForm.reset(createInitialArrivalDraft());
    setArrivalNotice(null);
    setArrivalSheetOpen(true);
  }, [arrivalForm, setArrivalSheetOpen]);

  // Goods against a purchase order: the usual purchase form, already filled.
  // Bags and stone have their own forms, filled in purchases-panel.js.
  const handleReceiveOrder = useCallback((order) => {
    setOrdersOpen(null);
    setEditingArrivalId(null);
    setArrivalNotice(null);
    setReceivingOrder(order);
    if (order.items[0].kind === 'tile') {
      const byId = new Map((data?.activeItems || []).map((item) => [Number(item.id), item]));
      arrivalForm.reset({
        ...createInitialArrivalDraft(),
        purchaseOrderId: String(order.id),
        supplierName: order.supplier_name || '',
        items: order.items.map((item) => ({ ...createArrivalItemRow(), itemId: String(item.itemId), itemName: item.name, orderedBoxes: String(item.qty), wholeQty: String(item.qty) })),
      });
      order.items.forEach((item, index) => { if (byId.has(item.itemId)) autoPopulateArrivalItem(index, byId.get(item.itemId)); });
    }
    setArrivalSheetOpen(true);
  }, [arrivalForm, autoPopulateArrivalItem, data?.activeItems, setArrivalSheetOpen]);
  useEffect(() => { if (!arrivalSheetOpen) setReceivingOrder(null); }, [arrivalSheetOpen]);

  const handleEditArrival = useCallback(async (row) => {
    // Blank and locked until the right purchase is in: a half-typed one must
    // never be there to save over it.
    arrivalForm.reset(createInitialArrivalDraft());
    setArrivalNotice({ type: 'loading', message: t('loadingPurchaseDetails') });
    setArrivalSheetOpen(true);
    setEditingArrivalId(row.id);

    try {
      const json = await fetchShipmentDetails('arrival', row.id);

      const s = json.shipment;
      const items = json.items || [];

      if (items.some((i) => i.unit_of_measure === 'bag')) {
        setArrivalSheetOpen(false);
        setEditingArrivalId(null);
        setArrivalNotice(null);
        setEditingBagArrivalId(row.id);
        return;
      }

      arrivalForm.reset({
        shipmentNumber: s.shipment_number || '',
        supplierName: s.supplier_name || '',
        truckLicensePlate: s.truck_license_plate || s.truck_license_plate_snapshot || '',
        driverName: s.driver_name || s.driver_name_snapshot || '',
        invoiceNumber: s.invoice_number || '',
        invoiceDate: s.invoice_date ? s.invoice_date.split('T')[0] : '',
        originCity: s.origin_city || '',
        destinationWarehouseName: s.destination_warehouse_name || '',
        transporterName: s.transporter_name || '',
        transporterUnknown: !(s.transporter_name || s.truck_license_plate || s.driver_name),
        // Freight lives on the truck trip; the shipment's own columns are 0.
        tripId: s.trip_id ? String(s.trip_id) : '',
        transportCost: s.trip_delivery_cost ?? s.delivery_cost ?? '',
        laborCost: s.trip_unloading_labour_cost ?? s.unloading_labour_cost ?? '',
        handlingCostPercent: s.handling_cost_percent != null ? String(s.handling_cost_percent) : '1.0',
        fuelCostPercent: s.fuel_cost_percent != null ? String(s.fuel_cost_percent) : '5.0',
        gstPercent: s.gst_percent != null ? String(s.gst_percent) : '18.0',
        freightWeightKg: s.freight_weight_kg != null ? String(s.freight_weight_kg) : '',
        discountAmount: s.discount_amount != null && Number(s.discount_amount) !== 0 ? String(s.discount_amount) : '',
        notes: s.notes || '',
        items: items.length > 0 ? items.map(item => {
          const parsedDims = parseSizeLabelDimensions(item.size_label);
          return ({
          itemId: String(item.item_id),
          itemName: item.item_name || '',
          brandName: item.brand_name || '',
          typeName: item.type_name || '',
          divisionName: item.division_name || '',
          finish: item.finish || '',
          grade: item.grade || '',
          sizeLabel: item.size_label || '',
          sizeWidthMm: item.size_width_mm != null ? String(item.size_width_mm) : (parsedDims?.widthMm != null ? String(parsedDims.widthMm) : ''),
          sizeLengthMm: item.size_length_mm != null ? String(item.size_length_mm) : (parsedDims?.lengthMm != null ? String(parsedDims.lengthMm) : ''),
          sizeUnit: item.size_unit || 'mm',
          hsnCode: item.hsn_code || '',
          thicknessMm: item.thickness_mm != null ? String(item.thickness_mm) : '',
          piecesPerBox: item.pieces_per_box != null ? String(item.pieces_per_box) : '',
          reorderLevel: '',
          description: item.description || '',
          orderedBoxes: item.ordered_qty != null ? String(item.ordered_qty) : '',
          wholeQty: String(item.received_whole_qty ?? 0),
          brokenQty: String(item.received_broken_qty ?? 0),
          costPerSqm: item.cost_per_sqm != null ? String(item.cost_per_sqm) : '',
          qtySqm: item.qty_sqm != null ? String(item.qty_sqm) : '',
          weightPerUnitKg: item.weight_per_unit_kg != null ? String(item.weight_per_unit_kg) : '',
          ratePerBag: item.cost_per_bag != null ? String(item.cost_per_bag) : '',
          qtyBags: item.unit_of_measure === 'bag' ? String(item.received_whole_qty ?? 0) : '',
          discountAmount: item.discount_amount != null && Number(item.discount_amount) !== 0 ? String(item.discount_amount) : '',
          notes: item.notes || '',
        });}) : [createArrivalItemRow()],
      });
      setArrivalNotice(null);
    } catch (err) {
      setArrivalSheetOpen(false);
      setEditingArrivalId(null);
      setToast({ type: 'error', message: err.message });
    }
  }, [arrivalForm, setArrivalSheetOpen, t]);

  const handleNewDispatch = useCallback(() => {
    prefillRef.current = null;
    setLoadState(null);
    setEditingDispatchId(null);
    setSalesInvoiceId(null);
    setFromInvoice(false);
    resetDispatchAttachments();
    dispatchForm.reset(createInitialDispatchDraft());
    setDispatchNotice(null);
    // Tally invoices waiting: the sheet opens on To load; Enter manually is the other tab.
    setDispatchTab(toLoad.items.length || toLoad.state !== 'ready' ? 'toLoad' : 'manual');
    setDispatchSheetOpen(true);
  }, [dispatchForm, setDispatchSheetOpen, toLoad.items.length, toLoad.state, resetDispatchAttachments]);

  const handleEditDispatch = useCallback(async (row) => {
    prefillRef.current = null;
    setLoadState(null);
    dispatchForm.reset(createInitialDispatchDraft()); // as for purchases, above
    setDispatchNotice({ type: 'loading', message: t('loadingDispatchDetails') });
    setDispatchSheetOpen(true);
    setEditingDispatchId(row.id);
    setSalesInvoiceId(null);

    try {
      const json = await fetchShipmentDetails('dispatch', row.id);

      const shipment = json.shipment;
      const items = json.items || [];

      dispatchForm.reset({
        approved: shipment.approval_status === 'approved',
        // Older dispatches have none: they load at the default godown.
        sourceLocationId: String(shipment.source_location_id ?? (suggestions.godowns || []).find((g) => g.isDefault)?.id ?? ''),
        customerName: shipment.customer_name || '',
        customerPhoneNumber: shipment.customer_phone_number || '',
        truckLicensePlate: shipment.truck_license_plate_snapshot || shipment.truck_number_snapshot || '',
        driverName: shipment.driver_name_snapshot || '',
        invoiceNumber: shipment.invoice_number || '',
        salespersonName: shipment.salesperson_name || '',
        salespersonUserId: shipment.salesperson_user_id != null ? String(shipment.salesperson_user_id) : '',
        dispatchDate: (shipment.dispatch_date || shipment.created_at) ? (() => {
          const d = new Date(shipment.dispatch_date || shipment.created_at);
          const pad = (n) => String(n).padStart(2, '0');
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        })() : '',
        transportCost: shipment.transport_cost ?? '',
        laborCost: shipment.loading_labour_cost ?? '',
        notes: shipment.notes || '',
        items: formItemsOf(items),
      });
      setDispatchNotice(null);
    } catch (err) {
      setDispatchSheetOpen(false);
      setEditingDispatchId(null);
      setToast({ type: 'error', message: err.message });
    }
  }, [dispatchForm, setDispatchSheetOpen, t, suggestions.godowns]);

  // Opens a To load item in the Load sheet. `keep`: the truck and driver already typed in a new dispatch.
  const handleLoadDraft = useCallback(async (row, keep = null) => {
    prefillRef.current = null;
    closePreview();
    setActiveTableView('dispatches');
    setSalesInvoiceId(null);
    setFromInvoice(true); // no unsaved-form draft belongs in it
    if (!keep) resetDispatchAttachments(); // `keep` is the same truck, so its photos stay
    dispatchForm.reset(createInitialDispatchDraft());
    setDispatchNotice({ type: 'loading', message: t('loadingDispatchDetails') });
    setDispatchSheetOpen(true);
    setEditingDispatchId(row.id);
    setLoadState({ id: row.id, tally: null, rows: [], lines: [], rejectedNote: row.rejected_note || null });
    try {
      invalidateShipmentCache('dispatch', row.id);
      const json = await fetchShipmentDetails('dispatch', row.id);
      const { shipment, tally } = json;
      if (shipment.approval_status !== 'draft' || shipment.status !== 'draft' || !tally) throw new Error(t('toLoadGone'));
      const items = formItemsOf(json.items || []);
      const billed = new Map();
      for (const r of tally.billed) billed.set(lineKey(r), (billed.get(lineKey(r)) || 0) + lineQtyOf(r));
      dispatchForm.reset({
        ...createInitialDispatchDraft(),
        approved: false,
        sourceLocationId: String(shipment.source_location_id ?? ''),
        customerName: shipment.customer_name || tally.partyName || '',
        customerId: shipment.customer_id != null ? String(shipment.customer_id) : '',
        customerPhoneNumber: shipment.customer_phone_number || tally.phone || '',
        truckLicensePlate: keep?.truck || shipment.truck_license_plate_snapshot || '',
        driverName: keep?.driver || shipment.driver_name_snapshot || '',
        invoiceNumber: shipment.invoice_number || tally.number || '',
        dispatchDate: tally.date ? `${tally.date}T00:00` : '',
        salespersonName: shipment.salesperson_name || '',
        salespersonUserId: shipment.salesperson_user_id != null ? String(shipment.salesperson_user_id) : '',
        notes: shipment.notes || '',
        items,
      });
      setLoadState((current) => (current?.id === row.id ? {
        ...current,
        tally,
        rows: tally.left,
        lines: items.map((item) => ({ billed: billed.get(lineKey(item)) ?? lineQtyOf(item), left: lineQtyOf(item) })),
      } : current));
      setDispatchNotice(null);
    } catch (err) {
      setDispatchSheetOpen(false);
      setEditingDispatchId(null);
      setLoadState(null);
      setToast({ type: 'error', message: err.message });
      setDispatchRefreshKey((k) => k + 1);
    }
  }, [dispatchForm, setDispatchSheetOpen, t, closePreview, resetDispatchAttachments]);

  const handleDispatchSubmit = useCallback(async (values) => {
    setDispatchNotice(null);
    setDispatchSubmitting(true);

    try {
      const customerName = trimText(values.customerName);
      if (!customerName) throw new Error('Customer name is required.');

      const items = values.items
        // Loading: a line left on None stays in To load.
        .filter((item) => !(loadState && item.skip))
        .map((item) => {
          const isBag = item.itemCategory === 'bag';
          const isStone = item.itemCategory === 'stone';
          const flat = isBag || isStone;
          return {
            itemId: trimText(item.itemId),
            itemCategory: item.itemCategory || 'tile',
            isBag,
            loadedWholeQty: flat ? 0 : (item.fromBroken ? 0 : toNumber(item.loadedWholeQty)),
            // The toggle clears the other field, so a broken qty left on a whole line
            // can only be one an older dispatch saved with both: keep it.
            loadedBrokenQty: flat ? 0 : toNumber(item.loadedBrokenQty),
            fromBroken: Boolean(item.fromBroken),
            qtyBags: isBag ? toNumber(item.qtyBags) : 0,
            qtySqft: isStone ? toNumber(item.qtySqft) : 0,
            sellUnit: isBag ? 'bag' : isStone ? 'sqft' : (item.sellUnit || 'box'),
            ratePerUnit: item.ratePerUnit == null || item.ratePerUnit === '' ? null : toNumber(item.ratePerUnit),
            returnWholeQty: flat ? null : (item.returnWholeQty === '' ? null : toNumber(item.returnWholeQty)),
            returnBrokenQty: flat ? null : (item.returnBrokenQty === '' ? null : toNumber(item.returnBrokenQty)),
            returnQtyBags: isBag ? (item.returnQtyBags === '' ? 0 : toNumber(item.returnQtyBags)) : 0,
            returnQtySqft: isStone ? (item.returnQtySqft === '' ? 0 : toNumber(item.returnQtySqft)) : 0,
            notes: trimText(item.notes),
          };
        })
        .filter((item) => item.itemId);

      if (items.length === 0) throw new Error(loadState ? t('toLoadNoneLoaded') : t('addOneItem'));
      if (items.some((item) => !item.itemId)) throw new Error(t('selectItem'));

      const payload = {
        customerName,
        customerId: values.customerId || undefined,
        customerPhoneNumber: trimText(values.customerPhoneNumber) || undefined,
        truckLicensePlate: trimText(values.truckLicensePlate) || undefined,
        truckNumber: trimText(values.truckLicensePlate) || undefined,
        driverName: trimText(values.driverName) || undefined,
        invoiceNumber: trimText(values.invoiceNumber) || undefined,
        salespersonName: trimText(values.salespersonName) || undefined,
        salespersonUserId: values.salespersonUserId ? Number(values.salespersonUserId) : undefined,
        dispatchDate: values.dispatchDate || undefined,
        // Blank: the server uses this person's godown.
        sourceLocationId: values.sourceLocationId ? Number(values.sourceLocationId) : undefined,
        transportCost: 0,
        loadingLabourCost: 0,
        notes: trimText(values.notes) || undefined,
        ...(salesInvoiceId && !editingDispatchId ? { salesInvoiceId } : {}),
        items: items.map((item) => ({
          itemId: Number(item.itemId),
          itemCategory: item.itemCategory,
          loadedWholeQty: item.loadedWholeQty,
          loadedBrokenQty: item.loadedBrokenQty,
          fromBroken: item.fromBroken,
          qtyBags: item.qtyBags,
          qtySqft: item.qtySqft,
          sellUnit: item.sellUnit,
          ratePerUnit: item.ratePerUnit,
          returnWholeQty: item.returnWholeQty,
          returnBrokenQty: item.returnBrokenQty,
          returnQtyBags: item.returnQtyBags,
          returnQtySqft: item.returnQtySqft,
          notes: item.notes || undefined,
        })),
      };

      const endpoint = editingDispatchId
        ? `/api/stock/outbound-shipments/${editingDispatchId}`
        : '/api/stock/outbound-shipments';

      const response = await fetch(endpoint, {
        method: editingDispatchId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingDispatchId ? { ...payload, action: loadState ? 'submit' : 'update' } : payload),
      });

      const json = await response.json();
      if (!response.ok) throw new Error(json.error || json.detail || 'Failed to submit dispatch');

      invalidateShipmentCache('dispatch', editingDispatchId);
      if (json.shipment?.id) {
        invalidateShipmentCache('dispatch', json.shipment.id);
      }

      // A dispatch filled from an invoice never was the draft: a half-typed one stays.
      if (!editingDispatchId && !fromInvoice) dispatchDraft.clear();
      dispatchForm.reset(createInitialDispatchDraft());
      resetDispatchAttachments();
      setDispatchSheetOpen(false);
      const rest = loadState ? qtyText(unitTotals(json.toLoad || []), tc) : '';
      const successMsg = loadState
        ? (rest ? t('toLoadSentRest').replace('{rest}', rest) : t('toLoadSent'))
        : editingDispatchId ? `${language === 'hi' ? 'डिस्पैच' : 'Dispatch'} ${json.shipment?.shipment_number || ''} ${language === 'hi' ? 'अपडेट किया गया।' : 'updated.'}` : `${language === 'hi' ? 'डिस्पैच' : 'Dispatch'} ${json.shipment?.shipment_number || ''} ${t('sentForReview')}`;
      setDispatchNotice({ type: 'success', message: successMsg });
      setEditingDispatchId(null);
      setSalesInvoiceId(null);
      setLoadState(null);

      await attachPhotos({
        entry: { entityType: 'outbound_shipment', entityId: json.shipment?.id, documentNumber: trimText(values.invoiceNumber) },
        photos: { sales_invoice: dispatchAttachments.salesInvoice, gatepass: dispatchAttachments.gatepass },
        onToast: setToast,
        t,
      });

      try {
        await refreshDashboard();
      } catch (refreshError) {
        setToast({ type: 'warning', message: `${t('refreshFailed')} ${refreshError.message}` });
      }
    } catch (submitError) {
      setDispatchNotice({ type: 'error', message: submitError.message });
    } finally {
      setDispatchSubmitting(false);
    }
  }, [dispatchForm, dispatchAttachments, resetDispatchAttachments, setDispatchSheetOpen, refreshDashboard, editingDispatchId, salesInvoiceId, dispatchDraft, loadState, tc, fromInvoice]);

  const handleArrivalInvalid = useCallback(() => {
    setArrivalNotice({ type: 'error', message: t('fixPurchaseFields') });
  }, [t]);

  const handleDispatchInvalid = useCallback(() => {
    setDispatchNotice({ type: 'error', message: t('fixDispatchFields') });
  }, [t]);

  const tableViewTabs = [
    { id: 'dispatches', label: t('dispatches'), icon: Send },
    { id: 'purchases', label: t('purchases'), icon: PackageCheck },
    { id: 'items', label: t('currentStock'), icon: Boxes },
    { id: 'showroom', label: tc.showroom ?? 'Showroom', icon: Store },
  ];
  // Salespeople answer "is it in stock?" all day, so physical stock leads for them.
  if (accessRole === 'salesperson') tableViewTabs.unshift(...tableViewTabs.splice(2, 1));

  // ponytail: one tab strip, rendered inside whichever panel's header is on screen.
  const tabsBar = (
    <TabTrack>
      {tableViewTabs.map((tab) => {
        const isActive = activeTableView === tab.id;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setActiveTableView(tab.id);
              window.history.replaceState(null, '', '/stock?view=' + tab.id);
            }}
            aria-label={tab.label}
            aria-current={isActive ? 'true' : undefined}
            className={tabButtonClass(isActive, tableViewTabs.length)}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="min-w-0 truncate">
              {tab.label}
            </span>
          </button>
        );
      })}
    </TabTrack>
  );

  // arrival rows come from server — no client-side filtering or sorting needed

  // dispatch rows come from server — no client-side filtering or sorting needed

  const stockRows = useMemo(() => {
    const rows = getSortedRows(
    inventoryAt(data?.activeItems || [], stockLocation, stockMode)
      .filter((item) => {
        if (emptyOnly && !stockMode && !outOfStockItem(item)) return false;
        const query = normalizeSearchValue(stockSearch);
        if (!query) return true;
        return [item.sku, item.name, item.brand_name, item.division_name, item.type_name, item.finish, item.size_label, item.last_slab_size_label, item.current_whole_qty, item.current_sqft, item.current_broken_qty, item.showroom_whole_qty, item.showroom_sqft, item.reorder_level].some((value) => matchesQuery(value, query));
      }),
    stockSort,
    {
      sku: (item) => item.sku || '',
      name: (item) => item.name || '',
      size: (item) => item.size_label || '',
      // Stone rows carry their quantity in current_sqft, so sorting by the
      // quantity column must fall back to it or every stone row sorts as 0.
      whole: (item) => item.unit_of_measure === 'sqft'
        ? Number(item.current_sqft || 0)
        : Number(item.current_whole_qty || 0),
      broken: (item) => Number(item.current_broken_qty || 0),
      // Same stone fallback as `whole` — showroom stone qty lives in sqft.
      showroom: (item) => showroomSplit(item).total,
      reorder: (item) => Number(item.reorder_level || 0),
    }
    );
    // Until a column is picked: what can be sold first, then the rest. Most of
    // the list is products with none left, and they used to fill the first pages.
    return stockSort.key === 'sku' ? [...rows.filter((item) => !outOfStockItem(item)), ...rows.filter(outOfStockItem)] : rows;
  }, [data?.activeItems, stockSearch, stockSort, stockLocation, stockMode, emptyOnly]);
  // A new search or godown starts at its first page (not on the first render, which may be a return).
  const stockFilterKey = useRef(`${stockSearch}|${stockLocation}|${emptyOnly}`);
  useEffect(() => {
    const key = `${stockSearch}|${stockLocation}|${emptyOnly}`;
    if (key !== stockFilterKey.current) { stockFilterKey.current = key; setStockPage(1); }
  }, [stockSearch, stockLocation, emptyOnly]);
  // Back where the list was scrolled to, once its rows are there.
  const restoreStock = useRef(Boolean(stockBack.page));
  useEffect(() => {
    if (!dashboardReady || loading || !restoreStock.current || activeTableView !== 'items') return;
    const frame = requestAnimationFrame(() => {
      restoreStock.current = false;
      const table = document.querySelector('#current-stock table')?.parentElement;
      if (table) table.scrollTop = stockBack.tableScroll || 0;
      window.scrollTo({ top: stockBack.scroll || 0, behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [dashboardReady, loading, activeTableView, stockBack]);
  // ＋ on a row: a new estimate with that product on its first line; Back returns here.
  const quoteItem = useMemo(() => (canSell(accessUser) ? (item) => {
    saveList(inventoryKey, {
      insightsOpen: document.querySelector('#stock-insights')?.open,
      emptyOnly, search: stockSearch, location: stockLocation, page: stockPage, sort: stockSort,
      tableScroll: document.querySelector('#current-stock table')?.parentElement?.scrollTop || 0,
    });
    // Like markReturn, plus the Stock tab, whatever this role opens on.
    window.history.replaceState(null, '', '/stock?view=items&back=1');
    router.push(`/stock/invoices?new=estimate&item=${item.id}`);
  } : null), [accessUser, inventoryKey, emptyOnly, stockSearch, stockLocation, stockPage, stockSort, router]);

  const stockPagination = useMemo(() => paginateRows(stockRows, stockPage, pageSize), [stockRows, stockPage, pageSize]);
  const arrivalPagination = useMemo(() => {
    const pageCount = Math.max(1, Math.ceil(arrivalTotal / pageSize));
    return {
      page: arrivalPage,
      pageCount,
      rows: arrivals,
      allRows: arrivals,
      total: arrivalTotal,
      startIndex: (arrivalPage - 1) * pageSize,
      endIndex: Math.min(arrivalPage * pageSize, arrivalTotal),
    };
  }, [arrivals, arrivalTotal, arrivalPage, pageSize]);
  const dispatchPagination = useMemo(() => {
    const pageCount = Math.max(1, Math.ceil(dispatchTotal / pageSize));
    return {
      page: dispatchPage,
      pageCount,
      rows: dispatches,
      allRows: dispatches,
      total: dispatchTotal,
      startIndex: (dispatchPage - 1) * pageSize,
      endIndex: Math.min(dispatchPage * pageSize, dispatchTotal),
    };
  }, [dispatches, dispatchTotal, dispatchPage, pageSize]);
  const previewItemPagination = useMemo(() => paginateRows(previewState.items || [], previewItemsPage, pageSize), [previewState.items, previewItemsPage, pageSize]);

  // The loading screen and a stale cached dashboard must not clamp a restored page.
  useEffect(() => {
    if (dashboardReady) setStockPage((p) => Math.min(p, stockPagination.pageCount));
  }, [dashboardReady, stockPagination.pageCount]);
  useEffect(() => { setArrivalPage((p) => Math.min(p, arrivalPagination.pageCount)); }, [arrivalPagination.pageCount]);
  useEffect(() => { setDispatchPage((p) => Math.min(p, dispatchPagination.pageCount)); }, [dispatchPagination.pageCount]);
  useEffect(() => { setPreviewItemsPage((p) => Math.min(p, previewItemPagination.pageCount)); }, [previewItemPagination.pageCount]);


  useEffect(() => {
    const view = searchParams.get('view');
    if (TABLE_VIEWS[view]) setActiveTableView(TABLE_VIEWS[view]);
    if (!data) return;
    const entityType = searchParams.get('entityType');
    const entityIdRaw = searchParams.get('entityId');
    const entityId = Number(entityIdRaw);

    // ?view=items&mode=sheets (links from the Tally page): open Count sheets, once.
    if (view === 'items' && searchParams.get('mode') === 'sheets' && processedDeepLink !== 'mode:sheets') {
      setStockMode('sheets');
      setProcessedDeepLink('mode:sheets');
    }

    if (!entityType || !entityId || Number.isNaN(entityId)) return;

    const deepLinkKey = `${entityType}:${entityId}`;
    if (processedDeepLink === deepLinkKey) return;

    if (entityType === 'stock_item') {
      if (!dashboardReady) return;
      const item = data.activeItems?.find((row) => Number(row.id) === entityId);
      if (item) openStockItemPreview(item);
      else setToast({ type: 'warning', message: t('stockUnavailable') });
      setProcessedDeepLink(deepLinkKey);
      return;
    }

    if (entityType === 'inbound_shipment') {
      const target = arrivals.find((item) => Number(item.id) === entityId);
      setActiveTableView('purchases');
      setHighlightedShipmentKey(`arrival-${entityId}`);
      openShipmentPreview('arrival', target || { id: entityId, shipment_number: `INB-${entityId}` });
      setProcessedDeepLink(deepLinkKey);
      return;
    }

    if (entityType === 'outbound_shipment') {
      const target = dispatches.find((item) => Number(item.id) === entityId);
      setActiveTableView('dispatches');
      setHighlightedShipmentKey(`dispatch-${entityId}`);
      openShipmentPreview('dispatch', target || { id: entityId, shipment_number: `OUT-${entityId}` });
      setProcessedDeepLink(deepLinkKey);
    }
  }, [data, dashboardReady, processedDeepLink, searchParams, openStockItemPreview, t]);

  useEffect(() => {
    // ?order=new, from "Reorder now" in Analytics.
    const order = searchParams.get('order');
    if (order) {
      setActiveTableView('purchases');
      setOrdersOpen(order === 'new' ? 'new' : 'list');
      router.replace('/stock?view=purchases');
      return;
    }
    // ?view=purchases&edit=12, from an approval in Admin Hub.
    const editId = Number(searchParams.get('edit'));
    if (editId) {
      const view = searchParams.get('view') === 'purchases' ? 'purchases' : 'dispatches';
      setActiveTableView(view);
      (view === 'purchases' ? handleEditArrival : handleEditDispatch)({ id: editId });
      router.replace(`/stock?view=${view}`);
      return;
    }
    const requestedNewForm = searchParams.get('new');
    if (!requestedNewForm) return;

    if (requestedNewForm === 'purchase') {
      setActiveTableView('purchases');
      setDispatchSheetOpen(false);
      handleNewArrival(); // blank, never the last one edited
    } else if (requestedNewForm === 'dispatch') {
      setActiveTableView('dispatches');
      setArrivalSheetOpen(false);
      // With ?invoice= the effect below fills the form itself.
      if (searchParams.get('invoice')) setDispatchSheetOpen(true);
      else handleNewDispatch();
    } else if (requestedNewForm === 'load') {
      // From the morning alert: To load, even before its list has come in.
      setActiveTableView('dispatches');
      setArrivalSheetOpen(false);
      handleNewDispatch();
      setDispatchTab('toLoad');
    }

    const params = new URLSearchParams(searchParams.toString());
    params.delete('new');
    const nextQuery = params.toString();
    router.replace(nextQuery ? `/stock?${nextQuery}` : '/stock');
  }, [router, searchParams]);

  // Prefill the dispatch form with what was billed, from a scanned QR or the
  // form's own invoice picker. The truck and driver are left for the person loading it.
  async function fillDispatchFromInvoice(invoiceId) {
    if (getRoleFlags(accessRole).isReadOnly) {
      setDispatchSheetOpen(false);
      setToast({ type: 'error', message: ti('cannotDispatch') });
      return;
    }

    setActiveTableView('dispatches');
    setLoadState(null);
    setEditingDispatchId(null);
    setSalesInvoiceId(null);
    setFromInvoice(true);
    setDispatchTab('manual');
    dispatchForm.reset(createInitialDispatchDraft());
    setDispatchNotice({ type: 'loading', message: t('loadingDispatchDetails') });
    setDispatchSheetOpen(true);
    prefillRef.current = invoiceId;

    try {
      const response = await fetch(`/api/stock/sales-invoices/${invoiceId}`, { cache: 'no-store' });
      const json = await response.json();
      if (prefillRef.current !== invoiceId) return;
      if (!response.ok) throw new Error(json.error || 'Failed to load invoice');
      const invoice = json.invoice;

      if (invoice.fully_sent) {
        setDispatchSheetOpen(false);
        setDispatchNotice(null);
        setToast({ type: 'success', message: ti('alreadyDispatched', { number: invoice.invoice_number, dispatch: invoice.dispatch_number || '—' }) });
        if (invoice.dispatch_id) openShipmentPreview('dispatch', { id: invoice.dispatch_id, shipment_number: invoice.dispatch_number });
        return;
      }
      if (invoice.status !== 'approved') {
        throw new Error(ti('notDispatchable', { number: invoice.invoice_number || `#${invoice.id}`, status: invoice.status }));
      }
      if (invoice.einvoice_status === 'pending') {
        throw new Error(ti('needsIrnFirst', { number: invoice.invoice_number }));
      }

      // Invoice number and date stay blank: both come from the Tally bill.
      dispatchForm.reset({
        ...createInitialDispatchDraft(),
        customerName: invoice.bill_to_name,
        customerPhoneNumber: invoice.bill_to_phone || '',
        salespersonName: invoice.salesperson_name || '',
        salespersonUserId: invoice.salesperson_user_id != null ? String(invoice.salesperson_user_id) : '',
        notes: invoice.notes || '',
        // Invoice lines are stored in the dispatch row shape; only the
        // quantity field that matches the category is filled, with what earlier
        // trucks have not taken.
        items: leftToSend(invoice.items, invoice.sent).map((item) => ({
          ...createDispatchItemRow(),
          itemId: String(item.itemId),
          itemLabel: item.itemLabel,
          itemCategory: item.itemCategory,
          sellUnit: item.sellUnit,
          loadedWholeQty: item.itemCategory === 'tile' ? String(item.loadedWholeQty) : '',
          qtyBags: item.itemCategory === 'bag' ? String(item.qtyBags) : '',
          qtySqft: item.itemCategory === 'stone' ? String(item.qtySqft) : '',
          // To the paisa: the box refuses the invoice's four decimals, and dispatches store two.
          ratePerUnit: String(Math.round(item.ratePerUnit * 100) / 100),
        })),
      });
      setSalesInvoiceId(invoice.id);
      setDispatchNotice({ type: 'info', message: ti('prefilledFrom', { number: invoice.invoice_number }) });
    } catch (err) {
      if (prefillRef.current === invoiceId) setDispatchNotice({ type: 'error', message: err.message });
    }
  }

  // ?invoice=<id>, from scanning the QR on a printed tax invoice. Waits for the
  // dashboard so the viewer's role is known.
  useEffect(() => {
    const invoiceId = searchParams.get('invoice');
    if (!data || !invoiceId || processedInvoiceRef.current === invoiceId) return;
    processedInvoiceRef.current = invoiceId;

    const params = new URLSearchParams(searchParams.toString());
    params.delete('invoice');
    const nextQuery = params.toString();
    router.replace(nextQuery ? `/stock?${nextQuery}` : '/stock');

    fillDispatchFromInvoice(invoiceId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per scanned invoice id
  }, [data, searchParams]);

  useEffect(() => {
    if (!highlightedShipmentKey) return;
    const timeoutId = setTimeout(() => setHighlightedShipmentKey(null), 4000);
    return () => clearTimeout(timeoutId);
  }, [highlightedShipmentKey]);

  const { outOfStock, pendingArrivals, pendingDispatches, divisionBreakdown } = useMemo(() => {
    const items = data?.activeItems || [];
    const pending = data?.pendingArrivalCount ?? 0;
    const dispatchPending = data?.pendingDispatchCount ?? 0;
    // Stone is stocked in sqft, so its on-hand level is current_sqft — using the
    // box columns would report every stone item as 0 and never flag a reorder.
    // Per-division on-hand split, one entry per division and unit. Tiles are
    // shown in sqft, since a box holds a different area in every size; a tile
    // with no size or pieces a box stays in boxes.
    const byDivision = new Map();
    const unitsPerDivision = new Map();
    for (const item of items) {
      const division = item.division_name || '—';
      const perBox = item.unit_of_measure === 'box' ? sqftPerBox(item) : null;
      const unit = item.unit_of_measure === 'bag' ? countedUnit(item) : perBox || item.unit_of_measure === 'sqft' ? 'sqft' : 'boxes';
      const key = `${division}|${unit}`;
      const entry = byDivision.get(key) || { division, unit, value: 0 };
      entry.value += onHand(item) * (perBox || 1);
      byDivision.set(key, entry);
      unitsPerDivision.set(division, (unitsPerDivision.get(division) || new Set()).add(unit));
    }
    const breakdown = Array.from(byDivision.values())
      .filter((e) => e.value > 0)
      .map((e) => ({ ...e, label: unitsPerDivision.get(e.division).size > 1 ? `${e.division} (${tr(e.unit)})` : e.division }))
      .sort((a, b) => b.value - a.value);
    return { outOfStock: items.filter(outOfStockItem).length, pendingArrivals: pending, pendingDispatches: dispatchPending, divisionBreakdown: breakdown };
  }, [data?.activeItems, data?.pendingArrivalCount, data?.pendingDispatchCount]);

  const stockStats = useMemo(() => ({
    divisions: divisionBreakdown,
    // Approvers have these in the line above, where a press opens them.
    pending: waiting ? [] : [
      { label: t('pendingPurchases'), value: pendingArrivals, icon: PackageCheck },
      { label: t('pendingDispatches'), value: pendingDispatches, icon: Send },
    ],
  }), [waiting, pendingArrivals, pendingDispatches, divisionBreakdown, t]);

  // From an item's panel: the same list, narrowed to that item.
  const editItemInList = useCallback((mode, item) => {
    closePreview();
    setActiveTableView('items');
    setEmptyOnly(false);
    setStockSearch(item.sku);
    setStockMode(mode);
  }, [closePreview, setStockMode]);

  const stockPaginationWithPage = useMemo(() => ({ ...stockPagination, setPage: setStockPage }), [stockPagination]);

  // Dispatches, purchases and the showroom fetch their own rows: only the product
  // list and the forms wait for the big answer below (data).
  if (!accessRole && !error) return <PageLoading />;
  if (error && !data) return <div className={CLASSES.contentWrap}><ErrorBox error={error} /></div>;

  const goal = data && canSell(accessUser) ? Number(accessUser?.monthly_sales_goal) : 0;
  const value = Number(data?.currentMonthDispatchValue ?? 0);
  const pct = goalPercent(value, goal);
  const monthlyGoal = getTranslation('stock.analytics.me.monthlyGoal', language);
  const fmt = (v) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  const step = nextGoalStep(value, goal);
  const goalCard = goal > 0 ? (() => {
    const [year, month, day] = istToday().split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const standing = goalTier((value / goal) * 100, (day / daysInMonth) * 100);
    const fill = Math.max(0, Math.min(value / goal, 1));
    return (
      <Link
        href="/stock/analytics"
        className="glass-panel flex items-center gap-2 rounded-lg px-3 py-2 transition-shadow hover:shadow-card-hover focus-ring"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
            <span className="font-medium text-muted-foreground">{monthlyGoal} · {pct}%</span>
            <span className="font-semibold tabular-nums"><Odometer value={value} format={fmt} /> / {fmt(goal)}</span>
          </div>
          <div aria-hidden="true" className="my-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
            <div className={`h-full origin-left transition-transform duration-200 ease-out motion-reduce:transition-none ${standing.bar}`} style={{ transform: `scaleX(${fill})` }} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs font-medium">
            <span className={standing.color}>{value >= goal
              ? getTranslation('stock.analytics.me.goal_smashed', language)
              : t('goalGap').replace('{amount}', fmt(goal - value))}</span>
            <span className="text-brand-primary">{t('performanceLink')}</span>
          </div>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    );
  })() : null;

  // Salespeople only: the five dead items in their divisions most worth a
  // sales call, biggest money first. The API never sends cost, so this
  // can't leak purchase prices. One row at every width; on a phone the
  // row scrolls sideways instead of stacking.
  const sellFirstCard = accessRole === 'salesperson' && (data?.sellFirst?.items?.length ?? 0) > 0 ? (
    <section aria-label={t('sellFirstTitle')} className="glass-panel rounded-lg p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm font-semibold text-foreground">
          {t('sellFirstTitle')}
          <span className="ml-2 text-xs font-medium text-amber-700 dark:text-amber-400">{t('sellFirstEyebrow')}</span>
        </h2>
        <p className="text-xs text-muted-foreground">{t('sellFirstSubtitle')}</p>
      </div>
      <ul className="mt-3 flex gap-2 overflow-x-auto scrollbar-none snap-x">
        {data.sellFirst.items.map((item) => {
          const stock = data.activeItems?.find((row) => Number(row.id) === Number(item.id));
          if (!stock) return null;
          const details = [item.brandName, item.sizeLabel, item.divisionName].filter(Boolean).join(' · ');
          const soldLine = item.lastSoldOn
            ? `${t('lastSoldOn')} ${formatDay(item.lastSoldOn)}`
            : t('neverSold');
          return (
            <li key={item.id} className="min-w-[11rem] flex-1 snap-start">
              <button
                type="button"
                title={[item.name, details, soldLine].filter(Boolean).join(' · ')}
                onClick={() => openStockItemPreview(stock)}
                className="group w-full rounded-lg border border-border px-3 py-2 text-left transition-colors hover:bg-muted active:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="block truncate text-sm font-medium">{item.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{item.sizeLabel || item.brandName || stock.sku}</span>
                <span className="mt-1 flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">{item.daysIdle} {t('daysIdle')}</span>
                  <span className="inline-flex items-center font-medium text-brand-primary">{t('checkStock')}<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" /></span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  ) : null;

  return (
    <div className={`${CLASSES.contentWrap} stock-workspace overflow-x-clip`}>
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <h1 className="hidden text-[28px] font-semibold leading-tight tracking-tight md:block">{t('stockControl')}</h1>
        {tabsBar}
      </header>

      <NeedsYou
        expected={['admin', 'manager'].includes(accessRole)}
        hi={language === 'hi'}
        filtered={activeTableView === 'items' && emptyOnly && !stockMode}
        waiting={waiting}
        outOfStock={activeTableView === 'items' && stockLocation && !stockMode
          ? inventoryAt(data?.activeItems || [], stockLocation, stockMode).filter(outOfStockItem).length : outOfStock}
        onOutOfStock={stockMode ? null : () => {
          setEmptyOnly(activeTableView !== 'items' || !emptyOnly);
          setActiveTableView('items');
          window.history.replaceState(null, '', '/stock?view=items');
        }}
        toLoad={toLoad}
        onToLoad={['admin', 'manager', 'stock_maintainer'].includes(accessRole) ? () => { setActiveTableView('dispatches'); handleNewDispatch(); } : null}
        t={t}
      />

      {activeTableView === 'items' && !data ? <><div className="flex justify-end lg:hidden"><PhoneNew /></div><div className="glass-panel rounded-lg p-4"><Loading rows={8} /></div></> : null}
      {activeTableView === 'items' && data ? (
        <div className="space-y-6">
          <StockItemsTable
            resetEmpty={() => setEmptyOnly(false)}
            allItems={data?.activeItems || []}
            kpis={<StockStatsGrid {...stockStats} scoped={Boolean(stockLocation)} allLabel={t('allLocations')} />}
            insightsLabel={goalCard ? (
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-foreground">{monthlyGoal} · {pct}%</span>
                <span className="text-xs font-medium text-brand-primary">
                  {step ? t('goalStep').replace('{amount}', fmt(step.amount)).replace('{pct}', step.percent) : getTranslation('stock.analytics.me.goal_smashed', language)}
                </span>
              </span>
            ) : sellFirstCard ? t('sellFirstTitle') : null}
            restoreInsights={stockBack.insightsOpen}
            insights={goalCard || sellFirstCard ? <>{goalCard}{sellFirstCard}</> : null}
            location={stockLocation}
            setLocation={setStockLocation}
            onQuote={quoteItem}
            onEditItem={editItemInList}
            pagination={stockPaginationWithPage}
            sort={stockSort}
            setSort={setStockSort}
            search={stockSearch}
            setSearch={setStockSearch}
            openPreview={(item) => openStockItemPreview(item, suggestions.godowns?.find((g) => String(g.id) === stockLocation)?.name)}
            t={t}
            tc={tc}
            pageSize={pageSize}
            setPageSize={setPageSize}
            userRole={accessRole}
            mode={stockMode}
            setMode={setStockMode}
            edits={stockEdits}
            setEdits={setStockEdits}
            entry={stockEntry}
            setEntry={setStockEntry}
            onSaved={refreshDashboard}
            onToast={setToast}
            godowns={suggestions.godowns}
            myGodownId={suggestions.myGodownId}
          />
        </div>
      ) : null}

      {activeTableView === 'showroom' && (
        <ShowroomPanel
          onMove={WRITE_ROLES.includes(accessRole) ? () => { setActiveTableView('items'); setToast({ type: 'success', message: t('pickToMove') }); } : null}
          tc={tc}
          pageSize={pageSize}
          setPageSize={setPageSize}
          refreshKey={showroomRefreshKey}
        />
      )}

      {activeTableView === 'purchases' && (
        <PurchasesPanel
          arrivalForm={arrivalForm}
          arrivalItemsFieldArray={arrivalItemsFieldArray}
          arrivalSheetOpen={arrivalSheetOpen}
          setArrivalSheetOpen={setArrivalSheetOpen}
          arrivalAttachments={arrivalAttachments}
          setArrivalAttachment={setArrivalAttachment}
          arrivalNotice={arrivalNotice}
          arrivalSubmitting={arrivalSubmitting}
          arrivalSearch={arrivalSearch}
          setArrivalSearch={setArrivalSearch}
          arrivalSort={arrivalSort}
          setArrivalSort={setArrivalSort}
          arrivalPagination={arrivalPagination}
          setArrivalPage={setArrivalPage}
          arrivalExpandedId={arrivalExpandedId}
          setArrivalExpandedId={setArrivalExpandedId}
          highlightedShipmentKey={highlightedShipmentKey}
          canCreateArrival={canCreateArrival}
          handleArrivalSubmit={handleArrivalSubmit}
          handleArrivalInvalid={handleArrivalInvalid}
          openShipmentPreview={openShipmentPreview}
          onAddArrivalItem={addArrivalItemRow}
          onArrivalItemNameChange={handleArrivalItemNameChange}
          onArrivalItemGradeChange={handleArrivalItemGradeChange}
          suggestions={suggestions}
          activeItems={data?.activeItems}
          t={t}
          tc={tc}
          language={language}
          userRole={accessRole}
          arrivalDraft={arrivalDraft}
          ordersOpen={ordersOpen}
          setOrdersOpen={setOrdersOpen}
          receivingOrder={receivingOrder}
          onReceiveOrder={handleReceiveOrder}
          companyName={accessTenant?.name}
          userId={accessUser?.id}
          onEdit={handleEditArrival}
          editingBagArrivalId={editingBagArrivalId}
          setEditingBagArrivalId={setEditingBagArrivalId}
          pageSize={pageSize}
          setPageSize={setPageSize}
          onRefreshData={refreshDashboard}
          onToast={setToast}
          arrivalFetching={arrivalFetching}
          arrivalError={arrivalError}
          arrivalDays={arrivalDays}
          setArrivalDays={setArrivalDays}
          editingLabel={editingArrivalId || editingBagArrivalId ? entryLabel(arrivals, editingArrivalId || editingBagArrivalId) : null}
        />
      )}

      {activeTableView === 'dispatches' && (
        <DispatchesPanel
          dispatchForm={dispatchForm}
          dispatchItemsFieldArray={dispatchItemsFieldArray}
          dispatchSheetOpen={dispatchSheetOpen}
          setDispatchSheetOpen={setDispatchSheetOpen}
          dispatchAttachments={dispatchAttachments}
          setDispatchAttachment={setDispatchAttachment}
          dispatchNotice={dispatchNotice}
          dispatchSubmitting={dispatchSubmitting}
          dispatchSearch={dispatchSearch}
          setDispatchSearch={setDispatchSearch}
          dispatchSort={dispatchSort}
          setDispatchSort={setDispatchSort}
          dispatchPagination={dispatchPagination}
          setDispatchPage={setDispatchPage}
          dispatchFetching={dispatchFetching}
          dispatchError={dispatchError}
          dispatchDays={dispatchDays}
          setDispatchDays={setDispatchDays}
          editingId={editingDispatchId}
          editingLabel={editingDispatchId ? entryLabel(dispatches, editingDispatchId) : null}
          onToast={setToast}
          highlightedShipmentKey={highlightedShipmentKey}
          handleDispatchSubmit={handleDispatchSubmit}
          handleDispatchInvalid={handleDispatchInvalid}
          openShipmentPreview={openShipmentPreview}
          onAddDispatchItem={addDispatchItemRow}
          activeItems={data?.activeItems}
          suggestions={suggestions}
          t={t}
          tc={tc}
          language={language}
          userRole={accessRole}
          onNewDispatch={handleNewDispatch}
          dispatchDraft={dispatchDraft}
          salesInvoiceId={salesInvoiceId}
          toDispatch={appToDispatch}
          onPickInvoice={editingDispatchId ? null : fillDispatchFromInvoice}
          toLoad={toLoad}
          onRetryToLoad={() => setToLoadRetry((n) => n + 1)}
          dispatchTab={dispatchTab}
          setDispatchTab={setDispatchTab}
          onLoad={handleLoadDraft}
          load={loadState}
          onEdit={handleEditDispatch}
          pageSize={pageSize}
          setPageSize={setPageSize}
          onRefreshData={refreshDashboard}
        />
      )}

      <ShipmentPreviewSheet
        previewState={previewState}
        closePreview={closePreview}
        previewItemPagination={previewItemPagination}
        setPreviewItemsPage={setPreviewItemsPage}
        t={t}
        tc={tc}
        userRole={accessRole}
        pageSize={pageSize}
        setPageSize={setPageSize}
        actionLoading={shipmentActionLoading}
        onApprove={onApproveShipment}
        onReject={onRejectShipment}
        onRequestChanges={onRequestShipmentChanges}
        onLoad={(rec) => handleLoadDraft(toLoad.items.find((x) => x.id === Number(rec.id)) || rec)}
        onCloseDraft={onCloseDraft}
        onShowroomChanged={handleShowroomChanged}
        onQuote={quoteItem}
        onEditItem={editItemInList}
        onAddPhoto={addPhoto}
        onEdit={(kind, record) => { closePreview(); (kind === 'arrival' ? handleEditArrival : handleEditDispatch)(record); }}
      />

      <ReasonDialog request={reasonDialog} onClose={() => setReasonDialog(null)} />
      <StockToast toast={toast} />
    </div>
  );
}
