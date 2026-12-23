'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { Package, Send, Truck } from 'lucide-react';
import { unitRate } from '@/lib/price-list.mjs';
import { isOverStock } from '@/lib/stock-piece-balance';
import { atGodown, pickGodown } from '@/lib/location-stock.mjs';
import { FormControl, FormField, FormMessage } from '@/components/ui/form';
import {
  AttachmentField,
  CustomerPhoneNameFields,
  Field,
  GodownSelect,
  ItemSuggestCombobox,
  itemStockSummary,
  StockDateField,
  StockFormField,
  StockMoneyField,
  SuggestComboboxField,
} from './stock-form-fields';
import { FormFooter, FormSection, ItemCard, ItemLines, NotesFold, StockForm, useRowRemoval } from './form-parts';
import { FORM_INPUT_CLASS, FORM_LABEL_CLASS, FORM_PAIRS_CLASS, segmentClass } from '../lib/stock-utils';
import { Segments } from './tab-track';
import { ElsewhereNote, LoadBanner, LoadBar, LoadLineRow, qtyText } from './to-load';
import { ListSkeleton } from '@/components/ui/skeleton';
import { formatDay } from '@/lib/dates.mjs';
import { saleLine } from '@/lib/form-lines.mjs';

/** A sale line's folded summary. Dispatch and estimate lines are the same rows. */
export function saleSummary(row, item, tc, options) {
  const { totals, amount, done } = saleLine(row, options);
  return { title: item?.name || row?.itemLabel, detail: qtyText(totals, { ...tc, bagsTab: item?.unit_label || tc.bagsTab }), amount, done };
}

// On an invoice a line carries its HSN where a dispatch carries returns. The
// GST rate rides along hidden (18% unless the saved line had another): rates
// are typed GST-inclusive, so the shop never picks it.
function InvoiceTaxFields({ control, index, tc }) {
  return (
    <StockFormField control={control} name={`items.${index}.hsnCode`} label={tc?.hsnCode ?? 'HSN'} inputMode="numeric" digitsOnly maxLength={8} placeholder="690721" half />
  );
}

