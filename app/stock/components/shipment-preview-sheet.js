'use client';

import Link from 'next/link';
import { useCallback, useMemo } from 'react';
import { Plus, ClipboardCheck, Printer, Check, X, MessageSquare, IndianRupee, PackageCheck, Loader2, ExternalLink, FileMinus, Pencil, Paperclip, Truck, Ban } from 'lucide-react';
import EntryPreviewSheet, { PreviewKeyValueGrid, PreviewStats } from '@/components/ui/entry-preview-sheet';
import { Badge } from '@/components/ui/badge';
import PaginationControls from '@/components/ui/pagination-controls';
import { formatDateTime, getStatusVariant, PILL_BUTTON_CLASS } from '../lib/stock-utils';
import { ShowroomSection } from './showroom-section';
import { EwayBillPanel } from './ewaybill-panel';
import { showroomSplit } from '@/lib/stock-showroom';
import { invoiceHref, whatsappApi } from '@/lib/tally-invoice-roles.mjs';
import { PhoneLinks } from './invoice-whatsapp';
import { TallyCheckLine } from './to-load';
import { tr } from '@/lib/translations';

const num = (v, digits = 2) => Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: digits });
const money = (v, digits = 0) => `₹${num(v, digits)}`;
// Secondary bits of a line ("HSN 6907", "12.5 sqm"), dropping the empty ones.
const joinBits = (...bits) => bits.filter(Boolean).join(' · ');

function ActionFooter({ record, kind, userRole, actionLoading, onApprove, onReject, onRequestChanges, onMarkDelivered }) {
  const canAct = ['admin', 'manager'].includes(userRole);
  if (!canAct || !record) return null;

  const approvalStatus = String(record.approval_status || '').toLowerCase();
  const deliveredDate = record.delivered_date;
  const shipmentId = record.id;
  const actionType = kind === 'arrival' ? 'inbound-shipments' : 'outbound-shipments';

  const buttons = [];
  const baseBtn = 'inline-flex h-9 items-center gap-2 rounded-lg px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50';
  const primary = `${baseBtn} bg-primary font-semibold text-primary-foreground hover:bg-primary/90`;
  const outline = `${baseBtn} border border-border bg-card text-slate-700 hover:bg-muted dark:text-slate-200`;
  const danger = `${baseBtn} border border-border bg-card text-rose-700 hover:bg-muted dark:text-rose-400 `;

  const isLoading = (action) => actionLoading === `${actionType}-${shipmentId}-${action}`;
  const anyLoading = Boolean(actionLoading);
  const icon = (action, Icon) => (isLoading(action) ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />);

  if (approvalStatus === 'pending' || approvalStatus === 'reviewed' || approvalStatus === 'changes_requested') {
    if (onRequestChanges) {
      buttons.push(
        <button key="changes" type="button" disabled={anyLoading} onClick={() => onRequestChanges(kind, record)} className={outline}>
          {icon('request_changes', MessageSquare)} {tr('Request Changes')}
        </button>
      );
    }
    if (onReject) {
      buttons.push(
        <button key="reject" type="button" disabled={anyLoading} onClick={() => onReject(kind, record)} className={danger}>
          {icon('reject', X)} {tr('Reject')}
        </button>
      );
    }
    if (onApprove) {
      buttons.push(
        <button key="approve" type="button" disabled={anyLoading} onClick={() => onApprove(kind, record)} className={primary}>
          {icon('approve', Check)} {tr('Approve')}
        </button>
      );
    }
  }

  if (approvalStatus === 'approved') {
    if (kind === 'dispatch' && !deliveredDate && onMarkDelivered) {
      buttons.push(
        <button key="delivered" type="button" disabled={anyLoading} onClick={() => onMarkDelivered(kind, record)} className={primary}>
          {icon('mark_delivered', PackageCheck)} {tr('Mark Delivered')}
        </button>
      );
    }
  }

  if (buttons.length === 0) return null;

  return <div className="flex flex-wrap items-center justify-end gap-2">{buttons}</div>;
}

