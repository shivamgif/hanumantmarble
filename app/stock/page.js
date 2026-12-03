'use client';

import { TabTrack } from './components/tab-track';
import Link from 'next/link';
import { PageSkeleton } from '@/components/ui/skeleton';
import { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { lazyZodResolver } from '@/lib/forms/lazy-zod-resolver';
import { useAuthUser } from '@/lib/auth-client';
import { useRouter, useSearchParams } from 'next/navigation';
import { BarChart3, Boxes, PackageCheck, ChevronRight, Send, Store } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation } from '@/lib/translations';
import { DEFAULT_PAGE_SIZE, paginateRows } from '@/lib/pagination';
import { usePageSize } from '@/hooks/usePageSize';
import { useFormDraft } from '@/hooks/useFormDraft';
import { useStockAccess } from '@/hooks/useStockAccess';
import { canSell, getRoleFlags } from '@/lib/stock-roles.mjs';
import { goalTier } from './analytics/lib/streak.mjs';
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
  tabButtonClass, ERROR_BOX_CLASS,
} from './lib/stock-utils';
import { PageHeader } from './components/page-header';
import { StockStatsGrid } from './components/stock-stats-grid';
import { StockItemsTable } from './components/stock-items-table';
import { PurchasesPanel } from './components/purchases-panel';
import { DispatchesPanel } from './components/dispatches-panel';
import { ShipmentPreviewSheet } from './components/shipment-preview-sheet';
import { ShowroomPanel } from './components/showroom-panel';
import { showroomSplit } from '@/lib/stock-showroom';
import { StockToast } from './components/stock-toast';
import { useInvoiceText } from './components/invoice-form';
import { ReasonDialog } from '@/components/ui/reason-dialog';

