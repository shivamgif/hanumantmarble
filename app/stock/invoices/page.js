'use client';

import { Loading } from '@/components/ui/flower';
import { TabTrack } from '../components/tab-track';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Fragment, useContext, useCallback, useEffect, useRef, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { lazyZodResolver } from '@/lib/forms/lazy-zod-resolver';
import { Ban, Check, Clock, Copy, Download, FileBadge, FileKey, FileMinus, FilePlus, FileText, List, MoreHorizontal, Pencil, Plus, PackageCheck, RotateCcw, Search, SlidersHorizontal, Truck, Upload, X } from 'lucide-react';
import { ESTIMATE_APPROVAL, inclusiveRate, isCharge, PROFORMA_VALIDITY_DAYS } from '@/lib/gst-invoice.mjs';
import { unitRate } from '@/lib/price-list.mjs';
import { billingFields } from '@/lib/customer-fill.mjs';
import { StockSessionContext, useAuthUser } from '@/lib/auth-client';
import { addEstimateLine } from '@/lib/form-draft.mjs';
import { useFormDraft } from '@/hooks/useFormDraft';
import { useStockAccess } from '@/hooks/useStockAccess';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation, tr } from '@/lib/translations';
import { canSell, getRoleFlags } from '@/lib/stock-roles.mjs';
import { invoiceTemplate, waPhone } from '@/lib/whatsapp.mjs';
import { groupRowsByDay, formatTime } from '../lib/group-by-day.mjs';
import { PhoneLinks, PhoneSwipeActions } from '../components/invoice-whatsapp';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SelectField } from '@/components/ui/select';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import PaginationControls from '@/components/ui/pagination-controls';
import { Badge } from '@/components/ui/badge';
import { SwipeAction, SwipeRow } from '@/components/ui/swipe-row';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { DEFAULT_PAGE_SIZE, getPageCount } from '@/lib/pagination';
import { InvoiceFormContent, followUpText, formatRupees, invoiceStatus, useInvoiceText } from '../components/invoice-form';
import { DraftNotice } from '../components/stock-form-fields';
import { StockToast, useToastNotice } from '../components/stock-toast';
import { NoteSheet, NotesList, STATUS_BADGE } from '../components/credit-notes';
import {
  CLASSES,
  createDispatchItemRow,
  exportToCSV,
  fetchAllPages,
  fetchDashboardData,
  getJson,
  csvDate, formatDateTime,
  PILL_BUTTON_CLASS,
  PILL_PRIMARY_BUTTON_CLASS,
  FORM_INPUT_CLASS,
  FORM_LABEL_CLASS,
  tabButtonClass, LIST_DAY_CLASS, LIST_HEAD_CLASS, LIST_TOOLBAR_CLASS
} from '../lib/stock-utils';
import { ErrorBox } from '../components/error-box';
import { markReturn, saveList, savedList } from '@/lib/list-return';
import { TALLY_INVOICE_ROLES } from '@/lib/tally-invoice-roles.mjs';
import { PageHeader } from '../components/page-header';
import { formatDay } from '@/lib/dates.mjs';
import { DateInput } from '@/components/ui/date-input';

// One list: the app's invoices and Tally's together (/api/stock/invoice-list).
const FILTERS = ['all', 'pending', 'review', 'dispatched', 'needs_irn', 'creditNotes'];
const FILTER_ICONS = { review: Clock, pending: Clock, needs_irn: FileKey, dispatched: Truck, all: List, creditNotes: FileMinus };
const FILTER_LABELS = { pending: 'estimates' };

const invoiceItemRow = () => ({ ...createDispatchItemRow(), hsnCode: '', gstRate: '18' });

/** A line for one stock item, filled the way picking it in the form fills it (dispatch-form.js). */
const productLine = (item) => (item ? {
  ...invoiceItemRow(),
  itemId: String(item.id),
  itemLabel: item.name || '',
  itemCategory: item.unit_of_measure === 'bag' ? 'bag' : item.unit_of_measure === 'sqft' ? 'stone' : 'tile',
  hsnCode: item.hsn_code || '',
  ratePerUnit: Number(item.list_rate) > 0 ? String(unitRate(item.list_rate, 'box', item.pieces_per_box)) : '',
} : null);

/** A new estimate: place of supply defaults to the business's own state and city; the seller to whoever raises it. */
const blankInvoice = ({ branch = null, stateCode = '', city = '', seller = null } = {}) => ({
  locationId: branch ? String(branch.id) : '',
  customerName: '',
  customerId: '',
  customerPhoneNumber: '',
  billToAddress: '',
  billToGstin: '',
  billToStateCode: stateCode || '',
  billToCity: city || '',
  billToPincode: '',
  shipToAddress: '',
  shipToPincode: '',
  sameAddress: true,
  salespersonName: seller?.name || '',
  salespersonUserId: seller ? String(seller.id) : '',
  referredByName: '',
  referredByPhone: '',
  notes: '',
  items: [invoiceItemRow()],
  charges: [],
  advanceAmount: '',
  advanceDate: '',
  advanceMode: '',
  advanceIdProof: '',
});

/** A saved estimate back into the form, for review. Lines are stored in the dispatch row shape. */
const estimateToForm = (invoice) => ({
  locationId: String(invoice.location_id),
  customerName: invoice.bill_to_name,
  customerPhoneNumber: invoice.bill_to_phone || '',
  ...billingFields(invoice),
  // These belong to this customer: picking another saved one replaces them.
  autofill: { for: '', values: billingFields(invoice) },
  salespersonName: invoice.salesperson_name || '',
  salespersonUserId: invoice.salesperson_user_id != null ? String(invoice.salesperson_user_id) : '',
  referredByName: invoice.referred_by_name || '',
  referredByPhone: invoice.referred_by_phone || '',
  notes: invoice.notes || '',
  advanceAmount: Number(invoice.advance_amount) ? String(Number(invoice.advance_amount)) : '',
  advanceDate: invoice.advance_date_text || '',
  advanceMode: invoice.advance_mode || '',
  advanceIdProof: invoice.advance_id_proof || '',
  // Rates are stored without GST and typed with it: the box shows the price the
  // customer was quoted. On save the server applies each item's GST from its
  // purchase bill, so an estimate saved at 0% in the old form is corrected
  // and keeps its total — the GST is split out of the price, not added on.
  // Charges (cartage) are stored among the lines; the form keeps them in their own section.
  charges: invoice.items.filter(isCharge).map((item) => ({
    label: item.itemLabel,
    sacCode: item.hsnCode,
    amount: String(inclusiveRate(item.ratePerUnit, item.gstRate)),
    gstRate: '18',
  })),
  items: invoice.items.filter((item) => !isCharge(item)).map((item) => ({
    ...invoiceItemRow(),
    itemId: String(item.itemId),
    itemLabel: item.itemLabel,
    itemCategory: item.itemCategory,
    sellUnit: item.sellUnit,
    loadedWholeQty: item.itemCategory === 'tile' ? String(item.loadedWholeQty) : '',
    qtyBags: item.itemCategory === 'bag' ? String(item.qtyBags) : '',
    qtySqft: item.itemCategory === 'stone' ? String(item.qtySqft) : '',
    ratePerUnit: String(inclusiveRate(item.ratePerUnit, item.gstRate)),
    hsnCode: item.hsnCode || '',
    gstRate: '18',
  })),
});

