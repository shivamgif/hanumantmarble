'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { Plus, Send, Truck, X, Package } from 'lucide-react';
import { unitRate } from '@/lib/price-list.mjs';
import { isOverStock } from '@/lib/stock-piece-balance';
import { atGodown, pickGodown } from '@/lib/location-stock.mjs';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Textarea } from '@/components/ui/textarea';
import {
  AttachmentField,
  CustomerPhoneNameFields,
  FormSectionTitle,
  GodownSelect,
  ItemSuggestCombobox,
  itemStockSummary,
  StockDateField,
  StockFormField,
  StockMoneyField,
  SuggestComboboxField,
  SaveKey,
} from './stock-form-fields';
import {
  FORM_FOOTER_CLASS,
  FORM_GRID_CLASS,
  FORM_INPUT_CLASS,
  FORM_ITEM_HEAD_CLASS,
  FORM_ITEM_ROW_CLASS,
  FORM_LABEL_CLASS,
  FORM_SECTION_CLASS,
  SUBMIT_BUTTON_CLASS,
} from '../lib/stock-utils';
import { ElsewhereNote, LoadBanner, LoadBar, LoadLineRow } from './to-load';

// On an invoice a line carries its HSN where a dispatch carries returns. The
// GST rate rides along hidden (18% unless the saved line had another): rates
// are typed GST-inclusive, so the shop never picks it.
function InvoiceTaxFields({ control, index, tc }) {
  return (
    <StockFormField control={control} name={`items.${index}.hsnCode`} label={tc?.hsnCode ?? 'HSN'} inputMode="numeric" digitsOnly maxLength={8} placeholder="690721" />
  );
}