export default function StockDashboard() {
  const { language } = useLanguage();
  const t = useCallback(
    (key) => getTranslation(`stock.dashboard.${key}`, language),
    [language]
  );
  
  const tc = useMemo(() => ({
    inventoryHub: t('inventoryHub'),
    stockLedger: t('stockLedger'),
    dispatches: t('dispatches'),
    purchases: t('purchases'),
    filter: t('filter'),
    sort: t('sort'),
    search: t('search'),
    submitting: t('submitting'),
    date: t('date'),
    invoiceDate: t('invoiceDate'),
    transporter: t('transporter'),
    amountInInr: t('amountInInr'),
    invoicePhoto: t('invoicePhoto'),
    invoicePhotoHint: t('invoicePhotoHint'),
    transporterBillPhoto: t('transporterBillPhoto'),
    transporterBillHint: t('transporterBillHint'),
    originCity: t('originCity'),
    destinationWarehouse: t('destinationWarehouse'),
    purchaseBasics: t('purchaseBasics'),
    purchaseBasicsDesc: t('purchaseBasicsDesc'),
    transportInvoice: t('transportInvoice'),
    itemLabel: t('itemLabel'),
    autofilledCatalog: t('autofilledCatalog'),
    newTileEntry: t('newTileEntry'),
    typeTileName: t('typeTileName'),
    wholeBox: t('wholeBox'),
    brokenTiles: t('brokenTiles'),
    orderedSqm: t('orderedSqm'),
    wholeSqm: t('wholeSqm'),
    brokenSqm: t('brokenSqm'),
    catalogIntelligence: t('catalogIntelligence'),
    technicalEntry: t('technicalEntry'),
    brand: t('brand'),
    division: t('division'),
    finish: t('finish'),
    quality: t('quality'),
    width: t('width'),
    length: t('length'),
    mm: t('mm'),
    thickness: t('thickness'),
    description: t('description'),
    ordered: t('ordered'),
    piecesPerBox: t('piecesPerBox'),
    hsn: t('hsn'),
    handlingCost: t('handlingCost'),
    fuelCost: t('fuelCost'),
    gst: t('gst'),
    weightKg: t('weightKg'),
    inventoryHub: t('inventoryHub'),
    assets: t('assets'),
    submitPurchase: t('submitPurchase'),
    submitDispatch: t('submitDispatch'),
    replaceFile: t('replaceFile'),
    chooseFile: t('chooseFile'),
    attachHint: t('attachHint'),
    formSection: t('formSection'),
    controlLabel: t('controlLabel'),
    costsAndFreight: t('costsAndFreight'),
    dispatchBasics: t('dispatchBasics'),
    dispatchBasicsDesc: t('dispatchBasicsDesc'),
    transportAndVehicle: t('transportAndVehicle'),
    shipments: t('shipments'),
    retWhole: t('retWhole'),
    retBrok: t('retBrok'),
    customerPhone: t('customerPhone'),
    salesInvoicePhoto: t('salesInvoicePhoto'),
    salesInvoiceHint: t('salesInvoiceHint'),
    gatepassPhoto: t('gatepassPhoto'),
    gatepassHint: t('gatepassHint'),
    status: t('status'),
    approval: t('approval'),
    driver: t('driver'),
    paymentStatus: t('paymentStatus'),
    totalWhole: t('totalWhole'),
    totalBroken: t('totalBroken'),
    noPreview: t('noPreview'),
    visualVerificationHub: t('visualVerificationHub'),
    intelligenceCase: t('intelligenceCase'),
    linkedDocuments: t('linkedDocuments'),
    itemDetails: t('itemDetails'),
    sku: t('sku'),
    logNewPurchase: t('logNewPurchase'),
    logNewDispatch: t('logNewDispatch'),
    purchaseSheetDesc: t('purchaseSheetDesc'),
    insufficientNewPurchase: t('insufficientNewPurchase'),
    datetime: t('datetime'),
    today: t('today'),
    yesterday: t('yesterday'),
    newestFirst: t('newestFirst'),
    oldestFirst: t('oldestFirst'),
    dateLocale: language === 'hi' ? 'hi-IN' : 'en-IN',
    invoice: t('invoice'),
    route: t('route'),
    payment: t('payment'),
    products: t('products'),
    quantities: t('quantities'),
    grandTotal: t('grandTotal'),
    freight: t('freight'),
    edit: t('edit'),
    generatedBy: t('generatedBy'),
    approvedBy: t('approvedBy'),
    expand: t('expand'),
    collapse: t('collapse'),
    noPurchases: t('noPurchases'),
    noDispatches: t('noDispatches'),
    clearFilters: t('clearFilters'),
    searchPurchases: t('searchPurchases'),
    searchDispatches: t('searchDispatches'),
    customer: t('customer'),
    supplier: t('supplier'),
    return: t('return'),
    by: t('by'),
    paginationShowing: t('paginationShowing'),
    paginationOf: t('paginationOf'),
    paginationPrevious: t('paginationPrevious'),
    paginationNext: t('paginationNext'),
    paginationPage: t('paginationPage'),
    showroom: t('showroom'),
    atShowroom: t('atShowroom'),
    showroomMovements: t('showroomMovements'),
    noTransporterDetails: t('noTransporterDetails'),
    size: t('size'),
    name: t('name'),
    salesperson: t('salesperson'),
    notes: t('notes'),
    details: t('details'),
    itemsTitle: t('itemsTitle'),
    line: t('line'),
    loadedWhole: t('loadedWhole'),
    loadedBroken: t('loadedBroken'),
    returnWhole: t('returnWhole'),
    raiseCreditNote: t('raiseCreditNote'),
    raiseDebitNote: t('raiseDebitNote'),
    returnBroken: t('returnBroken'),
    totalSqmQty: t('totalSqmQty'),
    logisticsOrigin: t('logisticsOrigin'),
    node: t('node'),
    targetEntity: t('targetEntity'),
    terminal: t('terminal'),
    invoiceNoLabel: t('invoiceNoLabel'),
    vehicleNo: t('vehicleNo'),
    wholeQty: t('wholeQty'),
    brokenQty: t('brokenQty'),
    reorderLevel: t('reorderLevel'),
    loadingPreview: t('loadingPreview'),
    qtyBags: t('qtyBags'),
    returnQtyBags: t('returnQtyBags'),
    weightPerBag: t('weightPerBag'),
    editRates: t('editRates'),
    countStock: t('countStock'),
    challan: t('challan'),
  }), [t, language]);

  const { user, isLoading: userLoading } = useAuthUser();
  const { accessUser, accessTenant } = useStockAccess(user);
  const router = useRouter();
  const searchParams = useSearchParams();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [accessRole, setAccessRole] = useState('stock_maintainer');
  const [suggestions, setSuggestions] = useState({});
  const [arrivalSubmitting, setArrivalSubmitting] = useState(false);
  const [dispatchSubmitting, setDispatchSubmitting] = useState(false);
  const [arrivalNotice, setArrivalNotice] = useState(null);
  const [dispatchNotice, setDispatchNotice] = useState(null);
  const [arrivalSearch, setArrivalSearch] = useState('');
  const [dispatchSearch, setDispatchSearch] = useState('');
  const [stockSearch, setStockSearch] = useState('');
  // Typing into the inventory list: 'rates' or 'count', and what was typed so far.
  const [stockMode, setStockModeState] = useState(null);
  const [stockEdits, setStockEdits] = useState({});
  const setStockMode = useCallback((mode) => { setStockEdits({}); setStockModeState(mode); }, []);
  const [ordersOpen, setOrdersOpen] = useState(null); // 'list' | 'new'
  const [receivingOrder, setReceivingOrder] = useState(null); // the purchase form is for this order
  const [arrivalSort, setArrivalSort] = useState({ key: 'datetime', direction: 'desc' });
  const [dispatchSort, setDispatchSort] = useState({ key: 'datetime', direction: 'desc' });
  const [stockSort, setStockSort] = useState({ key: 'sku', direction: 'asc' });
  // Null until the user picks a tab, so the role-based default can win once the
  // dashboard tells us who is looking.
  const [pickedTableView, setActiveTableView] = useState(null);
  const [processedDeepLink, setProcessedDeepLink] = useState('');
  const [highlightedShipmentKey, setHighlightedShipmentKey] = useState(null);
  const [arrivalExpandedId, setArrivalExpandedId] = useState(null);
  const [dispatchExpandedId, setDispatchExpandedId] = useState(null);
  const [stockPage, setStockPage] = useState(1);
  const [arrivalPage, setArrivalPage] = useState(1);
  const [dispatchPage, setDispatchPage] = useState(1);
  const [arrivals, setArrivals] = useState([]);
  const [arrivalTotal, setArrivalTotal] = useState(0);
  const [arrivalFetching, setArrivalFetching] = useState(false);
  const [debouncedArrivalSearch, setDebouncedArrivalSearch] = useState('');
  const [arrivalRefreshKey, setArrivalRefreshKey] = useState(0);
  const [showroomRefreshKey, setShowroomRefreshKey] = useState(0);
  const [dispatches, setDispatches] = useState([]);
  const [dispatchTotal, setDispatchTotal] = useState(0);
  const [dispatchFetching, setDispatchFetching] = useState(false);
  const [debouncedDispatchSearch, setDebouncedDispatchSearch] = useState('');
  const [dispatchRefreshKey, setDispatchRefreshKey] = useState(0);
  const [editingArrivalId, setEditingArrivalId] = useState(null);
  const [editingBagArrivalId, setEditingBagArrivalId] = useState(null);
  const [editingDispatchId, setEditingDispatchId] = useState(null);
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
  const arrivalItems = useWatch({ control: arrivalForm.control, name: 'items' }) || [];
  const arrivalDraft = useFormDraft(arrivalForm, 'purchase-tile', {
    userId: accessUser?.id, active: arrivalSheetOpen && !editingArrivalId && !editingBagArrivalId && !receivingOrder,
  });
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
          setLoading(false);
        });
        if (mounted) {
          setData(json);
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

  // Reset arrival page when sort changes
  useEffect(() => {
    setArrivalPage(1);
  }, [arrivalSort.key, arrivalSort.direction]);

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
      })
      .catch((err) => {
        console.error('Failed to fetch arrivals:', err);
      })
      .finally(() => {
        if (mounted) setArrivalFetching(false);
      });
    return () => { mounted = false; };
  }, [user?.id, arrivalPage, pageSize, debouncedArrivalSearch, arrivalSort.key, arrivalSort.direction, arrivalRefreshKey]);

  // Debounce dispatch search — reset to page 1 when search text changes
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedDispatchSearch(dispatchSearch);
      setDispatchPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [dispatchSearch]);

  // Reset dispatch page when sort changes
  useEffect(() => {
    setDispatchPage(1);
  }, [dispatchSort.key, dispatchSort.direction]);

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
    }, dispatchRefreshKey ? undefined : (cached) => {
      if (!mounted) return;
      setDispatches(cached.dispatches || []);
      setDispatchTotal(cached.total || 0);
    })
      .then((result) => {
        if (!mounted) return;
        setDispatches(result.dispatches || []);
        setDispatchTotal(result.total || 0);
      })
      .catch((err) => {
        console.error('Failed to fetch dispatches:', err);
      })
      .finally(() => {
        if (mounted) setDispatchFetching(false);
      });
    return () => { mounted = false; };
  }, [user?.id, dispatchPage, pageSize, debouncedDispatchSearch, dispatchSort.key, dispatchSort.direction, dispatchRefreshKey]);

  async function uploadShipmentDocument({ entityType, entityId, documentType, file, documentNumber, notes }) {
    if (!file) return null;

    const formData = new FormData();
    formData.append('file', file);
    formData.append('entityType', entityType);
    formData.append('entityId', String(entityId));
    formData.append('documentType', documentType);
    if (documentNumber) formData.append('documentNumber', documentNumber);
    if (notes) formData.append('notes', notes);

    const response = await fetch('/api/stock/documents', { method: 'POST', body: formData });
    const json = await response.json();
    if (!response.ok) throw new Error(json.error || json.detail || `Failed to upload ${documentType}`);
    return json.document;
  }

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
      if (!response.ok) throw new Error(json.error || json.detail || 'Action failed');
      const nextRecord = json.shipment ? { ...record, ...json.shipment } : record;
      setPreviewState((current) => current.record?.id === record.id ? { ...current, record: nextRecord } : current);
      setToast({ type: 'success', message: `${kind === 'arrival' ? 'Arrival' : 'Dispatch'} ${action.replace(/_/g, ' ')} succeeded` });
      await refreshDashboard();
    } catch (err) {
      setToast({ type: 'error', message: err.message || 'Action failed' });
    } finally {
      setShipmentActionLoading(null);
    }
  }, [refreshDashboard]);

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
  const onMarkShipmentPaid = useCallback((kind, record) => {
    if (kind !== 'dispatch') return;
    return handleShipmentInlineAction(kind, record, 'update_payment', { paymentStatus: 'paid' });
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

  const openStockItemPreview = useCallback((item) => {
    setPreviewItemsPage(1);
    setPreviewState({
      open: true,
      loading: false,
      kind: 'stock',
      title: `${item.sku} • ${item.name}`,
      description: t('currentStockDesc'),
      record: item,
      items: [],
      documents: [],
      error: null,
    });
  }, []);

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
    }, { shouldDirty: true, shouldValidate: true });
  }, [arrivalForm]);

  const handleArrivalItemNameChange = useCallback((index, value) => {
    arrivalForm.setValue(`items.${index}.itemName`, value, { shouldDirty: true, shouldValidate: true });
    const matchedItem = findMatchingActiveItem(data?.activeItems, value);
    if (matchedItem) {
      autoPopulateArrivalItem(index, matchedItem);
      return;
    }
    arrivalForm.setValue(`items.${index}.itemId`, '', { shouldDirty: true, shouldValidate: true });
  }, [arrivalForm, data?.activeItems, autoPopulateArrivalItem]);

  const handleArrivalItemGradeChange = useCallback((index, value) => {
    arrivalForm.setValue(`items.${index}.grade`, value, { shouldDirty: true, shouldValidate: true });
    const currentItem = arrivalForm.getValues(`items.${index}`);
    if (!currentItem?.itemId) return;
    const matched = findActiveItemByNameAndGrade(data?.activeItems, currentItem.itemName, value);
    if (matched) {
      autoPopulateArrivalItem(index, matched);
    } else {
      arrivalForm.setValue(`items.${index}.itemId`, '', { shouldDirty: true, shouldValidate: true });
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
          paymentStatus: trimText(values.paymentStatus) || 'unpaid',
          paidAmount: values.paidAmount === '' ? undefined : toNumber(values.paidAmount),
          paymentDate: values.paymentDate || undefined,
          paymentReference: trimText(values.paymentReference) || undefined,
          paymentMode: trimText(values.paymentMode) || undefined,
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
      setToast({ type: 'success', message: arrivalSuccessMsg });
      setEditingArrivalId(null);

      try {
        const linkedInvoice = await uploadShipmentDocument({
          entityType: 'inbound_shipment',
          entityId: json.shipment?.id,
          documentType: 'purchase_invoice',
          file: arrivalAttachments.purchaseInvoice,
          documentNumber: trimText(values.invoiceNumber) || undefined,
          notes: trimText(values.notes) || undefined,
        });
        if (linkedInvoice) setArrivalNotice({ type: 'success', message: `${language === 'hi' ? 'खरीद' : 'Purchase'} ${json.shipment?.shipment_number || ''} ${t('sentForReview')} ${language === 'hi' ? 'और इनवॉइस जोड़ा गया।' : 'and invoice attached.'}` });

        const linkedBill = await uploadShipmentDocument({
          entityType: 'inbound_shipment',
          entityId: json.shipment?.id,
          documentType: 'transporter_bill',
          file: arrivalAttachments.transporterBill,
          documentNumber: trimText(values.invoiceNumber) || undefined,
          notes: trimText(values.notes) || undefined,
        });
        if (linkedBill) setArrivalNotice({ type: 'success', message: `${language === 'hi' ? 'खरीद' : 'Purchase'} ${json.shipment?.shipment_number || ''} ${t('sentForReview')} ${language === 'hi' ? 'और दस्तावेज़ जोड़े गए।' : 'and documents attached.'}` });
      } catch (uploadError) {
        setArrivalNotice({ type: 'warning', message: `${t('docUploadFailed')} ${uploadError.message}` });
      }

      try {
        await refreshDashboard();
      } catch (refreshError) {
        setArrivalNotice({ type: 'warning', message: `${t('refreshFailed')} ${refreshError.message}` });
      }
    } catch (submitError) {
      setArrivalNotice({ type: 'error', message: submitError.message });
      setToast({ type: 'error', message: submitError.message });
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
    setArrivalNotice({ type: 'info', message: t('loadingPurchaseDetails') });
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
        paymentStatus: s.payment_status || 'unpaid',
        paidAmount: s.paid_amount ?? '',
        paymentDate: s.payment_date ? s.payment_date.split('T')[0] : '',
        paymentReference: s.payment_reference || '',
        paymentMode: s.payment_mode || '',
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
      setArrivalNotice({ type: 'error', message: err.message });
    }
  }, [arrivalForm, setArrivalSheetOpen]);

  const handleNewDispatch = useCallback(() => {
    prefillRef.current = null;
    setEditingDispatchId(null);
    setSalesInvoiceId(null);
    setFromInvoice(false);
    dispatchForm.reset(createInitialDispatchDraft());
    setDispatchNotice(null);
    setDispatchSheetOpen(true);
  }, [dispatchForm, setDispatchSheetOpen]);

  const handleEditDispatch = useCallback(async (row) => {
    prefillRef.current = null;
    setDispatchNotice({ type: 'info', message: t('loadingDispatchDetails') });
    setDispatchSheetOpen(true);
    setEditingDispatchId(row.id);
    setSalesInvoiceId(null);

    try {
      const json = await fetchShipmentDetails('dispatch', row.id);

      const shipment = json.shipment;
      const items = json.items || [];

      dispatchForm.reset({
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
        items: items.map((item) => {
          const isBag = item.unit_of_measure === 'bag';
          // Stone carries its quantity in qty_sqft, not loaded_whole_qty.
          const isStone = item.unit_of_measure === 'sqft';
          return {
            itemId: String(item.item_id),
            itemLabel: item.sku ? `${item.sku} - ${item.item_name}` : (item.item_name || ''),
            itemCategory: isBag ? 'bag' : isStone ? 'stone' : 'tile',
            loadedWholeQty: isBag || isStone ? '' : String(item.loaded_whole_qty ?? 0),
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
          };
        }),
      });
      setDispatchNotice(null);
    } catch (err) {
      setDispatchNotice({ type: 'error', message: err.message });
    }
  }, [dispatchForm, setDispatchSheetOpen]);

  const handleDispatchSubmit = useCallback(async (values) => {
    setDispatchNotice(null);
    setDispatchSubmitting(true);

    try {
      const customerName = trimText(values.customerName);
      if (!customerName) throw new Error('Customer name is required.');

      const items = values.items
        .map((item) => {
          const isBag = item.itemCategory === 'bag';
          const isStone = item.itemCategory === 'stone';
          const flat = isBag || isStone;
          return {
            itemId: trimText(item.itemId),
            itemCategory: item.itemCategory || 'tile',
            isBag,
            loadedWholeQty: flat ? 0 : (item.fromBroken ? 0 : toNumber(item.loadedWholeQty)),
            loadedBrokenQty: flat ? 0 : (item.fromBroken ? toNumber(item.loadedBrokenQty) : 0),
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

      if (items.length === 0) throw new Error(t('addOneItem'));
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
        body: JSON.stringify(editingDispatchId ? { ...payload, action: 'update' } : payload),
      });

      const json = await response.json();
      if (!response.ok) throw new Error(json.error || json.detail || 'Failed to submit dispatch');

      invalidateShipmentCache('dispatch', editingDispatchId);
      if (json.shipment?.id) {
        invalidateShipmentCache('dispatch', json.shipment.id);
      }

      if (!editingDispatchId) dispatchDraft.clear();
      dispatchForm.reset(createInitialDispatchDraft());
      resetDispatchAttachments();
      setDispatchSheetOpen(false);
      const successMsg = editingDispatchId ? `${language === 'hi' ? 'डिस्पैच' : 'Dispatch'} ${json.shipment?.shipment_number || ''} ${language === 'hi' ? 'अपडेट किया गया।' : 'updated.'}` : `${language === 'hi' ? 'डिस्पैच' : 'Dispatch'} ${json.shipment?.shipment_number || ''} ${t('sentForReview')}`;
      setDispatchNotice({ type: 'success', message: successMsg });
      setToast({ type: 'success', message: successMsg });
      setEditingDispatchId(null);
      setSalesInvoiceId(null);

      try {
        await uploadShipmentDocument({ entityType: 'outbound_shipment', entityId: json.shipment?.id, documentType: 'sales_invoice', file: dispatchAttachments.salesInvoice, documentNumber: trimText(values.invoiceNumber) || undefined, notes: trimText(values.notes) || undefined });
        await uploadShipmentDocument({ entityType: 'outbound_shipment', entityId: json.shipment?.id, documentType: 'gatepass', file: dispatchAttachments.gatepass, documentNumber: trimText(values.invoiceNumber) || undefined, notes: trimText(values.notes) || undefined });
      } catch (uploadError) {
        setDispatchNotice({ type: 'warning', message: `${t('docUploadFailed')} ${uploadError.message}` });
      }

      try {
        await refreshDashboard();
      } catch (refreshError) {
        setDispatchNotice({ type: 'warning', message: `${t('refreshFailed')} ${refreshError.message}` });
      }
    } catch (submitError) {
      setDispatchNotice({ type: 'error', message: submitError.message });
      setToast({ type: 'error', message: submitError.message });
    } finally {
      setDispatchSubmitting(false);
    }
  }, [dispatchForm, dispatchAttachments, resetDispatchAttachments, setDispatchSheetOpen, refreshDashboard, editingDispatchId, salesInvoiceId, dispatchDraft]);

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
            onClick={() => setActiveTableView(tab.id)}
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

  const stockRows = useMemo(() => getSortedRows(
    (data?.activeItems || []).filter((item) => {
      const query = normalizeSearchValue(stockSearch);
      if (!query) return true;
      return [item.sku, item.name, item.size_label, item.last_slab_size_label, item.current_whole_qty, item.current_sqft, item.current_broken_qty, item.showroom_whole_qty, item.showroom_sqft, item.reorder_level].some((value) => matchesQuery(value, query));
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
  ), [data?.activeItems, stockSearch, stockSort]);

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

  useEffect(() => { setStockPage((p) => Math.min(p, stockPagination.pageCount)); }, [stockPagination.pageCount]);
  useEffect(() => { setArrivalPage((p) => Math.min(p, arrivalPagination.pageCount)); }, [arrivalPagination.pageCount]);
  useEffect(() => { setDispatchPage((p) => Math.min(p, dispatchPagination.pageCount)); }, [dispatchPagination.pageCount]);
  useEffect(() => { setPreviewItemsPage((p) => Math.min(p, previewItemPagination.pageCount)); }, [previewItemPagination.pageCount]);


  useEffect(() => {
    if (!data) return;
    const view = searchParams.get('view');
    const entityType = searchParams.get('entityType');
    const entityIdRaw = searchParams.get('entityId');
    const entityId = Number(entityIdRaw);

    if (view === 'items' || view === 'arrivals' || view === 'purchases' || view === 'dispatches') {
      setActiveTableView(view === 'arrivals' ? 'purchases' : view);
    }

    if (!entityType || !entityId || Number.isNaN(entityId)) return;

    const deepLinkKey = `${entityType}:${entityId}`;
    if (processedDeepLink === deepLinkKey) return;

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
  }, [data, processedDeepLink, searchParams]);

  useEffect(() => {
    // ?order=new, from "Reorder now" in Analytics.
    const order = searchParams.get('order');
    if (order) {
      setActiveTableView('purchases');
      setOrdersOpen(order === 'new' ? 'new' : 'list');
      router.replace('/stock?view=purchases');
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
    setEditingDispatchId(null);
    setSalesInvoiceId(null);
    setFromInvoice(true);
    dispatchForm.reset(createInitialDispatchDraft());
    setDispatchNotice({ type: 'info', message: t('loadingDispatchDetails') });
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

  const { totalWholeStock, totalBrokenStock, totalStockUnits, pendingArrivals, pendingDispatches, divisionBreakdown } = useMemo(() => {
    const items = data?.activeItems || [];
    const whole = items.reduce((sum, item) => sum + Number(item.current_whole_qty || 0), 0);
    const broken = items.reduce((sum, item) => sum + Number(item.current_broken_qty || 0), 0);
    const total = whole + broken;
    const pending = data?.pendingArrivalCount ?? 0;
    const dispatchPending = data?.pendingDispatchCount ?? 0;
    // Stone is stocked in sqft, so its on-hand level is current_sqft — using the
    // box columns would report every stone item as 0 and never flag a reorder.
    const onHand = (item) => item.unit_of_measure === 'sqft'
      ? Number(item.current_sqft || 0)
      : Number(item.current_whole_qty || 0) + Number(item.current_broken_qty || 0);
    // Per-division on-hand split (e.g. Ceramic, Vitrified, Eternity, Adhesive, Stone)
    const byDivision = new Map();
    for (const item of items) {
      const name = item.division_name || '—';
      const entry = byDivision.get(name) || {
        label: name,
        value: 0,
        isBag: item.unit_of_measure === 'bag',
        isSqft: item.unit_of_measure === 'sqft',
      };
      entry.value += onHand(item);
      if (item.unit_of_measure === 'bag') entry.isBag = true;
      if (item.unit_of_measure === 'sqft') entry.isSqft = true;
      byDivision.set(name, entry);
    }
    const breakdown = Array.from(byDivision.values()).sort((a, b) => b.value - a.value);
    return { totalWholeStock: whole, totalBrokenStock: broken, totalStockUnits: total, pendingArrivals: pending, pendingDispatches: dispatchPending, divisionBreakdown: breakdown };
  }, [data?.activeItems, data?.pendingArrivalCount, data?.pendingDispatchCount]);

  const stockStats = useMemo(() => [
    { label: t('totalStock'), value: totalStockUnits, trend: totalStockUnits ? Math.round((totalWholeStock / totalStockUnits) * 100) : 0, trendLabel: t('wholeRatio'), icon: Boxes, isNeutral: true, breakdown: divisionBreakdown },
    { label: t('pendingPurchases'), value: pendingArrivals, trend: pendingArrivals === 0 ? 100 : -Math.min(pendingArrivals * 10, 100), trendLabel: t('queueHealth'), icon: PackageCheck, isNeutral: true },
    { label: t('pendingDispatches'), value: pendingDispatches, trend: pendingDispatches === 0 ? 100 : -Math.min(pendingDispatches * 10, 100), trendLabel: t('dispatchReadiness'), icon: BarChart3, isNeutral: true },
  ], [totalStockUnits, totalWholeStock, pendingArrivals, pendingDispatches, divisionBreakdown, t]);

  // From an item's panel: the same list, narrowed to that item.
  const editItemInList = useCallback((mode, item) => {
    closePreview();
    setActiveTableView('items');
    setStockSearch(item.sku);
    setStockMode(mode);
  }, [closePreview, setStockMode]);

  const stockPaginationWithPage = useMemo(() => ({ ...stockPagination, setPage: setStockPage }), [stockPagination]);

  if (loading) return <PageSkeleton />;
  if (error) return <div className={CLASSES.contentWrap}><div role="alert" className={ERROR_BOX_CLASS}>{error}</div></div>;
  if (!data) return <PageSkeleton />;

  return (
    <div className={`${CLASSES.contentWrap} overflow-x-hidden`}>
      <PageHeader icon={Boxes} crumbs={[{ label: t('inventory') }, { label: t('operationalNode') }]} title={t('stockControl')} />


      {canSell(accessUser) && accessUser?.monthly_sales_goal != null && (() => {
        const goal = Number(accessUser.monthly_sales_goal);
        const value = Number(data?.currentMonthDispatchValue ?? 0);
        const pct = goal > 0 ? Math.round((value / goal) * 100) : 0;
        const achieved = value >= goal && goal > 0;
        const now = new Date();
        const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        // Same standing rule as the My Performance page, so the two never disagree.
        const standing = goalTier(pct, (now.getDate() / daysInMonth) * 100);
        const barColor = standing.bar;
        const fmt = (v) => `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
        const label = `${fmt(value)} / ${fmt(goal)} — ${pct}%`;
        const fill = Math.min(pct, 100);
        return (
          <Link
            href="/stock/analytics"
            className="glass-panel flex items-center gap-2 rounded-lg px-4 py-2 transition-shadow hover:shadow-card-hover"
          >
            <p className="w-16 shrink-0 text-xs font-medium leading-tight text-muted-foreground">{getTranslation('stock.analytics.me.monthlyGoal', language)}</p>
            {/* The figure sits inside the bar, printed twice: dark over the empty
                track, light over the fill. The light copy is as wide as the whole
                track (100/fill of the fill's width), so the two line up exactly
                and the text stays readable wherever the fill edge falls. */}
            <div
              role="progressbar"
              aria-label="Monthly sales goal"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(pct, 100)}
              aria-valuetext={label}
              className="relative h-7 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
            >
              <span className="absolute inset-0 flex items-center justify-center whitespace-nowrap px-4 text-[11px] font-semibold tabular-nums text-foreground">{label}</span>
              {fill > 0 && (
                <div className={`absolute inset-y-0 left-0 overflow-hidden rounded-full ${barColor}`} style={{ width: `${fill}%` }}>
                  <span
                    aria-hidden="true"
                    className={`absolute inset-y-0 left-0 flex items-center justify-center whitespace-nowrap px-4 text-[11px] font-semibold tabular-nums ${achieved ? 'text-slate-900' : 'text-white'}`}
                    style={{ width: `${10000 / fill}%` }}
                  >
                    {label}
                  </span>
                </div>
              )}
            </div>
            {/* Quiet while on track; speaks up when the goal is hit or the month slips. */}
            {(achieved || (goal > 0 && standing.behind)) && (
              <span className={`shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold ${standing.color} ${standing.bg}`}>
                {getTranslation(`stock.analytics.me.${standing.key}`, language)}
              </span>
            )}
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          </Link>
        );
      })()}

      {/* Salespeople only: the five dead items in their divisions most worth a
          sales call, biggest money first. The API never sends cost, so this
          can't leak purchase prices. One row at every width; on a phone the
          row scrolls sideways instead of stacking. */}
      {accessRole === 'salesperson' && (data?.sellFirst?.items?.length ?? 0) > 0 && (
        <section aria-labelledby="sell-first-title" className="glass-panel rounded-lg p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="sell-first-title" className="text-sm font-semibold text-foreground">
              {t('sellFirstTitle')}
              <span className="ml-2 text-xs font-medium text-amber-700 dark:text-amber-400">{t('sellFirstEyebrow')}</span>
            </h2>
            <p className="text-xs text-muted-foreground">{t('sellFirstSubtitle')}</p>
          </div>
          <ul className="mt-3 flex gap-2 overflow-x-auto scrollbar-none snap-x">
            {data.sellFirst.items.map((item) => {
              const unit = item.unitOfMeasure === 'sqft' ? 'sqft' : item.unitOfMeasure === 'bag' ? t('bagsUnit') : t('boxes');
              const details = [item.brandName, item.sizeLabel, item.divisionName].filter(Boolean).join(' · ');
              const soldLine = item.lastSoldOn
                ? `${t('lastSoldOn')} ${item.lastSoldOn.split('-').reverse().join('/')}`
                : t('neverSold');
              return (
                <li
                  key={item.id}
                  title={[item.name, details, soldLine].filter(Boolean).join('\n')}
                  className="min-w-[10rem] flex-1 snap-start rounded-lg border border-border px-3 py-2"
                >
                  <p className="truncate text-sm font-medium text-foreground">{item.name}</p>
                  <p className="mt-0.5 flex items-baseline justify-between gap-2 text-xs tabular-nums">
                    <span className="text-foreground">
                      {Number(item.availableQty).toLocaleString('en-IN', { maximumFractionDigits: 3 })} <span className="text-muted-foreground">{unit}</span>
                    </span>
                    <span className={`whitespace-nowrap ${item.daysIdle >= 120 ? 'text-rose-700 dark:text-rose-400' : 'text-amber-700 dark:text-amber-400'}`}>
                      {item.daysIdle} {t('daysIdle')}
                    </span>
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Stock maintainers: approved orders waiting for a truck. Same row as above. */}
      {accessRole === 'stock_maintainer' && (data?.toDispatch?.length ?? 0) > 0 && (
        <section aria-labelledby="to-dispatch-title" className="glass-panel rounded-lg p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="to-dispatch-title" className="text-sm font-semibold text-foreground">
              {t('toDispatchTitle')}
              <span className="ml-2 text-xs font-medium text-amber-700 dark:text-amber-400">{data.toDispatch.length}</span>
            </h2>
            <p className="text-xs text-muted-foreground">{t('toDispatchSubtitle')}</p>
          </div>
          <ul className="mt-3 flex gap-2 overflow-x-auto scrollbar-none snap-x">
            {data.toDispatch.map((order) => (
              <li key={order.id} className="shrink-0 snap-start">
                <button
                  type="button"
                  onClick={() => fillDispatchFromInvoice(order.id)}
                  className="min-w-[12rem] max-w-[18rem] rounded-lg border border-border px-3 py-2 text-left transition-colors hover:bg-muted"
                >
                  <span className="block truncate text-sm font-medium text-foreground">{order.customerName}</span>
                  <span className="mt-0.5 flex items-baseline justify-between gap-3 text-xs tabular-nums">
                    <span className="text-foreground">{order.customerPhone}</span>
                    <span className="whitespace-nowrap text-muted-foreground">{order.invoiceNumber}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {activeTableView === 'items' && (
        <div className="space-y-6">
          <StockItemsTable
            tabs={tabsBar}
            kpis={<StockStatsGrid stats={stockStats} language={language} t={t} />}
            pagination={stockPaginationWithPage}
            sort={stockSort}
            setSort={setStockSort}
            search={stockSearch}
            setSearch={setStockSearch}
            openPreview={openStockItemPreview}
            t={t}
            tc={tc}
            pageSize={pageSize}
            setPageSize={setPageSize}
            userRole={accessRole}
            mode={stockMode}
            setMode={setStockMode}
            edits={stockEdits}
            setEdits={setStockEdits}
            onSaved={refreshDashboard}
            onToast={setToast}
          />
        </div>
      )}

      {activeTableView === 'showroom' && (
        <ShowroomPanel
          tabs={tabsBar}
          tc={tc}
          pageSize={pageSize}
          setPageSize={setPageSize}
          refreshKey={showroomRefreshKey}
        />
      )}

      {activeTableView === 'purchases' && (
        <PurchasesPanel
          tabs={tabsBar}
          arrivalForm={arrivalForm}
          arrivalItemsFieldArray={arrivalItemsFieldArray}
          arrivalWatchedItems={arrivalItems}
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
          onNewArrival={handleNewArrival}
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
        />
      )}

      {activeTableView === 'dispatches' && (
        <DispatchesPanel
          tabs={tabsBar}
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
          dispatchExpandedId={dispatchExpandedId}
          setDispatchExpandedId={setDispatchExpandedId}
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
          toDispatch={data?.toDispatch}
          onPickInvoice={editingDispatchId ? null : fillDispatchFromInvoice}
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
        onMarkPaid={onMarkShipmentPaid}
        onShowroomChanged={handleShowroomChanged}
        onEditItem={editItemInList}
      />

      <ReasonDialog request={reasonDialog} onClose={() => setReasonDialog(null)} />
      <StockToast toast={toast} />
    </div>
  );
}