/** The same estimate again, as a new one: everything but the advance, which was paid on the old one. */
const copyToForm = (invoice) => {
  const customerId = invoice.customer_id ? String(invoice.customer_id) : '';
  return {
    ...estimateToForm(invoice),
    customerId,
    autofill: { for: customerId, values: billingFields(invoice) },
    advanceAmount: '', advanceDate: '', advanceMode: '', advanceIdProof: '',
  };
};

const NO_FILTERS = { from: '', to: '', sellerId: '', locationId: '', unbilled: '' };

/** The browser's local date, `days` from now, as YYYY-MM-DD. */
const localDate = (days = 0) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toLocaleDateString('en-CA');
};

async function readJson(response) {
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(json.error || json.detail || 'Request failed'), { code: json.code });
  return json;
}

/**
 * Branches a sale can be raised from: active, linked to an active business.
 * Each carries its business's state so the form can preview CGST/SGST vs IGST.
 */
async function loadInvoiceBranches() {
  const [{ locations }, { businesses }] = await Promise.all([
    fetch('/api/stock/locations', { cache: 'no-store' }).then(readJson),
    fetch('/api/stock/businesses', { cache: 'no-store' }).then(readJson),
  ]);
  const byId = new Map(businesses.filter((b) => b.isActive).map((b) => [b.id, b]));
  return locations
    .filter((location) => location.isActive && byId.has(location.businessId))
    .map((location) => ({ ...location, stateCode: byId.get(location.businessId).stateCode, city: byId.get(location.businessId).city }));
}

// One grid for the header and every row: a table on wide screens; on a phone,
// customer | amount, then the products, then status and actions | quantity.
const GRID = 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.6fr)_6rem_8rem_minmax(9.5rem,1fr)] md:items-center';
const stop = (event) => event.stopPropagation();

/** The number a row is known by: the invoice number, else the proforma's, else the estimate's. */
const rowNumber = (invoice, t) => invoice.invoice_number || invoice.proforma_number || `${t('estimate')} #${invoice.id}`;

/** Where a row's number sends the invoice on WhatsApp; null when it cannot go (the number then opens a chat). */
function sendApi(invoice, role) {
  if (role === 'read_only_admin') return null;
  if (invoice.source === 'tally') {
    return invoice.kind === 'sale' && invoice.lines_loaded && !invoice.held && !invoice.deleted ? `/api/stock/tally-invoices/${invoice.id}/whatsapp` : null;
  }
  return invoiceTemplate(invoice, '') ? `/api/stock/sales-invoices/${invoice.id}/whatsapp` : null;
}

/** A row's status and the other numbers it goes by. */
function InvoiceTags({ invoice, t, language }) {
  if (invoice.source === 'tally') {
    const tag = invoice.deleted ? ['neutral', t('deletedInTally')]
      : invoice.kind === 'credit_note' ? ['pending', t('creditNote')]
        : invoice.dispatches ? ['approved', invoice.dispatches > 1 ? t('dispatchCount', { count: invoice.dispatches }) : t('dispatched')]
          : invoice.otherGodowns ? ['neutral', invoice.otherGodowns.join(' · ')]
            : ['pending', t('notDispatched')];
    return (
      <>
        <Badge variant={tag[0]}>{tag[1]}</Badge>
        {invoice.held ? <Badge variant="pending">{t('heldInTally')}</Badge> : null}
        {invoice.deliveredTo ? <span className="text-xs text-slate-500">{t('deliveredTo', { name: invoice.deliveredTo })}</span> : null}
        {invoice.app_ref ? <span className="text-xs text-slate-500">{t('appRef')} {invoice.app_ref}</span> : null}
      </>
    );
  }
  const status = invoiceStatus(invoice);
  return (
    <>
      {status === 'pending' && !ESTIMATE_APPROVAL ? null : <Badge variant={STATUS_BADGE[status] || 'neutral'}>{t(status)}</Badge>}
      {status === 'pending' ? <Badge variant={invoice.billed ? 'approved' : 'pending'}>{followUpText(invoice, t, language)}</Badge> : null}
      {invoice.proforma_number && !invoice.invoice_number ? (
        <span className="text-xs text-muted-foreground">
          {t('proforma')}{invoice.proforma_rev ? ` · ${t('rev')} ${invoice.proforma_rev}` : ''} · {t('validUntil')} {formatDay(invoice.proforma_valid_until_text)}
        </span>
      ) : null}
      {invoice.proforma_number && invoice.invoice_number ? <span className="text-xs text-slate-500">{invoice.proforma_number}</span> : null}
      {invoice.status === 'approved' && invoice.einvoice_status === 'pending' ? (
        <Badge variant="rejected">{t('irnPending')}</Badge>
      ) : null}
      {invoice.dispatch_invoice_number && invoice.dispatch_invoice_number !== invoice.invoice_number ? (
        <span className="text-xs text-slate-500">Tally {invoice.dispatch_invoice_number}</span>
      ) : null}
      {invoice.dispatch_number ? <span className="text-xs text-slate-500">{invoice.dispatch_number}</span> : null}
    </>
  );
}