// `invoice`: the same row on the estimate form — no broken-stock toggle (broken
// pieces are never billed) and no returns; HSN and GST % instead.
export const DispatchItemRow = memo(function DispatchItemRow({ index, fieldRow, control, allItems, t, tc, userRole, totalItems, onRemoveItem, lastRates, invoice = false, checkStock = true, godown = null }) {
  const { watch, setValue, getValues } = useFormContext();
  // Returns only mean something once the goods have left (approval issues the stock).
  const canEditReturns = ['admin', 'manager'].includes(userRole) && Boolean(watch('approved'));
  const row = watch(`items.${index}`);
  const itemId = watch(`items.${index}.itemId`);
  const itemCategory = watch(`items.${index}.itemCategory`);
  const sellUnit = watch(`items.${index}.sellUnit`);
  const itemLabel = watch(`items.${index}.itemLabel`);
  const fromBroken = watch(`items.${index}.fromBroken`);
  const isBag = itemCategory === 'bag';
  // Stone is dispatched by total sqft — no boxes, pieces or broken bucket.
  const isStone = itemCategory === 'stone';
  const showBrokenToggle = !isBag && !invoice;
  // Estimates take the rate as quoted to the customer, GST included.
  const listed = itemId ? (allItems || []).find((item) => String(item.id) === String(itemId)) : null;
  // A dispatch loads at one godown, so its hint and over-stock warning read that godown.
  const picked = godown ? atGodown(listed, godown.id) : listed;
  const stockItem = invoice ? picked : null;
  // The price list fills the rate, and follows a new item or unit until someone types their own.
  const fillRate = (item, unit) => {
    const name = `items.${index}.ratePerUnit`;
    const listed = stockItem ? unitRate(stockItem.list_rate, sellUnit, stockItem.pieces_per_box) : 0;
    const typed = Number(getValues(name)) || 0;
    const next = unitRate(item?.list_rate, unit, item?.pieces_per_box);
    if (!typed || typed === listed) setValue(name, next ? String(next) : '', { shouldDirty: true });
  };
  const last = lastRates?.[itemId];
  const rateHint = last ? `${tc?.lastPaid ?? t('lastPaid')} ₹${last.rate.toLocaleString('en-IN')} / ${last.unit} · ${last.soldOn.split('-').reverse().join('-')}` : undefined;
  const inclGst = invoice ? ` (${tc?.inclGst ?? t('inclGst')})` : '';

  return (
    <div key={fieldRow.id} className={FORM_ITEM_ROW_CLASS}>
      <div className={FORM_ITEM_HEAD_CLASS}>
        <div className="flex items-center gap-2">
          <span className={`h-1.5 w-1.5 rounded-full ${isBag ? 'bg-violet-400' : isStone ? 'bg-sky-400' : 'bg-foreground'}`} />
          <span className="text-xs font-semibold text-foreground">{tc?.itemLabel ?? t('itemLabel')} {index + 1}</span>
          {isBag && <span className="text-xs font-medium text-violet-700 dark:text-violet-400">{t('bagsTab')}</span>}
          {isStone && <span className="text-xs font-medium text-sky-700 dark:text-sky-400">{t('stone')}</span>}
        </div>
        {totalItems > 1 && (
          <button
            type="button"
            onClick={() => onRemoveItem(index)}
            className="-mr-2 rounded-lg p-1.5 text-red-600 transition-colors hover:bg-muted dark:text-red-400"
            title="Remove item"
            aria-label="Remove item"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <div className="space-y-4 p-4">
        {/* Item picker and the broken-stock switch share one line. */}
        <div className={`grid items-end gap-4 ${showBrokenToggle ? 'sm:grid-cols-[minmax(0,1fr)_auto]' : ''}`}>
          <FormField
            control={control}
            name={`items.${index}.itemId`}
            render={({ field }) => (
              <FormItem>
                <FormLabel className={FORM_LABEL_CLASS}>{t('sku')} / {t('name')}</FormLabel>
                <FormControl>
                  <ItemSuggestCombobox
                    value={field.value ?? ''}
                    fallbackLabel={itemLabel}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    onItemSelect={(item) => {
                      setValue(`items.${index}.itemCategory`, item.unit_of_measure === 'bag' ? 'bag' : item.unit_of_measure === 'sqft' ? 'stone' : 'tile');
                      // A broken qty kept hidden from an older whole+broken line belongs to the old product.
                      if (!fromBroken) setValue(`items.${index}.loadedBrokenQty`, '');
                      if (invoice && item.hsn_code) setValue(`items.${index}.hsnCode`, item.hsn_code);
                      if (invoice) fillRate(item, sellUnit);
                    }}
                    items={allItems}
                    placeholder={t('selectItem')}
                  />
                </FormControl>
                {/* Was only in the list while picking; the quantity is typed after. */}
                {picked ? (
                  <p role="status" className={`text-xs ${checkStock && isOverStock(row, picked) ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
                    {godown ? t('inStockAt').replace('{godown}', godown.name) : t('inStock')} {itemStockSummary(picked)}{checkStock && isOverStock(row, picked) ? ` · ${t('overStock')}` : ''}
                  </p>
                ) : null}
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />
          {showBrokenToggle && (
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(fromBroken)}
              title={fromBroken
                ? (tc?.brokenStockSaleHintOn ?? t('brokenStockSaleHintOn'))
                : (tc?.brokenStockSaleHintOff ?? t('brokenStockSaleHintOff'))}
              onClick={() => {
                const next = !fromBroken;
                setValue(`items.${index}.fromBroken`, next);
                if (next) {
                  setValue(`items.${index}.loadedWholeQty`, '');
                } else {
                  setValue(`items.${index}.loadedBrokenQty`, '');
                }
              }}
              className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                fromBroken ? 'border-amber-500/60 text-amber-700 dark:text-amber-300' : 'border-input text-foreground hover:bg-muted'
              }`}
            >
              <span className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${fromBroken ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
                <span className={`inline-block h-3 w-3 rounded-full bg-white shadow-card transition-transform ${fromBroken ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
              </span>
              {tc?.brokenStockSale ?? t('brokenStockSale')}
            </button>
          )}
        </div>
        {isStone ? (
          <div className={`grid grid-cols-1 gap-4 sm:grid-cols-3`}>
            <StockFormField control={control} name={`items.${index}.qtySqft`} label={tc?.qtySqft ?? t('qtySqft')} type="number" min="0" step="0.001" placeholder="0" />
            <StockMoneyField control={control} name={`items.${index}.ratePerUnit`} label={(tc?.ratePerSqft ?? t('ratePerSqft')) + inclGst} hint={rateHint} />
            {invoice ? <InvoiceTaxFields control={control} index={index} tc={tc} /> : (
              <StockFormField control={control} name={`items.${index}.returnQtySqft`} label={tc?.retSqft ?? t('retSqft')} type="number" min="0" step="0.001" placeholder="0" disabled={!canEditReturns} />
            )}
          </div>
        ) : isBag ? (
          <div className={`grid grid-cols-1 gap-4 sm:grid-cols-3`}>
            <StockFormField control={control} name={`items.${index}.qtyBags`} label={tc?.qtyBags ?? t('qtyBags')} type="number" min="0" placeholder="0" />
            <StockMoneyField control={control} name={`items.${index}.ratePerUnit`} label={(tc?.ratePerBag ?? t('ratePerBag')) + inclGst} hint={rateHint} />
            {invoice ? <InvoiceTaxFields control={control} index={index} tc={tc} /> : (
              <StockFormField control={control} name={`items.${index}.returnQtyBags`} label={tc?.retBags ?? t('retBags')} type="number" min="0" placeholder="0" disabled={!canEditReturns} />
            )}
          </div>
        ) : (
          // Quantity, unit, rate and the two return/tax fields: five on one line
          // when the drawer is wide enough, instead of three then two.
          <div className={`grid grid-cols-1 gap-4 sm:grid-cols-3 ${invoice ? 'xl:grid-cols-4' : 'xl:grid-cols-5'}`}>
            {!fromBroken && Number(row?.loadedBrokenQty) > 0 && (
              // An older line saved with both whole and broken stock: show the broken part, never hide it.
              <StockFormField
                control={control}
                name={`items.${index}.loadedBrokenQty`}
                label={`${tc?.brokenQtySold ?? t('brokenQtySold')} (${sellUnit === 'piece' ? (tc?.piece ?? t('piece')) : (tc?.box ?? t('box'))})`}
                type="number"
                min="0"
                placeholder="0"
              />
            )}
            {fromBroken ? (
              <StockFormField
                control={control}
                name={`items.${index}.loadedBrokenQty`}
                label={`${tc?.brokenQtySold ?? t('brokenQtySold')} (${sellUnit === 'piece' ? (tc?.piece ?? t('piece')) : (tc?.box ?? t('box'))})`}
                type="number"
                min="0"
                placeholder="0"
              />
            ) : (
              <StockFormField control={control} name={`items.${index}.loadedWholeQty`} label={sellUnit === 'piece' ? (tc?.pieces ?? t('pieces')) : (tc?.boxes ?? t('boxes'))} type="number" min="0" placeholder="0" />
            )}
            <div>
              <span className={FORM_LABEL_CLASS}>{tc?.sellUnit ?? t('sellUnit')}</span>
              <div role="group" aria-label={tc?.sellUnit ?? t('sellUnit')} className="flex h-9 items-center gap-1 rounded-lg bg-muted p-1">
                {['box', 'piece'].map((u) => (
                  <button
                    key={u}
                    type="button"
                    aria-pressed={sellUnit === u}
                    onClick={() => { if (invoice && stockItem) fillRate(stockItem, u); setValue(`items.${index}.sellUnit`, u); }}
                    className={`h-7 flex-1 rounded-md px-2 text-xs transition-colors ${sellUnit === u ? 'glass-chip font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'}`}
                  >
                    {u === 'box' ? (tc?.box ?? t('box')) : (tc?.piece ?? t('piece'))}
                  </button>
                ))}
              </div>
            </div>
            <StockMoneyField control={control} name={`items.${index}.ratePerUnit`} label={(sellUnit === 'piece' ? (tc?.ratePerPiece ?? t('ratePerPiece')) : (tc?.ratePerBox ?? t('ratePerBox'))) + inclGst} hint={rateHint} />
            {invoice ? <InvoiceTaxFields control={control} index={index} tc={tc} /> : (
              <>
                <StockFormField control={control} name={`items.${index}.returnWholeQty`} label={tc?.retWhole ?? t('retWhole')} type="number" min="0" placeholder="0" disabled={!canEditReturns} />
                <StockFormField control={control} name={`items.${index}.returnBrokenQty`} label={tc?.retBrok ?? t('retBrok')} type="number" min="0" placeholder="0" disabled={!canEditReturns} />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

/**
 * "Already on a dispatch to …" while a bill number is typed. A note, never a stop: one bill can go on two trucks.
 * A Tally number waiting in To load at this godown comes back as { waiting }: that one is loaded from there.
 */
function useInvoiceUsedNote(control, editingId, t, godownId) {
  const number = String(useWatch({ control, name: 'invoiceNumber' }) || '').trim();
  const [used, setUsed] = useState(null);
  const [waiting, setWaiting] = useState(null);
  useEffect(() => {
    setUsed(null);
    setWaiting(null);
    if (number.length < 3 || editingId) return undefined;
    const controller = new AbortController();
    const get = (url) => fetch(url, { signal: controller.signal }).then((res) => (res.ok ? res.json() : {}));
    const timer = setTimeout(() => {
      get(`/api/stock/dispatches?invoiceNumber=${encodeURIComponent(number)}&pageSize=5`)
        .then(({ dispatches = [] }) => setUsed(dispatches.find((row) => Number(row.id) !== Number(editingId)) || null))
        .catch(() => {}); // offline or superseded: only a note is missed
      if (godownId) {
        get(`/api/stock/to-load?number=${encodeURIComponent(number)}&locationId=${godownId}`)
          .then(({ item }) => setWaiting(item || null))
          .catch(() => {});
      }
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [number, editingId, godownId]);
  return { note: used ? t('invoiceUsed').replace('{customer}', used.customer_name || used.shipment_number) : null, waiting };
}

export function DispatchFormContent({
  form,
  itemsFieldArray,
  attachments,
  setAttachment,
  onSubmit,
  onInvalid,
  submitting,
  notice,
  activeItems,
  allItems,
  suggestions,
  onAddItem,
  t,
  tc,
  language,
  userRole,
  editingId,
  load = null,
  onOpenToLoad,
  tallyBills = false, // bills come from Tally: the number and date asked for are Tally's, not the app's HM/ ones
}) {
  const resolvedItems = useMemo(() => allItems || activeItems || [], [allItems, activeItems]);
  // Blank = this person's own godown, the one the server picks too.
  const godownId = useWatch({ control: form.control, name: 'sourceLocationId' });
  const approved = useWatch({ control: form.control, name: 'approved' });
  const godown = (suggestions?.godowns || []).find((g) => String(g.id) === String(godownId || suggestions?.myGodownId)) || null;
  const { note: invoiceUsed, waiting: toLoadWaiting } = useInvoiceUsedNote(form.control, editingId, t, godown?.id);
  // Loading a Tally invoice: number, date and godown are Tally's; the salesperson too, unless an approver changes it.
  const sellerLocked = Boolean(load) && !['admin', 'manager'].includes(userRole) && Boolean(form.getValues('salespersonUserId'));
  // A new dispatch starts at the person's own godown (Adhar Khera for most) and
  // follows the items to another godown only when one of them is not there,
  // until someone picks a godown by hand.
  const lines = useWatch({ control: form.control, name: 'items' });
  const lineIds = (lines || []).map((line) => line?.itemId).filter(Boolean).join(',');
  const pickedByHand = useRef(false);
  useEffect(() => {
    const godowns = suggestions?.godowns || [];
    if (!lineIds) pickedByHand.current = false;
    if (editingId || approved || pickedByHand.current || godowns.length < 2 || !lineIds) return;
    const items = lineIds.split(',').map((id) => resolvedItems.find((item) => String(item.id) === id)).filter(Boolean);
    const pick = pickGodown(Number(suggestions.myGodownId), godowns.map((g) => Number(g.id)), items);
    if (String(pick) !== String(form.getValues('sourceLocationId') || suggestions.myGodownId)) form.setValue('sourceLocationId', String(pick));
  }, [lineIds, editingId, approved, suggestions, resolvedItems, form]);
  const salespersonOptions = useMemo(() => {
    const people = Array.isArray(suggestions?.salespersons) ? suggestions.salespersons : [];
    return people.map((person) => ({
      id: String(person.id),
      name: String(person.name || ''),
      label: person.divisionNames
        ? `${person.name} (${person.divisionNames})`
        : String(person.name || ''),
    }));
  }, [suggestions?.salespersons]);

  const salespersonLabelMap = useMemo(
    () => new Map(salespersonOptions.map((option) => [option.label, option])),
    [salespersonOptions]
  );
  const salespersonUniqueNameMap = useMemo(() => {
    const counts = new Map();
    for (const option of salespersonOptions) {
      counts.set(option.name, (counts.get(option.name) || 0) + 1);
    }
    const unique = new Map();
    for (const option of salespersonOptions) {
      if ((counts.get(option.name) || 0) === 1) {
        unique.set(option.name, option);
      }
    }
    return unique;
  }, [salespersonOptions]);

  return (
    <Form {...form}>
      <form className="mt-6" onSubmit={form.handleSubmit(onSubmit, onInvalid)}>
        <fieldset disabled={submitting || notice?.type === 'loading'} className="m-0 min-w-0 space-y-6 border-0 p-0">
        {load ? <LoadBanner load={load} tc={tc} /> : null}
        {toLoadWaiting && onOpenToLoad ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/50 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
            <span>{tc.toLoadWaitingNumber.replace('{number}', toLoadWaiting.invoice_number)}</span>
            <button
              type="button"
              onClick={() => onOpenToLoad({ id: toLoadWaiting.id }, { truck: form.getValues('truckLicensePlate'), driver: form.getValues('driverName') })}
              className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted"
            >
              {tc.toLoadOpenIt}
            </button>
          </div>
        ) : null}
        <section className={FORM_SECTION_CLASS}>
          <FormSectionTitle icon={Send} title={tc.dispatchBasics} description={tc.dispatchBasicsDesc} />
          {/* Who and by whom, then the invoice and its photo: two full rows of three. */}
          <div className={FORM_GRID_CLASS}>
            <CustomerPhoneNameFields form={form} phoneLabel={`${tc.customerPhone} (${t('optional')})`} nameLabel={t('customer')} autoFocus={!load} />
            <fieldset disabled={sellerLocked} className="m-0 min-w-0 border-0 p-0">
              <SuggestComboboxField
                control={form.control}
                name="salespersonName"
                label={t('salesperson')}
                placeholder="Salesperson..."
                options={salespersonOptions.map((option) => option.label)}
                onChangeExtra={(value) => {
                  const exact = salespersonLabelMap.get(value) || salespersonUniqueNameMap.get(value) || null;
                  if (exact) {
                    form.setValue('salespersonName', exact.name, { shouldDirty: true, shouldValidate: true });
                    form.setValue('salespersonUserId', exact.id, { shouldDirty: true, shouldValidate: true });
                    return;
                  }
                  form.setValue('salespersonUserId', '', { shouldDirty: true, shouldValidate: true });
                }}
              />
              <FormField
                control={form.control}
                name="salespersonUserId"
                render={() => (
                  <FormItem>
                    <FormMessage className="text-xs" />
                  </FormItem>
                )}
              />
            </fieldset>
            <StockFormField control={form.control} name="invoiceNumber" label={t(tallyBills ? 'tallyInvoiceNo' : 'invoiceNo')} placeholder="INV-..." invoiceChars hint={invoiceUsed} disabled={Boolean(load)} />
            {load ? (
              <div>
                <span className={FORM_LABEL_CLASS}>{tc.invoiceDate}</span>
                <p className={`${FORM_INPUT_CLASS} opacity-70`}>{load.tally?.date ? new Date(`${load.tally.date}T00:00:00`).toLocaleDateString(tc.dateLocale, { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}</p>
              </div>
            ) : (
              <StockDateField control={form.control} name="dispatchDate" label={tallyBills ? tc.tallyInvoiceDate : tc.invoiceDate} placeholder={tallyBills ? tc.tallyInvoiceDate : tc.invoiceDate} />
            )}
            <AttachmentField label={tc.salesInvoicePhoto} file={attachments.salesInvoice} onChange={(file) => setAttachment('salesInvoice', file)} hint={tc.salesInvoiceHint} tc={tc} />
            <GodownSelect
              godowns={suggestions?.godowns}
              value={godown?.id ?? ''}
              onChange={(value) => {
                pickedByHand.current = true;
                form.setValue('sourceLocationId', value, { shouldDirty: true });
              }}
              label={t('fromGodown')}
              // Approved: the goods have left that godown; returns go back to it. A Tally invoice loads where Tally says.
              disabled={Boolean(approved) || Boolean(load)}
            />
          </div>
        </section>
        <section className={FORM_SECTION_CLASS}>
          <FormSectionTitle icon={Truck} title={tc.transportAndVehicle} />
          {/* The gate pass goes with the lorry leaving the gate. */}
          <div className={FORM_GRID_CLASS}>
            <StockFormField control={form.control} name="truckLicensePlate" label={t('truck')} placeholder="RJ 14 XY 0000" list="sg-dispatchTruck" />
            <StockFormField control={form.control} name="driverName" label={t('driver')} placeholder="Driver Name..." list="sg-dispatchDriver" />
            {['dispatchTruck', 'dispatchDriver'].map((key) => (
              <datalist key={key} id={`sg-${key}`}>
                {(suggestions?.[key] || []).map((value) => <option key={value} value={value} />)}
              </datalist>
            ))}
            <AttachmentField label={tc.gatepassPhoto} file={attachments.gatepass} onChange={(file) => setAttachment('gatepass', file)} accept="image/*" hint={tc.gatepassHint} tc={tc} />
          </div>
        </section>
        <section className={FORM_SECTION_CLASS}>
          <FormSectionTitle icon={Package} title={t('items')} />
          <div className="mt-4 space-y-4">
            {load ? itemsFieldArray.fields.map((fieldRow, index) => (
              <LoadLineRow key={fieldRow.id} index={index} info={load.lines[index] || { billed: 0, left: 0 }} allItems={resolvedItems} godown={godown} tc={tc} />
            )) : itemsFieldArray.fields.map((fieldRow, index) => (
              <DispatchItemRow
                key={fieldRow.id}
                index={index}
                fieldRow={fieldRow}
                control={form.control}
                allItems={resolvedItems}
                t={t}
                tc={tc}
                language={language}
                userRole={userRole}
                // A saved dispatch's own goods are already out of the count.
                checkStock={!editingId}
                godown={godown}
                totalItems={itemsFieldArray.fields.length}
                onRemoveItem={(i) => itemsFieldArray.remove(i)}
              />
            ))}
          </div>
          {load ? null : <button
            type="button"
            onClick={onAddItem}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-muted px-4 py-2 text-[13px] font-semibold text-foreground transition hover:bg-border active:scale-[0.96] [&>svg]:text-brand-primary"
          >
            <Plus className="h-3.5 w-3.5" />
            {t('addItem')}
          </button>}
          {load ? <ElsewhereNote lines={load.tally?.elsewhere} tc={tc} /> : null}
        </section>
        <section className={FORM_SECTION_CLASS}>
          <FormField
            control={form.control}
            name="notes"
            render={({ field }) => (
              <FormItem>
                <FormLabel className={FORM_LABEL_CLASS}>{t('notes')} ({t('optional')})</FormLabel>
                <FormControl>
                  <Textarea {...field} value={field.value ?? ''} className={FORM_INPUT_CLASS} rows={3} />
                </FormControl>
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />
        </section>
        </fieldset>
        {load ? (
          <LoadBar lines={load.rows} submitting={submitting} disabled={submitting || notice?.type === 'loading'} tc={tc} />
        ) : <div className={FORM_FOOTER_CLASS}>
          <button
            type="submit"
            disabled={submitting || notice?.type === 'loading'}
            className={`${SUBMIT_BUTTON_CLASS} sm:w-auto sm:min-w-48`}
          >
            <Send className="h-5 w-5" />
            {submitting ? tc.submitting : t('submitDispatch')}
            <SaveKey />
          </button>
        </div>}
      </form>
    </Form>
  );
}