// `invoice`: the same row on the estimate form — no broken-stock toggle (broken
// pieces are never billed) and no returns; HSN and GST % instead.
export const DispatchItemRow = memo(function DispatchItemRow({ index, control, allItems, t, tc, userRole, onRemove, lastRates, invoice = false, checkStock = true, godown = null }) {
  const { watch, setValue, getValues } = useFormContext();
  const row = watch(`items.${index}`);
  // Returns only mean something once the goods have left (approval issues the
  // stock): until then the boxes are not there, unless a line already has some.
  const canEditReturns = ['admin', 'manager'].includes(userRole) && Boolean(watch('approved'));
  const showReturns = !invoice && (canEditReturns || ['returnWholeQty', 'returnBrokenQty', 'returnQtyBags', 'returnQtySqft'].some((key) => Number(row?.[key]) > 0));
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
  const rateHint = last ? `${tc?.lastPaid ?? t('lastPaid')} ₹${last.rate.toLocaleString('en-IN')} / ${last.unit} · ${formatDay(last.soldOn)}` : undefined;
  const inclGst = invoice ? ` (${tc?.inclGst ?? t('inclGst')})` : '';

  return (
    <ItemCard
      title={`${t('itemLabel')} ${index + 1}`}
      tag={isBag ? t('bagsTab') : isStone ? t('stone') : null}
      tagClass={isBag ? 'text-violet-700 dark:text-violet-400' : 'text-sky-700 dark:text-sky-400'}
      onRemove={onRemove}
      removeLabel={t('removeItem')}
    >
        {/* Item picker and the broken-stock switch share one line. */}
        <div className={`grid items-start gap-4 ${showBrokenToggle ? 'sm:grid-cols-[minmax(0,1fr)_auto]' : ''}`}>
          <Field
            control={control}
            name={`items.${index}.itemId`}
            label={`${t('sku')} / ${t('name')}`}
            // Was only in the list while picking; the quantity is typed after.
            {...(picked ? { [checkStock && isOverStock(row, picked) ? 'warn' : 'hint']: `${godown ? t('inStockAt').replace('{godown}', godown.name) : t('inStock')} ${itemStockSummary(picked)}${checkStock && isOverStock(row, picked) ? ` · ${t('overStock')}` : ''}` } : {})}
          >
            {(field) => (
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
            )}
          </Field>
          {showBrokenToggle && (
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(fromBroken)}
              title={fromBroken
                ? t('brokenStockSaleHintOn')
                : t('brokenStockSaleHintOff')}
              onClick={() => {
                const next = !fromBroken;
                setValue(`items.${index}.fromBroken`, next);
                if (next) {
                  setValue(`items.${index}.loadedWholeQty`, '');
                } else {
                  setValue(`items.${index}.loadedBrokenQty`, '');
                }
              }}
              className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-semibold transition-colors max-sm:h-11 sm:mt-6 ${
                fromBroken ? 'border-amber-500/60 text-amber-700 dark:text-amber-300' : 'border-input text-foreground hover:bg-muted'
              }`}
            >
              <span className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${fromBroken ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
                <span className={`inline-block h-3 w-3 rounded-full bg-white shadow-card transition-transform ${fromBroken ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
              </span>
              {t('brokenStockSale')}
            </button>
          )}
        </div>
        <div className={`grid grid-cols-2 items-start gap-4 sm:grid-cols-3 ${invoice ? 'xl:grid-cols-4' : showReturns && !isBag && !isStone ? 'xl:grid-cols-5' : ''} ${FORM_PAIRS_CLASS}`}>
          {isStone ? (
            <>
              <StockFormField control={control} name={`items.${index}.qtySqft`} label={t('qtySqft')} type="number" min="0" step="0.001" placeholder="0" half />
              <StockMoneyField control={control} name={`items.${index}.ratePerUnit`} label={t('ratePerSqft') + inclGst} hint={rateHint} half />
              {showReturns ? <StockFormField control={control} name={`items.${index}.returnQtySqft`} label={t('retSqft')} type="number" min="0" step="0.001" placeholder="0" disabled={!canEditReturns} half /> : null}
            </>
          ) : isBag ? (
            <>
              <StockFormField control={control} name={`items.${index}.qtyBags`} label={t('qtyBags')} type="number" min="0" placeholder="0" half />
              <StockMoneyField control={control} name={`items.${index}.ratePerUnit`} label={t('ratePerBag') + inclGst} hint={rateHint} half />
              {showReturns ? <StockFormField control={control} name={`items.${index}.returnQtyBags`} label={t('retBags')} type="number" min="0" placeholder="0" disabled={!canEditReturns} half /> : null}
            </>
          ) : (
            <>
              {/* An older line saved with both whole and broken stock: show the broken part, never hide it. */}
              {fromBroken || Number(row?.loadedBrokenQty) > 0 ? (
                <StockFormField control={control} name={`items.${index}.loadedBrokenQty`} label={`${t('brokenQtySold')} (${sellUnit === 'piece' ? t('piece') : t('box')})`} type="number" min="0" placeholder="0" half />
              ) : null}
              {fromBroken ? null : (
                <StockFormField control={control} name={`items.${index}.loadedWholeQty`} label={sellUnit === 'piece' ? t('pieces') : t('boxes')} type="number" min="0" placeholder="0" half />
              )}
              <div className="half">
                <span className={FORM_LABEL_CLASS}>{t('sellUnit')}</span>
                <Segments aria-label={t('sellUnit')}>
                  {['box', 'piece'].map((u) => (
                    <button
                      key={u}
                      type="button"
                      aria-pressed={sellUnit === u}
                      onClick={() => { if (invoice && stockItem) fillRate(stockItem, u); setValue(`items.${index}.sellUnit`, u); }}
                      className={segmentClass(sellUnit === u)}
                    >
                      {t(u)}
                    </button>
                  ))}
                </Segments>
              </div>
              <StockMoneyField control={control} name={`items.${index}.ratePerUnit`} label={t(sellUnit === 'piece' ? 'ratePerPiece' : 'ratePerBox') + inclGst} hint={rateHint} half />
              {showReturns ? (
                <>
                  <StockFormField control={control} name={`items.${index}.returnWholeQty`} label={t('retWhole')} type="number" min="0" placeholder="0" disabled={!canEditReturns} half />
                  <StockFormField control={control} name={`items.${index}.returnBrokenQty`} label={t('retBrok')} type="number" min="0" placeholder="0" disabled={!canEditReturns} half />
                </>
              ) : null}
            </>
          )}
          {invoice ? <InvoiceTaxFields control={control} index={index} tc={tc} /> : null}
        </div>
    </ItemCard>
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
  allItems,
  suggestions,
  onAddItem,
  t,
  tc,
  userRole,
  editingId,
  load = null,
  onOpenToLoad,
  tallyBills = false, // bills come from Tally: the number and date asked for are Tally's, not the app's HM/ ones
}) {
  // No products yet: who, which invoice and which truck can be typed; the lines wait.
  const waiting = !allItems;
  const resolvedItems = useMemo(() => allItems || [], [allItems]);
  const byId = useMemo(() => new Map(resolvedItems.map((item) => [String(item.id), item])), [resolvedItems]);
  const { removing, removeRow } = useRowRemoval({ items: itemsFieldArray });
  const busy = submitting || notice?.type === 'loading';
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
    <StockForm
      form={form}
      onSubmit={onSubmit}
      onInvalid={onInvalid}
      busy={busy}
      blocked={waiting || removing}
      footer={load
        ? <LoadBar lines={load.rows} submitting={submitting} disabled={busy || waiting} tc={tc} />
        : <FormFooter icon={Send} label={submitting ? tc.submitting : waiting ? tc.loadingProducts : t('submitDispatch')} disabled={busy || waiting || removing} />}
    >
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
      {/* Who and by whom, then the invoice and its photo. */}
      <FormSection icon={Send} title={tc.dispatchBasics}>
        <CustomerPhoneNameFields form={form} phoneLabel={`${tc.customerPhone} (${t('optional')})`} nameLabel={t('customer')} autoFocus={!load} />
        {/* The name typed has to be matched to a person, so it waits for the list of them. */}
        <fieldset disabled={sellerLocked || !suggestions?.salespersons} className="m-0 min-w-0 border-0 p-0">
          <SuggestComboboxField
            control={form.control}
            name="salespersonName"
            label={t('salesperson')}
            options={salespersonOptions.map((option) => option.label)}
            onChangeExtra={(value) => {
              const exact = salespersonLabelMap.get(value) || salespersonUniqueNameMap.get(value) || null;
              if (exact) form.setValue('salespersonName', exact.name, { shouldDirty: true, shouldValidate: true });
              form.setValue('salespersonUserId', exact?.id || '', { shouldDirty: true, shouldValidate: true });
            }}
          />
          <FormField control={form.control} name="salespersonUserId" render={() => <FormMessage className="mt-2 text-xs" />} />
        </fieldset>
        <StockFormField control={form.control} name="invoiceNumber" label={t(tallyBills ? 'tallyInvoiceNo' : 'invoiceNo')} invoiceChars warn={invoiceUsed} disabled={Boolean(load)} half />
        {load ? (
          <div className="half">
            <span className={FORM_LABEL_CLASS}>{tc.invoiceDate}</span>
            <p className={`${FORM_INPUT_CLASS} opacity-70`}>{formatDay(load.tally?.date) || '—'}</p>
          </div>
        ) : (
          <StockDateField control={form.control} name="dispatchDate" label={tallyBills ? tc.tallyInvoiceDate : tc.invoiceDate} half />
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
      </FormSection>
      {/* The gate pass goes with the lorry leaving the gate. */}
      <FormSection icon={Truck} title={tc.transportAndVehicle}>
        <StockFormField control={form.control} name="truckLicensePlate" label={t('truck')} placeholder="RJ 14 XY 0000" list="sg-dispatchTruck" half />
        <StockFormField control={form.control} name="driverName" label={t('driver')} list="sg-dispatchDriver" half />
        <AttachmentField label={tc.gatepassPhoto} file={attachments.gatepass} onChange={(file) => setAttachment('gatepass', file)} accept="image/*" hint={tc.gatepassHint} tc={tc} />
      </FormSection>
      {['dispatchTruck', 'dispatchDriver'].map((key) => (
        <datalist key={key} id={`sg-${key}`}>
          {(suggestions?.[key] || []).map((value) => <option key={value} value={value} />)}
        </datalist>
      ))}
      <FormSection icon={Package} title={t('items')} grid={false}>
        {load ? (waiting ? <ListSkeleton rows={2} /> : (
          <div className="space-y-4">
            {itemsFieldArray.fields.map((fieldRow, index) => (
              <LoadLineRow key={fieldRow.id} index={index} info={load.lines[index] || { billed: 0, left: 0 }} allItems={resolvedItems} godown={godown} tc={tc} />
            ))}
            <ElsewhereNote lines={load.tally?.elsewhere} tc={tc} />
          </div>
        )) : (
          <ItemLines
            form={form}
            array={itemsFieldArray}
            removeRow={removeRow}
            waiting={waiting}
            onAdd={onAddItem}
            addLabel={t('addItem')}
            lineLabel={t('itemLabel')}
            removeLabel={t('removeItem')}
            summary={(row) => {
              const item = byId.get(String(row?.itemId));
              const line = saleSummary(row, item, tc);
              // Returns are typed on an approved dispatch, and too much is worth seeing: those lines stay open.
              const stock = godown ? atGodown(item, godown.id) : item;
              return { ...line, done: line.done && !approved && !(!editingId && stock && isOverStock(row, stock)) };
            }}
            renderRow={(index, fieldRow, onRemove) => (
              <DispatchItemRow
                index={index}
                control={form.control}
                allItems={resolvedItems}
                t={t}
                tc={tc}
                userRole={userRole}
                // A saved dispatch's own goods are already out of the count.
                checkStock={!editingId}
                godown={godown}
                onRemove={onRemove}
              />
            )}
          />
        )}
      </FormSection>
      <NotesFold form={form} label={`${t('notes')} (${t('optional')})`} title={t('notes')} />
    </StockForm>
  );
}