/** The ⋯ menu on an invoice row. `items` may hold falsy entries; nothing to show, no button. */
function RowMenu({ items, busy, label }) {
  const shown = items.filter(Boolean);
  if (!shown.length) return null;
  // modal={false}: a modal menu closing as a dialog opens leaves the page unclickable (Radix).
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" disabled={busy} aria-label={label} title={label} className={PILL_BUTTON_CLASS}>
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {shown.map(({ icon: Icon, label: itemLabel, onSelect, danger }) => (
          <DropdownMenuItem key={itemLabel} onSelect={onSelect} className={danger ? 'text-rose-600 dark:text-rose-400' : undefined}>
            <Icon className="mr-2 h-3.5 w-3.5" /> {itemLabel}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function InvoicesPage() {
  const t = useInvoiceText();
  const { language } = useLanguage();
  const td = useCallback((key) => getTranslation(`stock.dashboard.${key}`, language), [language]);
  const { user } = useAuthUser();
  const { accessRole, accessUser } = useStockAccess(user);
  const { refreshWaiting, waiting } = useContext(StockSessionContext) || {};
  const isApprover = getRoleFlags(accessRole).canApprove;
  const reviews = ESTIMATE_APPROVAL && isApprover;
  const canRaise = canSell(accessUser) || isApprover;
  // Mirrors the server: sellers withdraw their own pending estimate; another
  // approver may void an issued invoice that never shipped.
  // Mirrors the server: an estimate never issued as a proforma is deleted, not kept as cancelled.
  const deletable = (invoice) => invoice.status === 'pending' && !invoice.proforma_number;
  const canCancel = (invoice) => {
    if (invoice.dispatch_id) return false;
    const me = Number(accessUser?.id);
    const own = [invoice.created_by_user_id, invoice.salesperson_user_id].map(Number).includes(me);
    if (invoice.status === 'pending' && Number(invoice.created_by_user_id) === me) return true;
    return isApprover && !own && ['pending', 'approved'].includes(invoice.status);
  };
  // Mirrors the server: the seller edits their own estimate until a proforma
  // goes out; an approver corrects any pending estimate.
  const canEdit = (invoice) => invoice.status === 'pending' && !invoice.dispatch_id
    && (isApprover || (Number(invoice.created_by_user_id) === Number(accessUser?.id) && !invoice.proforma_number));
  // No self-approval: whoever raised or is credited with it needs another approver.
  const canApproveInvoice = (invoice) => ESTIMATE_APPROVAL && isApprover && invoice.status === 'pending'
    && ![invoice.created_by_user_id, invoice.salesperson_user_id].map(Number).includes(Number(accessUser?.id));

  // ?tab=review from an approvals badge; ?back=1 from an invoice: the list as it was left.
  const searchParams = useSearchParams();
  const [back] = useState(() => savedList('/stock/invoices', searchParams));
  const [filter, setFilter] = useState(() => [searchParams.get('tab'), back.filter]
    .find((key) => FILTERS.includes(key) && (key !== 'review' || reviews)) || 'all');
  // Admins, managers and read-only admins see Tally's invoices in the list too.
  const seesTally = TALLY_INVOICE_ROLES.includes(accessRole);
  // accessRole reads 'stock_maintainer' until access loads, hence the accessUser check.
  const notesOnly = Boolean(accessUser) && accessRole === 'stock_maintainer';
  useEffect(() => { if (notesOnly) setFilter('creditNotes'); }, [notesOnly]);
  const [invoices, setInvoices] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(back.page || 1);
  const [pageSize, setPageSize] = useState(back.pageSize || DEFAULT_PAGE_SIZE);
  const [search, setSearch] = useState(back.query || '');
  const [query, setQuery] = useState(back.query || '');
  // Typing settles for 300 ms before it searches; a new query starts at page 1.
  useEffect(() => {
    if (search.trim() === query) return undefined;
    const timer = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [search, query]);
  const [filters, setFilters] = useState({ ...NO_FILTERS, ...back.filters });
  const requestedTab = searchParams.get('tab');
  useEffect(() => {
    if (!FILTERS.includes(requestedTab) || notesOnly || (requestedTab === 'review' && !reviews)) return;
    setFilter(requestedTab);
    setPage(1);
    setFilters(NO_FILTERS);
    setSearch('');
    setQuery('');
  }, [requestedTab, notesOnly, reviews]);
  const keepList = () => saveList('/stock/invoices', { filter, page, pageSize, query, filters });
  const setFilterValue = (key) => (event) => { setFilters((current) => ({ ...current, [key]: event.target.value })); setPage(1); };
  // `unbilled` has its own button beside Filters.
  const filterCount = Object.entries(filters).filter(([key, value]) => value && key !== 'unbilled').length;
  const [exporting, setExporting] = useState(false);
  const [notes, setNotes] = useState([]);
  const [creditNoteRequest, setCreditNoteRequest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);
  const [reasonDialog, setReasonDialog] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [irnReport, setIrnReport] = useState(null);
  const importRef = useRef(null);

  const [sheetOpen, setSheetOpen] = useState(false);
  // The estimate under review, or null for a new one.
  const [editing, setEditing] = useState(null);
  const [formSetup, setFormSetup] = useState(null);
  const [notice, setNotice] = useState(null);
  useToastNotice(notice);
  const [submitting, setSubmitting] = useState(false);

  const form = useForm({ resolver: lazyZodResolver('invoiceFormSchema'), defaultValues: blankInvoice() });
  const itemsFieldArray = useFieldArray({ control: form.control, name: 'items' });
  // True once the form is reset for a brand-new estimate: what may come back as a draft.
  const [blankReady, setBlankReady] = useState(false);
  const draft = useFormDraft(form, 'estimate', { userId: accessUser?.id, active: sheetOpen && blankReady });
  // Wait for a decision before changing the restored customer's estimate.
  const [draftChoice, setDraftChoice] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const opening = useRef(0);
  const closeEditor = () => {
    opening.current += 1;
    setDraftChoice(null);
    setSheetOpen(false);
  };
  const resumeWithItem = () => {
    const items = form.getValues('items') || [];
    const next = addEstimateLine(items, draftChoice.line, invoiceItemRow());
    if (next !== items) form.setValue('items', next, { shouldDirty: true });
    setDraftChoice(null);
  };

  /** The list's own query, shared with its CSV export. */
  const listUrl = useCallback((params) => {
    const search = new URLSearchParams(params);
    if (query) search.set('search', query);
    // Credit notes: the app's notes; with Tally, its credit notes are the paged list and the app's sit above them.
    if (filter === 'creditNotes' && !seesTally) return `/api/stock/notes?${search}`;
    search.set('tab', filter);
    if (filter !== 'creditNotes') for (const [key, value] of Object.entries(filters)) if (value) search.set(key, value);
    return `/api/stock/invoice-list?${search}`;
  }, [filter, query, filters, seesTally]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const url = listUrl({ page: String(page), pageSize: String(pageSize) });
    const show = (json) => {
      if (filter === 'creditNotes' && !seesTally) setNotes(json.notes || []); else setInvoices(json.invoices || []);
      setTotal(json.total || 0);
    };
    // A revisit paints the last list at once; not after a save (refreshKey > 0).
    getJson(url, refreshKey ? undefined : (cached) => {
      if (cancelled) return;
      show(cached);
      setLoading(false);
    })
      .then((json) => {
        if (cancelled) return;
        show(json);
        setError('');
      })
      .catch((err) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [filter, refreshKey, page, pageSize, listUrl, seesTally]);

  // Back where the list was scrolled to, once its rows are there.
  const scrollTo = useRef(back.scroll || 0);
  useEffect(() => {
    if (loading || !scrollTo.current) return;
    const top = scrollTo.current;
    scrollTo.current = 0;
    requestAnimationFrame(() => window.scrollTo(0, top));
  }, [loading]);

  // ponytail: the app's own notes, first 100, above Tally's credit notes; page them too if there are ever more.
  useEffect(() => {
    if (filter !== 'creditNotes' || !seesTally) return undefined;
    let cancelled = false;
    const search = new URLSearchParams({ page: '1', pageSize: '100' });
    if (query) search.set('search', query);
    getJson(`/api/stock/notes?${search}`)
      .then((json) => { if (!cancelled) setNotes(json.notes || []); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [filter, seesTally, query, refreshKey]);

  // What the form needs, fetched once in the background as soon as someone who
  // can raise an estimate opens this page. The branches come at once and are
  // enough to open it; the products are a big list, and fill in when they land.
  // From the Stock page they are already here.
  const setupRequest = useRef(null);
  const loadFormSetup = useCallback(() => {
    if (setupRequest.current) return setupRequest.current;
    const put = (part) => setFormSetup((now) => ({ items: null, itemsError: null, suggestions: {}, branches: null, ...now, ...part }));
    const goods = (dashboard) => ({ items: dashboard.activeItems || [], suggestions: dashboard.suggestions || {}, itemsError: null });
    const branches = loadInvoiceBranches();
    const products = fetchDashboardData((cached) => put(goods(cached))).then(goods);
    // A failed one is asked for again by the next opening, or the form's own "Try again".
    branches.then((list) => put({ branches: list }), () => { setupRequest.current = null; });
    products.then(put, (err) => { setupRequest.current = null; put({ itemsError: err.message }); });
    setupRequest.current = { branches, products };
    return setupRequest.current;
  }, []);
  const retryItems = useCallback(() => {
    setFormSetup((now) => ({ ...now, itemsError: null }));
    loadFormSetup();
  }, [loadFormSetup]);
  useEffect(() => {
    if (canRaise) loadFormSetup();
  }, [canRaise, loadFormSetup]);

  /** Opens the estimate form: blank for a new one, prefilled to review `invoice`, or to `copy` it into a new one. */
  const openEstimateForm = useCallback(async (invoice = null, { copy = false, customerId = null, itemId = null } = {}) => {
    setNotice(null);
    const request = ++opening.current;
    setDraftChoice(null);
    setPreparing(true);
    setBlankReady(false);
    setEditing(copy ? null : invoice);
    setSheetOpen(true);
    try {
      const setup = loadFormSetup();
      const branches = await setup.branches;
      if (request !== opening.current) return;
      if (invoice) {
        form.reset(copy ? copyToForm(invoice) : estimateToForm(invoice));
      } else {
        // One business behind every branch (the usual case): its state and city are the default place of supply.
        const business = new Set(branches.map((branch) => branch.businessId)).size === 1 ? branches[0] : null;
        const seller = canSell(accessUser) ? accessUser : null;
        // The seller's home branch (Attendance → Employees); without one, the
        // only showroom (sales are made where the customer saw the goods),
        // else the only branch.
        const home = branches.find((branch) => Number(branch.id) === Number(seller?.default_location_id));
        const showrooms = branches.filter((branch) => branch.locationType === 'showroom');
        const blank = blankInvoice({
          branch: home || (showrooms.length === 1 ? showrooms[0] : null) || (branches.length === 1 ? branches[0] : null),
          stateCode: business?.stateCode,
          city: business?.city,
          seller,
        });
        // From a customer's page: theirs from the start, so no older draft belongs here.
        const { customer } = customerId ? await fetch(`/api/stock/customers/${customerId}`).then(readJson) : {};
        // From a stock row's ＋: that product on the first line, priced from the list like a picked one.
        const line = itemId ? productLine((await setup.products).items.find((item) => Number(item.id) === itemId)) : null;
        if (line) blank.items = [line];
        if (request !== opening.current) return;
        const saved = !customer && line && draft.read();
        if (saved) setDraftChoice({ line, customer: saved.customerName, exists: saved.items?.some((row) => String(row.itemId) === line.itemId) });
        form.reset(customer ? { ...blank, customerId: String(customer.id), customerName: customer.name, customerPhoneNumber: customer.phone || '' } : blank);
        setBlankReady(!customer);
      }
      if (!branches.length) setNotice({ type: 'warning', message: t('branchHint') });
    } catch (err) {
      if (request === opening.current) {
        setNotice({ type: 'error', message: err.message });
        setSheetOpen(false);
      }
    } finally {
      if (request === opening.current) setPreparing(false);
    }
  }, [form, loadFormSetup, t, accessUser, draft.read]);
  const openNewEstimate = useCallback((customerId, itemId) => openEstimateForm(null, { customerId: Number(customerId) || null, itemId: Number(itemId) || null }), [openEstimateForm]);

  // ?new=estimate, from the topbar's "New estimate" command. Waits for the
  // access user so a viewer who cannot raise one just lands on the list.
  const router = useRouter();
  const wantsNewEstimate = searchParams.get('new') === 'estimate';
  const customerParam = searchParams.get('customer');
  const itemParam = searchParams.get('item');
  // ?review=<id>, from an estimate's own page: its form, as the list's Review opens it.
  const reviewParam = searchParams.get('review');
  // ?creditNote=<invoiceId>[&shipment=<id>], from a dispatch's "Raise credit note";
  // ?purchaseNote=<purchaseId>, from a purchase's "Raise debit note".
  const creditNoteParam = searchParams.get('creditNote');
  const shipmentParam = searchParams.get('shipment');
  const purchaseNoteParam = searchParams.get('purchaseNote');
  useEffect(() => {
    if (!creditNoteParam && !purchaseNoteParam) return;
    setCreditNoteRequest(purchaseNoteParam
      ? { purchaseId: Number(purchaseNoteParam) }
      : { invoiceId: Number(creditNoteParam), shipmentId: Number(shipmentParam) || null });
    router.replace('/stock/invoices');
  }, [creditNoteParam, shipmentParam, purchaseNoteParam, router]);
  const handledNewRef = useRef(false);
  useEffect(() => {
    if (!wantsNewEstimate) { handledNewRef.current = false; return; }
    if (!accessUser || handledNewRef.current) return;
    handledNewRef.current = true;
    router.replace('/stock/invoices');
    if (canRaise) openNewEstimate(customerParam, itemParam);
  }, [wantsNewEstimate, customerParam, itemParam, accessUser, canRaise, openNewEstimate, router]);

  const handledReview = useRef(null);
  useEffect(() => {
    if (!reviewParam || handledReview.current === reviewParam) return;
    handledReview.current = reviewParam;
    router.replace('/stock/invoices');
    fetch(`/api/stock/sales-invoices/${Number(reviewParam)}`, { cache: 'no-store' })
      .then(readJson)
      .then((json) => { if (json.canEdit) openEstimateForm(json.invoice); })
      .catch((err) => setToast({ type: 'error', message: err.message }));
  }, [reviewParam, router, openEstimateForm]);

  const act = useCallback(async (invoice, action, extra = {}) => {
    setBusyId(invoice.id);
    try {
      const json = await readJson(await fetch(`/api/stock/sales-invoices/${invoice.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      }));
      setToast({ type: 'success', message: json.message || t(action === 'reject' ? 'rejected' : 'cancelled') });
      setRefreshKey((k) => k + 1);
      refreshWaiting?.();
    } catch (err) {
      // Over the credit limit or under the minimum rate: the approver decides, with the numbers in front of them.
      const acknowledge = { credit_limit: 'acknowledgeCreditLimit', low_rate: 'acknowledgeLowRate' }[err.code];
      if (acknowledge && action === 'approve') {
        setReasonDialog({
          title: t('approve'),
          description: err.message,
          inputType: 'none',
          confirmText: t('approve'),
          onSubmit: () => act(invoice, 'approve', { ...extra, [acknowledge]: true }),
        });
      } else {
        setToast({ type: 'error', message: err.message });
      }
    } finally {
      setBusyId(null);
    }
  }, [t, refreshWaiting]);

  // Bulk approve: the one-invoice approval, one after another, so each keeps its
  // own number lock, credit-limit check and no-self-approval rule. Anything
  // that stops is listed; over a credit limit, approve that one on its own.
  const [selected, setSelected] = useState(() => new Set());
  const [bulk, setBulk] = useState(null); // { done, of } while running; { approved, failed } after
  useEffect(() => { setSelected(new Set()); }, [filter, filters, page, pageSize, query, refreshKey]);
  const toggleSelected = (id) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const approveSelected = useCallback(async (chosen) => {
    const failed = [];
    for (const [index, invoice] of chosen.entries()) {
      setBulk({ done: index, of: chosen.length });
      try {
        await readJson(await fetch(`/api/stock/sales-invoices/${invoice.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'approve' }),
        }));
      } catch (err) {
        failed.push(`${invoice.proforma_number || `${t('estimate')} #${invoice.id}`} · ${invoice.bill_to_name}: ${err.message}`);
      }
    }
    setBulk({ approved: chosen.length - failed.length, failed });
    setToast({ type: failed.length ? 'error' : 'success', message: t('bulkApproved', { count: chosen.length - failed.length, of: chosen.length }) });
    setRefreshKey((k) => k + 1);
  }, [t]);

  // New estimate → POST; review → PATCH update, then approve when asked to.
  const submitEstimate = useCallback(async (values, { approve = false } = {}) => {
    setSubmitting(true);
    setNotice(null);
    try {
      const json = await readJson(await fetch(editing ? `/api/stock/sales-invoices/${editing.id}` : '/api/stock/sales-invoices', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editing ? { ...values, action: 'update' } : values),
      }));
      if (blankReady) draft.clear();
      setSheetOpen(false);
      if (approve) {
        await act(editing, 'approve');
      } else {
        // A new estimate: one tap to it, to share or print.
        const id = !editing && json.invoice?.id;
        setToast({ type: 'success', message: editing ? json.message : t('saved'), action: id ? { label: t('open'), onClick: () => router.push(`/stock/invoices/${id}`) } : undefined });
        if (!editing) setFilter('pending');
        setRefreshKey((k) => k + 1);
      }
    } catch (err) {
      setNotice({ type: 'error', message: err.message });
    } finally {
      setSubmitting(false);
    }
  }, [t, editing, act, blankReady, draft, router]);

  const exportInvoices = useCallback(async () => {
    setExporting(true);
    try {
      const rows = await fetchAllPages(({ page: p, pageSize: size }) => fetch(listUrl({ page: String(p), pageSize: String(size) })).then(readJson), 'invoices');
      // Tally rows carry no tax split or advance: blank, not 0.00.
      const money = (key) => ({ id: key, value: (row) => (row[key] == null ? '' : Number(row[key]).toFixed(2)) });
      exportToCSV(`Invoices_${localDate()}.csv`, rows, [
        { label: 'Invoice No', value: (row) => row.invoice_number || row.proforma_number || `Estimate #${row.id}` },
        { label: 'Tally No', value: (row) => (row.source === 'tally' ? row.invoice_number : row.dispatch_invoice_number || '') },
        { label: 'Status', value: (row) => (row.source === 'tally' ? `Tally ${row.kind === 'credit_note' ? 'credit note' : 'invoice'}` : invoiceStatus(row)) },
        { label: 'Invoiced in Tally', value: (row) => (row.billed ? `${row.billed.number || ''} ${row.billed.date}`.trim() : row.source === 'app' && row.status === 'pending' ? 'No' : '') },
        { label: 'Date', value: (row) => row.invoice_date_text || csvDate(row.created_at) },
        { label: 'Customer', value: (row) => row.bill_to_name },
        { label: 'Phone', value: (row) => row.bill_to_phone || '' },
        { label: 'GSTIN', value: (row) => row.bill_to_gstin || '' },
        { label: 'Branch', value: (row) => row.location_name || '' },
        { label: 'Salesperson', value: (row) => row.salesperson_name || '' },
        { label: 'Taxable', ...money('taxable_total') },
        { label: 'CGST', ...money('cgst') },
        { label: 'SGST', ...money('sgst') },
        { label: 'IGST', ...money('igst') },
        { label: 'Total', ...money('grand_total') },
        { label: 'Advance', ...money('advance_amount') },
      ]);
      if (!rows.length) setToast({ type: 'warning', message: t('noInvoices') });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setExporting(false);
    }
  }, [listUrl, t]);

  const issueProforma = useCallback((invoice) => {
    const current = invoice.proforma_valid_until_text;
    setReasonDialog({
      title: invoice.proforma_number ? `${t('extendProforma')} · ${invoice.proforma_number}` : t('issueProforma'),
      description: t('issueProformaDesc', { days: PROFORMA_VALIDITY_DAYS }),
      placeholder: t('validUntil'),
      inputType: 'date',
      min: localDate(),
      initialValue: current && current >= localDate() ? current : localDate(PROFORMA_VALIDITY_DAYS),
      required: true,
      confirmText: invoice.proforma_number ? t('extendProforma') : t('issueProforma'),
      onSubmit: (validUntil) => act(invoice, 'proforma', { validUntil }),
    });
  }, [t, act]);

  const actNote = useCallback(async (note, action, extra = {}) => {
    setBusyId(`note-${note.id}`);
    try {
      const json = await readJson(await fetch(`/api/stock/notes/${note.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      }));
      setToast({ type: 'success', message: json.message });
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }, []);

  const downloadEinvoiceJson = useCallback(async () => {
    try {
      const { documents, problems } = await readJson(await fetch('/api/stock/sales-invoices/einvoice', { cache: 'no-store' }));
      setIrnReport({ problems, skipped: [] });
      if (!documents.length) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(documents, null, 2)], { type: 'application/json' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: `einvoice-${new Date().toISOString().slice(0, 10)}.json` });
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    }
  }, []);

  const importIrpResponse = useCallback(async (file) => {
    if (!file) return;
    try {
      const json = await readJson(await fetch('/api/stock/sales-invoices/einvoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: await file.text() }),
      }));
      setIrnReport({ problems: [], skipped: json.skipped.map((row) => `${row.docNo}: ${row.reason}`) });
      setToast({ type: 'success', message: t('irnImported', { count: json.updated.length }) });
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  }, [t]);

  const approvable = filter === 'creditNotes' ? [] : invoices.filter((invoice) => invoice.source !== 'tally' && canApproveInvoice(invoice));
  // Ticked and on screen: what the button counts, the dialog lists and the approval sends.
  const chosen = approvable.filter((invoice) => selected.has(invoice.id));
  const bulkRunning = bulk != null && bulk.of != null;

  // Salespeople see estimates and invoices only: no IRN queue, no credit notes.
  // Stock maintainers land here only for supplier debit notes.
  const visibleFilters = notesOnly ? ['creditNotes'] : FILTERS.filter((key) => (key !== 'needs_irn' || isApprover) && (key !== 'review' || reviews)
    && (key !== 'creditNotes' || accessRole !== 'salesperson'));

  return (
    <div className={CLASSES.contentWrap}>
      <PageHeader
        icon={FileText}
        title={t('title')}
        subtitle={t('subtitle')}
        tabs={(
          <TabTrack role="tablist">
            {visibleFilters.map((key) => { const Icon = FILTER_ICONS[key]; return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                onClick={() => {
                  setFilter(key);
                  setPage(1);
                  if (requestedTab) window.history.replaceState(null, '', '/stock/invoices');
                }}
                className={tabButtonClass(filter === key, visibleFilters.length)}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 truncate">{key === 'review' ? (language === 'hi' ? 'मेरी स्वीकृति' : 'To approve') : t(FILTER_LABELS[key] || key)}
                  {key === 'review' && waiting?.invoices > 0 ? ` · ${waiting.invoices}` : ''}</span>
              </button>
            ); })}
          </TabTrack>
        )}
      />

      {filter === 'needs_irn' && isApprover ? (
        <div className="glass-panel space-y-2 rounded-lg p-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">{t('irnSteps')}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={downloadEinvoiceJson} className={PILL_PRIMARY_BUTTON_CLASS}>
              <Download className="h-3.5 w-3.5" /> {t('downloadEinvoice')}
            </button>
            <button type="button" onClick={() => importRef.current?.click()} className={PILL_BUTTON_CLASS}>
              <Upload className="h-3.5 w-3.5" /> {t('importIrp')}
            </button>
            <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={(e) => importIrpResponse(e.target.files?.[0])} />
          </div>
          {irnReport && [...irnReport.problems, ...irnReport.skipped].length ? (
            <ul className="list-disc space-y-1 pl-6 text-xs text-amber-700 dark:text-amber-400">
              {[...irnReport.problems, ...irnReport.skipped].map((line) => <li key={line}>{line}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}

      {bulk?.failed?.length ? (
        <div className="glass-panel space-y-1 rounded-lg p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-amber-700 dark:text-amber-400">{t('bulkNotApproved', { count: bulk.failed.length })}</p>
            <button type="button" onClick={() => setBulk(null)} aria-label={t('close')} className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
          </div>
          <ul className="list-disc space-y-1 pl-6 text-xs text-amber-700 dark:text-amber-400">
            {bulk.failed.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <p className="text-xs text-slate-500">{t('bulkCreditHint')}</p>
        </div>
      ) : null}

      <section className="glass-panel overflow-clip rounded-lg" onClickCapture={keepList}>
        {(
          <div className={`${LIST_TOOLBAR_CLASS} flex items-center gap-2 max-sm:flex-wrap`}>
            <div className="relative min-w-0 flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t(filter === 'creditNotes' ? 'searchNotes' : 'searchInvoices')}
                aria-label={t(filter === 'creditNotes' ? 'searchNotes' : 'searchInvoices')}
                className={`${FORM_INPUT_CLASS} pl-10`}
              />
            </div>
            {filter === 'creditNotes' ? null : (
              <>
                <Popover>
                  <PopoverTrigger asChild>
                    <button type="button" className={PILL_BUTTON_CLASS} aria-label={t('filters')}>
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">{t('filters')}</span>
                      {filterCount ? <span className="tabular-nums">{filterCount}</span> : null}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent solid align="end" className="grid gap-4">
                    <label className="block"><span className={FORM_LABEL_CLASS}>{t('fromDate')}</span>
                      <DateInput value={filters.from} max={filters.to || undefined} onChange={setFilterValue('from')} />
                    </label>
                    <label className="block"><span className={FORM_LABEL_CLASS}>{t('toDate')}</span>
                      <DateInput value={filters.to} min={filters.from || undefined} onChange={setFilterValue('to')} />
                    </label>
                    {accessRole !== 'salesperson' && formSetup?.suggestions.salespersons?.length ? (
                      <div><span className={FORM_LABEL_CLASS}>{t('salesperson')}</span>
                        <SelectField aria-label={t('salesperson')} value={filters.sellerId} onChange={setFilterValue('sellerId')} className={FORM_INPUT_CLASS}>
                          <option value="">{t('all')}</option>
                          {formSetup.suggestions.salespersons.map((person) => <option key={person.id} value={String(person.id)}>{person.name}</option>)}
                        </SelectField>
                      </div>
                    ) : null}
                    {formSetup?.branches?.length > 1 ? (
                      <div><span className={FORM_LABEL_CLASS}>{t('branch')}</span>
                        <SelectField aria-label={t('branch')} value={filters.locationId} onChange={setFilterValue('locationId')} className={FORM_INPUT_CLASS}>
                          <option value="">{t('all')}</option>
                          {formSetup.branches.map((branch) => <option key={branch.id} value={String(branch.id)}>{branch.name}</option>)}
                        </SelectField>
                      </div>
                    ) : null}
                    {seesTally ? <p className="max-w-[16rem] text-xs text-slate-500">{t('tallyFilterHint')}</p> : null}
                    {filterCount ? <button type="button" onClick={() => { setFilters(NO_FILTERS); setPage(1); }} className={PILL_BUTTON_CLASS}>{t('clearFilters')}</button> : null}
                  </PopoverContent>
                </Popover>
                {filter === 'pending' ? (
                  <button
                    type="button"
                    aria-pressed={Boolean(filters.unbilled)}
                    onClick={() => { setFilters((current) => ({ ...current, unbilled: current.unbilled ? '' : '1' })); setPage(1); }}
                    className={`${PILL_BUTTON_CLASS} max-sm:order-last max-sm:w-full`}
                  >
                    {t('noInvoiceYet')}
                  </button>
                ) : null}
                <button type="button" onClick={exportInvoices} disabled={exporting} className={PILL_BUTTON_CLASS} aria-label={t('exportCsv')} title={t('exportCsv')}>
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{t('exportCsv')}</span>
                </button>
              </>
            )}
          </div>
        )}
        {loading ? (
          <div className="p-4"><Loading rows={5} /></div>
        ) : error ? (
          <div className="p-4"><ErrorBox error={error} onRetry={() => setRefreshKey((k) => k + 1)} /></div>
        ) : filter === 'creditNotes' && !seesTally ? (
          <NotesList
            notes={notes}
            accessUser={accessUser}
            isApprover={isApprover}
            busyId={busyId}
            onAct={actNote}
            setReasonDialog={setReasonDialog}
            t={t}
          />
        ) : (
          <>
          {filter === 'creditNotes' && notes.length ? (
            <>
              <NotesList
                notes={notes}
                accessUser={accessUser}
                isApprover={isApprover}
                busyId={busyId}
                onAct={actNote}
                setReasonDialog={setReasonDialog}
                t={t}
              />
              <p className="border-y border-border px-4 py-2 text-xs font-medium text-slate-500">{t('tallyCreditNotes')}</p>
            </>
          ) : null}
          {!invoices.length ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('noInvoices')}</p>
          ) : null}
          {approvable.length ? (
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-sm">
              <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <Checkbox
                  checked={approvable.every((invoice) => selected.has(invoice.id))}
                  onChange={(event) => setSelected(event.target.checked ? new Set(approvable.map((invoice) => invoice.id)) : new Set())}
                  disabled={bulkRunning}
                />
                {t('selectAllApprovable', { count: approvable.length })}
              </label>
              {bulkRunning ? (
                <span className="text-xs text-slate-500 tabular-nums">{t('bulkApproving', { done: bulk.done + 1, of: bulk.of })}</span>
              ) : chosen.length ? (
                <button
                  type="button"
                  className={PILL_PRIMARY_BUTTON_CLASS}
                  onClick={() => {
                    setReasonDialog({
                      title: t('approveSelected', { count: chosen.length }),
                      description: t('approveSelectedDesc', {
                        count: chosen.length,
                        total: formatRupees(chosen.reduce((sum, invoice) => sum + Number(invoice.grand_total || 0), 0)),
                      }),
                      placeholder: t('notes'),
                      confirmText: t('approve'),
                      onSubmit: () => approveSelected(chosen),
                    });
                  }}
                >
                  <Check className="h-3.5 w-3.5" /> {t('approveSelected', { count: chosen.length })}
                </button>
              ) : null}
            </div>
          ) : null}
          {invoices.length ? <div className={`${GRID} ${LIST_HEAD_CLASS} hidden border-b border-border bg-muted px-4 py-2 text-xs font-medium text-muted-foreground md:grid`}>
            <span>{td('customer')}</span>
            <span>{td('products')}</span>
            <span className="text-right">{td('quantities')}</span>
            <span className="text-right">{t('amount')}</span>
            <span>{td('status')}</span>
          </div> : null}
          <ul>
            {groupRowsByDay(invoices, (row) => row.invoice_date_text || row.created_at, {
              today: td('today'), yesterday: td('yesterday'), locale: language === 'hi' ? 'hi-IN' : 'en-IN',
            }).map((group) => (
              <Fragment key={group.key}>
                <li className={`border-b border-border ${LIST_DAY_CLASS}`}>{group.label}</li>
                {group.rows.map((invoice) => {
                  const tally = invoice.source === 'tally';
                  const href = tally ? `/stock/invoices/tally/${invoice.id}` : `/stock/invoices/${invoice.id}`;
                  const number = rowNumber(invoice, t);
                  const busy = !tally && busyId === invoice.id;
                  // The whole row opens the invoice; ⌘/Ctrl-click in a new tab, like a link.
                  const open = (event) => {
                    if (event.metaKey || event.ctrlKey) { window.open(href, '_blank'); return; }
                    keepList();
                    markReturn('/stock/invoices');
                    router.push(href);
                  };
                  const canCall = Boolean(waPhone(invoice.phone));
                  const editable = !tally && canEdit(invoice);
                  return (
                    <SwipeRow
                      key={`${invoice.source}-${invoice.id}`}
                      className="border-b border-border last:border-b-0"
                      actions={canCall || editable ? (
                        <>
                          {canCall ? <PhoneSwipeActions phone={invoice.phone} api={sendApi(invoice, accessRole)} label={number} /> : null}
                          {editable ? <SwipeAction icon={Pencil} label={reviews ? t('review') : t('edit')} name={number} disabled={busy} onClick={() => openEstimateForm(invoice)} /> : null}
                        </>
                      ) : null}
                    >
                    <div
                      role="link"
                      tabIndex={0}
                      onClick={open}
                      onKeyDown={(event) => { if (event.key === 'Enter') open(event); }}
                      className={`group/row ${GRID} cursor-pointer px-4 py-3 transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none`}
                    >
                      <div className="order-1 min-w-0 md:order-none">
                        <div className="flex min-w-0 items-center gap-2">
                          {approvable.length ? (
                            <span onClick={stop} onKeyDown={stop} className="flex">
                              <Checkbox
                                aria-label={t('select')}
                                checked={!tally && selected.has(invoice.id)}
                                onChange={() => toggleSelected(invoice.id)}
                                disabled={tally || bulkRunning || !canApproveInvoice(invoice)}
                                className={!tally && canApproveInvoice(invoice) ? undefined : 'invisible'}
                              />
                            </span>
                          ) : null}
                          <p className="[overflow-wrap:anywhere] text-sm font-medium text-slate-900 dark:text-slate-100">
                            {invoice.customer_id
                              ? <Link href={`/stock/customers/${invoice.customer_id}`} onClick={stop} className="hover:underline">{invoice.bill_to_name}</Link>
                              : invoice.bill_to_name}
                            {invoice.locality ? <span className="font-normal text-slate-500"> · {invoice.locality}</span> : null}
                          </p>
                        </div>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                          {invoice.phone ? (
                            <>
                              <PhoneLinks phone={invoice.phone} api={sendApi(invoice, accessRole)} label={number} />
                              <span aria-hidden="true">·</span>
                            </>
                          ) : null}
                          <span className="font-medium text-brand-primary underline-offset-2 group-hover/row:underline">{number}</span>
                          {tally ? null : <><span aria-hidden="true">·</span><span className="tabular-nums">{formatTime(invoice.created_at, language === 'hi' ? 'hi-IN' : 'en-IN')}</span></>}
                        </p>
                        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {[invoice.location_name, invoice.salesperson_name, invoice.referred_by_name ? `${t('ref')}: ${invoice.referred_by_name}` : ''].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <p className="order-3 col-span-2 line-clamp-2 min-w-0 md:col-span-1 text-xs text-muted-foreground [overflow-wrap:anywhere] md:order-none md:text-sm md:text-foreground" title={invoice.products || undefined}>
                        {invoice.products || (tally && !invoice.lines_loaded ? <span className="text-xs text-slate-500">{t('itemsComing')}</span> : '—')}
                      </p>
                      <div className="order-5 flex flex-wrap items-center justify-end gap-x-3 self-center text-sm font-medium tabular-nums text-slate-900 dark:text-slate-100 md:order-none md:block md:text-right">
                        {invoice.quantities?.length ? invoice.quantities.map(({ unit, qty }) => (
                          <div key={unit}>{qty.toLocaleString('en-IN', { maximumFractionDigits: 2 })} <span className="text-xs font-normal text-slate-500">{tr(unit)}</span></div>
                        )) : <span className="text-slate-400">—</span>}
                      </div>
                      <div className="order-2 text-right md:order-none">
                        <p className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatRupees(invoice.grand_total)}</p>
                        {Number(invoice.taxable_total) ? (
                          <p className="text-xs tabular-nums text-slate-500">{formatRupees(invoice.taxable_total)} {t('exclGst')}</p>
                        ) : null}
                      </div>
                      <div className="order-4 flex min-w-0 flex-wrap items-center gap-2 md:order-none">
                        <InvoiceTags invoice={invoice} t={t} language={language} />
                        {tally ? null : (
                          <div className="ml-auto flex flex-wrap items-center justify-end gap-2" onClick={stop} onKeyDown={stop}>
                            {/* One primary action on the row, in one word so ⋯ fits beside it; the rest live in the ⋯ menu. */}
                            {canApproveInvoice(invoice) ? (
                              <button
                                type="button"
                                disabled={busy || bulkRunning}
                                onClick={() => setReasonDialog({
                                  title: t('approve'),
                                  description: t('approveConfirm', { customer: invoice.bill_to_name, total: formatRupees(invoice.grand_total) }),
                                  inputType: 'none',
                                  confirmText: t('approve'),
                                  onSubmit: () => act(invoice, 'approve'),
                                })}
                                className={PILL_PRIMARY_BUTTON_CLASS}
                              >
                                <Check className="h-3.5 w-3.5" /> {tr('Approve')}
                              </button>
                            ) : editable ? (
                              <button type="button" disabled={busy} onClick={() => openEstimateForm(invoice)} className={`${PILL_BUTTON_CLASS} max-md:hidden`}>
                                <Pencil className="h-3.5 w-3.5" /> {t('edit')}
                              </button>
                            ) : null}
                            <RowMenu
                              busy={busy}
                              label={t('moreActions')}
                              items={[
                                canApproveInvoice(invoice) && canEdit(invoice) && {
                                  icon: Pencil, label: t('review'), onSelect: () => openEstimateForm(invoice),
                                },
                                canRaise && { icon: Copy, label: t('copyEstimate'), onSelect: () => openEstimateForm(invoice, { copy: true }) },
                                isApprover && invoice.status === 'pending' && !invoice.dispatch_id && {
                                  icon: FileBadge,
                                  label: invoice.proforma_number ? t('extendProforma') : t('issueProforma'),
                                  onSelect: () => issueProforma(invoice),
                                },
                                isApprover && invoice.status === 'approved' && !invoice.fully_sent && {
                                  icon: PackageCheck,
                                  label: t('closeDelivery'),
                                  onSelect: () => setReasonDialog({
                                    title: `${t('closeDelivery')} · ${invoice.invoice_number}`, description: t('closeDeliveryDesc'), inputType: 'none',
                                    confirmText: t('closeDelivery'), dismissText: t('goBack'), onSubmit: () => act(invoice, 'close_delivery'),
                                  }),
                                },
                                isApprover && invoice.delivery_closed_at && { icon: RotateCcw, label: t('reopenDelivery'), onSelect: () => act(invoice, 'reopen_delivery') },
                                isApprover && invoice.status === 'approved' && {
                                  icon: FileMinus, label: t('creditNote'), onSelect: () => setCreditNoteRequest({ invoiceId: invoice.id }),
                                },
                                isApprover && invoice.status === 'approved' && {
                                  icon: FilePlus, label: t('debitNote'), onSelect: () => setCreditNoteRequest({ invoiceId: invoice.id, kind: 'debit' }),
                                },
                                // Own estimates wait for another approver (server enforces it too).
                                canApproveInvoice(invoice) && {
                                  icon: X,
                                  label: deletable(invoice) ? t('rejectAndDelete') : t('reject'),
                                  danger: true,
                                  onSelect: () => setReasonDialog({
                                    title: deletable(invoice) ? t('rejectAndDelete') : t('reject'),
                                    description: `${invoice.bill_to_name} · ${formatRupees(invoice.grand_total)}${deletable(invoice) ? ` · ${t('deleteEstimateConfirm')}` : ''}`,
                                    placeholder: t('rejectReason'),
                                    required: true,
                                    confirmText: deletable(invoice) ? t('rejectAndDelete') : t('reject'),
                                    dismissText: t('goBack'),
                                    tone: 'rose',
                                    onSubmit: (reason) => act(invoice, 'reject', { reason }),
                                  }),
                                },
                                canCancel(invoice) && {
                                  icon: Ban,
                                  label: deletable(invoice) ? t('deleteEstimate') : t('cancelInvoice'),
                                  danger: true,
                                  onSelect: () => setReasonDialog({
                                    title: deletable(invoice) ? t('deleteEstimate') : t('cancelInvoice'),
                                    description: deletable(invoice)
                                      ? `${t('estimate')} #${invoice.id} · ${invoice.bill_to_name} · ${t('deleteEstimateConfirm')}`
                                      : `${invoice.invoice_number || invoice.proforma_number || `${t('estimate')} #${invoice.id}`} · ${t('cancelConfirm')}`,
                                    inputType: 'none',
                                    confirmText: deletable(invoice) ? t('deleteEstimate') : t('cancelInvoice'),
                                    dismissText: t('goBack'),
                                    tone: 'rose',
                                    onSubmit: () => act(invoice, 'cancel'),
                                  }),
                                },
                              ]}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                    </SwipeRow>
                  );
                })}
              </Fragment>
            ))}
          </ul>
          </>
        )}
        {!loading && !error ? (
          <div className="border-t border-border px-4 py-4">
            <PaginationControls
              page={page}
              pageCount={getPageCount(total, pageSize)}
              total={total}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              labels={{
                showing: td('paginationShowing'),
                of: td('paginationOf'),
                previous: td('paginationPrevious'),
                next: td('paginationNext'),
                page: td('paginationPage'),
              }}
            />
          </div>
        ) : null}
      </section>

      <Sheet open={sheetOpen} onOpenChange={(next) => { if (!next) closeEditor(); }}>
        <SheetContent side="right" className="w-full max-w-none overflow-y-auto scroll-pb-36 bg-white dark:bg-slate-950 md:w-[80vw] lg:w-[70vw] xl:w-[62vw] md:max-w-[1100px]">
          <SheetHeader className="border-b border-border pb-4">
            <SheetTitle className="text-base">
              {editing ? `${t('reviewEstimate')} · ${editing.proforma_number || `#${editing.id}`}` : t('newEstimate')}
            </SheetTitle>
            <SheetDescription className="text-xs">{editing ? t('reviewEstimateDesc') : t('newEstimateDesc')}</SheetDescription>
          </SheetHeader>
          {!preparing && !draftChoice && <DraftNotice draft={draft} />}
          {preparing ? <Loading rows={6} /> : draftChoice ? (
            <section className="mt-5 space-y-3" aria-labelledby="estimate-draft-title">
              <h3 id="estimate-draft-title" className="font-semibold">
                {language === 'hi' ? 'अधूरा एस्टिमेट' : 'Unsaved estimate'}{draftChoice.customer ? ` · ${draftChoice.customer}` : ''}
              </h3>
              <p className="text-sm">{draftChoice.line.itemLabel}</p>
              <p className="text-sm text-muted-foreground">
                {language === 'hi' ? 'नया शुरू करने पर पुराना ड्राफ़्ट हट जाएगा।' : 'Starting fresh discards the previous draft.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={PILL_PRIMARY_BUTTON_CLASS} onClick={resumeWithItem}>
                  {draftChoice.exists ? (language === 'hi' ? 'जारी रखें' : 'Resume') : (language === 'hi' ? 'जारी रखें और जोड़ें' : 'Resume & add')}
                </button>
                <button type="button" className={PILL_BUTTON_CLASS} onClick={() => { draft.startFresh(); setDraftChoice(null); }}>
                  {language === 'hi' ? 'नया शुरू करें' : 'Start fresh'}
                </button>
                <button type="button" className={PILL_BUTTON_CLASS} onClick={closeEditor}>
                  {language === 'hi' ? 'रद्द करें' : 'Cancel'}
                </button>
              </div>
            </section>
          ) : formSetup?.branches ? (
            <InvoiceFormContent
              form={form}
              itemsFieldArray={itemsFieldArray}
              onSubmit={(values) => submitEstimate(values)}
              onSubmitAndApprove={editing && canApproveInvoice(editing) ? (values) => submitEstimate(values, { approve: true }) : undefined}
              submitLabel={editing ? t('saveChanges') : ESTIMATE_APPROVAL ? undefined : t('saveEstimate')}
              submitting={submitting}
              notice={notice}
              allItems={formSetup.items}
              itemsError={formSetup.itemsError}
              onRetryItems={retryItems}
              suggestions={formSetup.suggestions}
              branches={formSetup.branches}
              canPickSeller={accessRole !== 'salesperson'}
              onAddItem={() => itemsFieldArray.append(invoiceItemRow())}
              t={t}
              td={td}
              userRole={accessRole}
            />
          ) : notice ? (
            <p className="mt-6 text-sm text-rose-500">{notice.message}</p>
          ) : (
            <div className="mt-6"><Loading rows={6} /></div>
          )}
        </SheetContent>
      </Sheet>

      <NoteSheet
        request={creditNoteRequest}
        onClose={() => setCreditNoteRequest(null)}
        onSaved={(message) => {
          setCreditNoteRequest(null);
          setToast({ type: 'success', message });
          setFilter('creditNotes');
          setRefreshKey((k) => k + 1);
        }}
        t={t}
      />

      <ReasonDialog request={reasonDialog} onClose={() => setReasonDialog(null)} />
      <StockToast toast={toast} />
    </div>
  );
}