function DocumentCard({ document, tc, reference }) {
  const name = joinBits(document.document_type, document.document_number) || (tc.document ?? tr('Document'));
  const described = joinBits(name, reference); // "Sales invoice · OUT-12", not the camera's file name
  const isImage = document.mime_type?.startsWith('image/');
  return (
    <section className="overflow-hidden rounded-lg border border-border">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
            {name}
          </p>
          {document.file_name ? <p className="truncate text-xs text-slate-500">{document.file_name}</p> : null}
        </div>
        {document.file_url ? (
          <a href={document.file_url} target="_blank" rel="noreferrer" aria-label={tr`Open ${described}`} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-primary hover:underline">
            {tr('Open ')}<ExternalLink className="h-3 w-3" />
          </a>
        ) : null}
      </div>
      {!document.file_url ? (
        <p className="px-4 py-6 text-center text-xs text-slate-500">{tc.noPreview}</p>
      ) : isImage ? (
        <img src={document.file_url} alt={described} className="max-h-56 w-full bg-muted object-contain" />
      ) : (
        <iframe src={document.file_url} title={described} className="h-64 w-full bg-muted" />
      )}
    </section>
  );
}

// One line per item: name and specs on the left, quantity and money on the right.
export function ItemRow({ item, isInbound, canViewPricing, tc }) {
  const uom = item.unit_of_measure;
  const spec = uom === 'bag'
    ? (item.weight_per_unit_kg ? tr`${item.weight_per_unit_kg} kg/bag` : item.type_name)
    : uom === 'sqft'
      ? (item.slab_size_label || item.type_name)
      : item.size_label;
  const boxesLabel = item.sell_unit === 'piece' ? (tc.pieces ?? 'pieces') : (tc.boxes ?? 'boxes');

  let qty;
  let qtySub = null;
  let money1 = null;
  const returns = [];
  if (isInbound) {
    if (uom === 'sqft') {
      qty = tr`${num(item.received_qty_sqft, 3)} sqft`;
      if (canViewPricing && item.cost_per_sqft != null) money1 = tr`${money(item.cost_per_sqft, 2)}/sqft · ${money(item.total_cost, 2)}`;
    } else if (uom === 'bag') {
      qty = tr`${item.received_whole_qty ?? 0} bags`;
    } else {
      qty = `${item.received_whole_qty ?? item.loaded_whole_qty ?? 0} ${tc.boxes ?? tr('boxes')}`;
      qtySub = item.qty_sqm != null ? tr`${Number(item.qty_sqm).toFixed(3)} sqm` : null;
    }
  } else if (uom === 'sqft') {
    qty = tr`${num(item.qty_sqft, 3)} sqft`;
    if (canViewPricing && item.rate_per_unit != null) money1 = tr`${money(item.rate_per_unit, 2)}/sqft · ${money(Number(item.qty_sqft ?? 0) * Number(item.rate_per_unit), 2)}`;
    if (Number(item.returned_qty_sqft || 0) > 0) returns.push(`${num(item.returned_qty_sqft, 3)} sqft`);
  } else if (uom === 'bag') {
    qty = tr`${item.loaded_whole_qty ?? 0} bags`;
    if (Number(item.returned_whole_qty || 0) > 0) returns.push(`${item.returned_whole_qty} bags`);
  } else {
    qty = `${item.loaded_whole_qty ?? 0} ${boxesLabel}`;
    if (Number(item.loaded_broken_qty || 0) > 0) qtySub = tr`+ ${item.loaded_broken_qty} broken`;
    if (canViewPricing && item.rate_per_unit != null) money1 = tr`${money(item.rate_per_unit, 2)} each · ${money(Number(item.loaded_whole_qty ?? 0) * Number(item.rate_per_unit), 2)}`;
    if (Number(item.returned_whole_qty || 0) > 0) returns.push(`${item.returned_whole_qty} whole`);
    if (Number(item.returned_broken_qty || 0) > 0) returns.push(`${item.returned_broken_qty} broken`);
  }

  const detail = joinBits(
    spec,
    item.hsn_code ? tr`HSN ${item.hsn_code}` : null,
    isInbound && uom !== 'sqft' && uom !== 'bag' && Number(item.broken_qty_sqm || 0) > 0 ? tr`${Number(item.broken_qty_sqm).toFixed(3)} sqm broken` : null,
  );

  return (
    <li className="flex items-start justify-between gap-4 px-4 py-2">
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
          {item.item_name || '—'}
          {item.finish ? <span className="font-normal text-slate-500"> · {item.finish}</span> : null}
        </p>
        {detail ? <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{detail}</p> : null}
        {returns.length ? <p className="mt-1 text-xs font-medium text-rose-700 dark:text-rose-400">{tc.returned ?? tr('Returned')} {returns.join(', ')}</p> : null}
        {isInbound && Number(item.discount_amount || 0) > 0 ? (
          <p className="mt-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">{tr`− ${money(item.discount_amount, 2)} discount`}</p>
        ) : null}
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-50">{qty}</p>
        {qtySub ? <p className="text-xs tabular-nums text-slate-500">{qtySub}</p> : null}
        {money1 ? <p className="text-xs tabular-nums text-slate-500">{money1}</p> : null}
      </div>
    </li>
  );
}

export function ShipmentPreviewSheet({ previewState, closePreview, previewItemPagination, setPreviewItemsPage, tc, userRole, pageSize, setPageSize, onApprove, onReject, onRequestChanges, onMarkDelivered, actionLoading, onShowroomChanged, onEditItem, onAddPhoto, onLoad, onCloseDraft, onQuote, onEdit }) {
  const isInboundPreview = previewState.kind === 'arrival';
  const isStock = previewState.kind === 'stock';
  const r = previewState.record || {};
  // A To load item: a Tally invoice nobody has loaded yet (closed ones are cancelled).
  const isToLoad = r.approval_status === 'draft' && r.status === 'draft';
  // A shipment with none of the three was logged with no transport paperwork at
  // all (see refineTransporter in lib/forms/stock-forms.js) — say so once,
  // rather than rendering bare dashes that look like a bug.
  const transportNotRecorded = isInboundPreview
    && !r.transporter_name && !r.truck_license_plate && !r.truck_number && !r.driver_name;
  const canViewPricing = ['admin', 'manager'].includes(userRole);
  const totalItems = previewState.items?.length || 0;
  // Paginate only when the lines outrun a page; a pager under three rows is noise.
  const isCompactItems = totalItems > 0 && totalItems <= pageSize;
  const lineDiscountTotal = useMemo(
    () => (previewState.items || []).reduce((sum, item) => sum + Number(item.discount_amount || 0), 0),
    [previewState.items]
  );
  // Stone shipments carry no whole/broken counts, so the totals must sum the
  // sqft columns or they report 0 for a real delivery.
  const stoneSqftTotal = useMemo(
    () => (previewState.items || [])
      .filter((item) => item.unit_of_measure === 'sqft')
      .reduce((sum, item) => sum + Number(item.received_qty_sqft ?? item.qty_sqft ?? 0), 0),
    [previewState.items]
  );

  // Header: who it's with, then the paperwork identity and state on one line.
  const shipmentDate = isInboundPreview ? r.arrival_date : (r.invoice_date || r.dispatch_date || r.created_at);
  const sheetTitle = isStock
    ? (r.name || previewState.title)
    : ((isInboundPreview ? r.supplier_name : r.customer_name) || previewState.title);
  const customerHref = previewState.kind === 'dispatch' && r.customer_id && userRole !== 'stock_maintainer' ? `/stock/customers/${r.customer_id}` : null;
  const sheetDescription = isStock
    ? joinBits(previewState.locationName || tc.allLocations, r.sku, r.size_label || r.last_slab_size_label, r.division_name || r.brand_name) || previewState.description
    : (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-xs text-foreground" title={r.shipment_number || undefined}>{r.invoice_number || r.shipment_number || previewState.title}</span>
        {shipmentDate ? <><span aria-hidden="true">·</span><span>{formatDateTime(shipmentDate)}</span></> : null}
        {isToLoad ? <Badge variant="pending">{tc.toLoadChip}</Badge> : r.status ? <Badge variant={getStatusVariant(r.status)}>{tr(r.status)}</Badge> : null}
        {!isToLoad && (previewState.tally || (isInboundPreview && r.created_by === 'tally-issue')) ? <Badge variant="neutral">{tc.fromTally}</Badge> : null}
        {r.approval_status && r.approval_status !== r.status && r.approval_status !== 'draft' ? <Badge variant={getStatusVariant(r.approval_status)}>{tr(String(r.approval_status).replace(/_/g, ' '))}</Badge> : null}
      </span>
    );

  const sections = useMemo(() => {
    if (isStock) {
      const isBagItem = r.unit_of_measure === 'bag';
      const isStoneItem = r.unit_of_measure === 'sqft';
      const showroom = showroomSplit(r);
      return [
        {
          children: (
            <PreviewStats
              items={[
                {
                  label: isBagItem ? r.unit_label || tc.qtyBags : isStoneItem ? (tc.sqftLeft ?? tr('Sqft left')) : tc.wholeQty,
                  value: isStoneItem ? num(r.current_sqft, 3) : num(r.current_whole_qty, 0),
                  sub: !isBagItem && !isStoneItem && Number(r.current_piece_remainder) > 0 ? `+ ${r.current_piece_remainder} ${tc.loosePieces}` : null,
                },
                !isBagItem && !isStoneItem ? {
                  label: tc.brokenQty,
                  value: num(r.current_broken_qty, 0),
                  tone: Number(r.current_broken_qty || 0) > 0 ? 'text-amber-700 dark:text-amber-400' : undefined,
                } : null,
                {
                  label: tc.atShowroom ?? tr('At showroom'),
                  value: num(showroom.total),
                  sub: showroom.installed > 0 ? tr`${num(showroom.cassette)} cassette · ${num(showroom.installed)} installed` : null,
                },
                { label: tc.reorderLevel, value: num(r.reorder_level, 0) },
              ]}
            />
          ),
        },
        r.promised_qty > 0 ? {
          children: (
            <p className="rounded-lg bg-violet-500/10 px-3 py-2 text-sm text-violet-800 dark:text-violet-300">
              {tc.promisedHint.replace('{qty}', num(r.promised_qty)).replace('{unit}', isBagItem ? r.unit_label || tc.bagsUnit : isStoneItem ? 'sqft' : tc.boxes)}
            </p>
          ),
        } : null,
        onEditItem && ['admin', 'manager', 'stock_maintainer'].includes(userRole) ? {
          children: (
            <div className="flex flex-wrap gap-2">
              {userRole !== 'stock_maintainer' ? <button type="button" onClick={() => onEditItem('rates', r)} className={PILL_BUTTON_CLASS}><IndianRupee className="h-3.5 w-3.5" /> {tc.editRates}</button> : null}
              <button type="button" onClick={() => onEditItem('count', r)} className={PILL_BUTTON_CLASS}><ClipboardCheck className="h-3.5 w-3.5" /> {tc.countStock}</button>
            </div>
          ),
        } : null,
        {
          title: tc.itemDetails,
          children: (
            <PreviewKeyValueGrid
              items={[
                { label: tc.finish, value: r.finish },
                { label: tc.quality, value: r.grade },
                {
                  label: isBagItem ? tc.weightPerBag : tc.size,
                  value: isBagItem
                    ? (r.weight_per_unit_kg ? tr`${r.weight_per_unit_kg} kg/bag` : r.type_name)
                    : isStoneItem ? (r.last_slab_size_label || r.type_name) : r.size_label,
                },
                { label: tc.brand, value: r.brand_name },
                { label: tc.division, value: r.division_name },
              ]}
            />
          ),
        },
        {
          title: tc.showroom ?? tr('Showroom'),
          children: <ShowroomSection item={r} userRole={userRole} onChanged={onShowroomChanged} />,
        },
      ];
    }

    // A mixed shipment (tiles plus stone) shows both: leading with sqft alone
    // used to hide every box on the truck.
    const wholeTotal = Number(r.total_whole_qty || 0);
    const qtyStat = wholeTotal > 0 || stoneSqftTotal === 0
      ? {
        label: tc.totalWhole,
        value: num(wholeTotal, 0),
        sub: joinBits(
          Number(r.total_broken_qty || 0) > 0 ? tr`+ ${num(r.total_broken_qty, 0)} broken` : null,
          stoneSqftTotal > 0 ? tr`+ ${num(stoneSqftTotal, 3)} sqft` : null,
        ) || null,
      }
      : { label: tc.qtySqft ?? tr('Total sqft'), value: num(stoneSqftTotal, 3) };

    const stats = isInboundPreview
      ? [
        qtyStat,
        r.grand_total != null ? { label: tc.grandTotal ?? tr('Total'), value: money(r.grand_total) } : null,
        { label: tc.itemsTitle, value: previewState.loading ? '…' : totalItems },
      ]
      : [
        qtyStat,
        canViewPricing && Number(r.total_selling_price_excl || 0) > 0
          ? { label: tc.totalSellingExcl ?? tr('Total (excl. GST)'), value: money(r.total_selling_price_excl), sub: tr`${money(Number(r.total_selling_price_excl) * 1.18)} incl. GST` }
          : null,
        { label: tc.itemsTitle, value: previewState.loading ? '…' : totalItems },
      ];

    const details = isInboundPreview
      ? [
        { label: tc.invoiceNoLabel, value: r.invoice_number },
        { label: tc.date, value: r.invoice_date ? formatDateTime(r.invoice_date) : null },
        { label: tc.route ?? tr('Route'), value: r.origin_city || r.destination_warehouse_name ? `${r.origin_city || '—'} → ${r.destination_warehouse_name || '—'}` : null },
        ...(transportNotRecorded
          ? [{ label: tc.transporter, value: tr('Not recorded') }]
          : [
            { label: tc.vehicleNo, value: r.truck_license_plate || r.truck_number },
            { label: tc.transporter, value: r.transporter_name },
            { label: tc.driver, value: r.driver_name },
          ]),
        { label: 'GSTIN', value: r.supplier_gst_number },
        { label: tr('E-way bill'), value: r.eway_bill_number },
        { label: 'IRN', value: r.irn_number },
        lineDiscountTotal > 0 ? { label: tc.lineDiscount || tr('Line discounts'), value: money(lineDiscountTotal, 2) } : null,
        Number(r.discount_amount || 0) > 0 ? { label: tc.shipmentDiscount || tr('Shipment discount'), value: money(r.discount_amount, 2) } : null,
        { label: tc.address ?? tr('Address'), value: r.supplier_address, wide: true },
        { label: tc.notes, value: r.notes, wide: true },
      ]
      : [
        {
          // Tapping the number sends this dispatch's invoice on WhatsApp; the icon calls.
          label: tc.phone ?? tr('Phone'),
          value: r.customer_phone_number ? <PhoneLinks phone={r.customer_phone_number} api={whatsappApi(r, userRole)} label={r.tally_number || r.invoice_number || ''} /> : null,
        },
        {
          // The invoice itself: its Tally invoice when linked (the Tally number is the true one), else the app's.
          label: tc.invoiceNoLabel,
          value: (() => {
            const text = r.tally_number
              ? `${r.tally_number} · ${r.tally_date ? formatDateTime(r.tally_date) : ''}${canViewPricing && r.tally_total != null ? ` · ${money(r.tally_total)}` : ''}`
              : r.invoice_number;
            const href = text ? invoiceHref(r, userRole) : null;
            return href ? <Link href={href} className="text-brand-primary hover:underline">{text}</Link> : text;
          })(),
        },
        { label: tc.salesperson, value: r.salesperson_name },
        { label: tc.vehicleNo, value: r.truck_license_plate || r.truck_number },
        { label: tc.driver, value: r.driver_name },
        { label: tr('Gatepass'), value: r.gatepass_number },
        Number(r.total_return_whole_qty || 0) > 0 ? { label: tc.returnWhole, value: num(r.total_return_whole_qty, 0) } : null,
        Number(r.total_return_broken_qty || 0) > 0 ? { label: tc.returnBroken, value: num(r.total_return_broken_qty, 0) } : null,
        { label: tc.address ?? tr('Address'), value: r.customer_address, wide: true },
        { label: tc.notes, value: r.notes, wide: true },
      ];

    const itemRows = isCompactItems ? previewState.items : previewItemPagination.rows;

    return [
      { children: <PreviewStats items={stats} /> },
      { title: tc.details, children: <PreviewKeyValueGrid items={details} /> },
      totalItems
        ? {
          title: `${tc.itemsTitle} (${totalItems})`,
          children: (
            <>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {itemRows.map((item, index) => (
                  <ItemRow key={`shipment-item-${item.id || index}`} item={item} isInbound={isInboundPreview} canViewPricing={canViewPricing} tc={tc} />
                ))}
              </ul>
              {isCompactItems ? null : (
                <PaginationControls
                  page={previewItemPagination.page}
                  pageCount={previewItemPagination.pageCount}
                  total={previewItemPagination.total}
                  pageSize={pageSize}
                  onPageChange={setPreviewItemsPage}
                  onPageSizeChange={setPageSize}
                  labels={{
                    showing: tc.paginationShowing,
                    of: tc.paginationOf,
                    previous: tc.paginationPrevious,
                    next: tc.paginationNext,
                    page: tc.paginationPage,
                  }}
                />
              )}
            </>
          ),
        }
        : null,
      previewState.documents?.length
        ? {
          title: `${tc.linkedDocuments} (${previewState.documents.length})`,
          children: (
            <div className="grid gap-4 sm:grid-cols-2">
              {previewState.documents.map((document) => <DocumentCard key={document.id} document={document} tc={tc} reference={r?.shipment_number} />)}
            </div>
          ),
        }
        : null,
    ];
  }, [isStock, r, tc, userRole, onShowroomChanged, onEditItem, stoneSqftTotal, isInboundPreview, totalItems, canViewPricing, transportNotRecorded, lineDiscountTotal, isCompactItems, previewState.items, previewState.documents, previewState.loading, previewItemPagination, pageSize, setPreviewItemsPage, setPageSize]);

  const handleOpenChange = useCallback((open) => { if (!open) closePreview(); }, [closePreview]);

  return (
    <EntryPreviewSheet
      open={previewState.open}
      onOpenChange={handleOpenChange}
      title={customerHref ? <Link href={customerHref} className="hover:underline">{sheetTitle}</Link> : sheetTitle}
      description={sheetDescription}
      summary={
        previewState.loading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />{tc.loadingPreview}</div>
        ) : previewState.error ? (
          <div className="rounded-lg border border-border bg-muted px-4 py-2 text-sm text-rose-700   dark:text-rose-300">{previewState.error}</div>
        ) : null
      }
      sections={sections}
      footer={
        isStock && r.id && onQuote ? (
          <button type="button" onClick={() => onQuote(r)}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-ring">
            <Plus className="h-4 w-4" aria-hidden="true" /> {tc.addToEstimate}
          </button>
        ) : !isStock && !previewState.loading && !previewState.error ? (
          <div className="space-y-4">
          {previewState.kind === 'dispatch' && !isToLoad && previewState.tally ? <TallyCheckLine tally={previewState.tally} tc={tc} /> : null}
          {previewState.kind === 'dispatch' && isToLoad ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {onCloseDraft && ['admin', 'manager'].includes(userRole) ? (
                <button type="button" onClick={() => onCloseDraft(r)} className={PILL_BUTTON_CLASS}><Ban className="h-3.5 w-3.5" /> {tc.toLoadClose}</button>
              ) : null}
              {onLoad && ['admin', 'manager', 'stock_maintainer'].includes(userRole) ? (
                <button type="button" onClick={() => onLoad(r)} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
                  <Truck className="h-4 w-4" /> {tc.toLoadLoad}
                </button>
              ) : null}
            </div>
          ) : null}
          {previewState.kind === 'dispatch' && previewState.record?.sales_invoice_id ? (
            <>
              <EwayBillPanel key={previewState.record.id} shipment={previewState.record} userRole={userRole} />
              <div className="flex"><Link href={`/stock/challan/${previewState.record.id}`} className={PILL_BUTTON_CLASS}><Printer className="h-3.5 w-3.5" /> {tc.challan}</Link></div>
            </>
          ) : null}
          {/* A return moves stock back but not money: the credit note does that. */}
          {previewState.kind === 'dispatch' && previewState.record?.sales_invoice_id
            && previewState.record.approval_status === 'approved'
            && ['admin', 'manager'].includes(userRole)
            && (previewState.items || []).some((item) => Number(item.returned_whole_qty) > 0 || Number(item.returned_qty_sqft) > 0) ? (
            <Link
              href={`/stock/invoices?creditNote=${previewState.record.sales_invoice_id}&shipment=${previewState.record.id}`}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-medium text-slate-700 hover:bg-muted dark:text-slate-200"
            >
              <FileMinus className="h-4 w-4" /> {tc.raiseCreditNote ?? tr('Raise credit note')}
            </Link>
          ) : null}
          {/* Goods going back to the supplier, or a claim on their bill. */}
          {previewState.kind === 'arrival' && previewState.record?.approval_status === 'approved'
            && ['admin', 'manager', 'stock_maintainer'].includes(userRole) ? (
            <Link
              href={`/stock/invoices?purchaseNote=${previewState.record.id}`}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-medium text-slate-700 hover:bg-muted dark:text-slate-200"
            >
              <FileMinus className="h-4 w-4" /> {tc.raiseDebitNote ?? tr('Raise debit note')}
            </Link>
          ) : null}
          {onEdit && ['admin', 'manager'].includes(userRole) && !isToLoad && r.created_by !== 'tally-issue' ? (
            <div className="flex"><button type="button" onClick={() => onEdit(previewState.kind, r)} className={PILL_BUTTON_CLASS}><Pencil className="h-3.5 w-3.5" /> {tc.edit}</button></div>
          ) : null}
          {onAddPhoto && (userRole === 'salesperson' ? previewState.kind === 'dispatch' : userRole !== 'read_only_admin') ? (
            <div className="flex">
              <label className={`${PILL_BUTTON_CLASS} cursor-pointer focus-within:ring-2 focus-within:ring-brand-primary/30`}>
                <Paperclip className="h-3.5 w-3.5" /> {tc.addPhoto}
                <input
                  type="file"
                  accept="image/*,.pdf"
                  className="sr-only"
                  onChange={(event) => { const [file] = event.target.files; event.target.value = ''; if (file) onAddPhoto(previewState.kind, previewState.record, file); }}
                />
              </label>
            </div>
          ) : null}
          <ActionFooter
            record={previewState.record}
            kind={previewState.kind}
            userRole={userRole}
            actionLoading={actionLoading}
            onApprove={onApprove}
            onReject={onReject}
            onRequestChanges={onRequestChanges}
            onMarkDelivered={onMarkDelivered}
          />
          </div>
        ) : null
      }
    />
  );
}
