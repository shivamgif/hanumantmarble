'use client';

import { Flower } from '@/components/ui/flower';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFieldArray, useWatch } from 'react-hook-form';
import { Check, FileText, MapPin, Package, Send, Truck, Wallet, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { FormControl } from '@/components/ui/form';
import { CARTAGE_SAC, computeInvoiceTotals, exclusiveRate, GST_STATES, ID_PROOF_ADVANCE, saleGstRate } from '@/lib/gst-invoice.mjs';
import { customerFill } from '@/lib/customer-fill.mjs';
import { followUpText, useInvoiceText } from './invoice-document';
import { CustomerPhoneNameFields, Field, SelectFormField, StockDateField, StockFormField, StockMoneyField, SuggestComboboxField, TextareaFormField } from './stock-form-fields';
import { AddRowButton, FormFold, FormFooter, FormSection, ItemLines, NotesFold, StockForm, useRowRemoval } from './form-parts';
import { DispatchItemRow, saleSummary } from './dispatch-form';
import { FORM_GRID_CLASS, FORM_INPUT_CLASS, FORM_LABEL_CLASS, FORM_PAIRS_CLASS, FORM_SECTION_CLASS, SUBMIT_SECONDARY_CLASS } from '../lib/stock-utils';

// Lives with the document so the public invoice page loads without this form.
export { followUpText, useInvoiceText };

/** Displayed status: how much has left is worked out from the live dispatches. */
export function invoiceStatus(invoice) {
  if (invoice.status !== 'approved') return invoice.status;
  return invoice.fully_sent ? 'dispatched' : invoice.dispatch_id ? 'part_sent' : 'approved';
}

export const formatRupees = (value) =>
  `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Printed as typed, like Tally's ledger names, so kept in English.
const CHARGE_NAMES = ['Cartage', 'Loading', 'Unloading'];
const newCharge = () => ({ label: 'Cartage', sacCode: CARTAGE_SAC, amount: '', gstRate: '18' });
// Rates and charges are typed with GST in; the preview converts them as the server will.
/** A form charge row as an invoice line, for the totals preview (the server builds the stored one). */
const chargeLine = (row) => ({ itemCategory: 'charge', ratePerUnit: exclusiveRate(row.amount, row.gstRate || 18), gstRate: row.gstRate });
const ADVANCE_MODES = ['cash', 'upi', 'bank', 'cheque'];

// null = not asked yet; the server says whether a Google key is configured,
// and turns it false for the day once the daily budget is spent.
let placesEnabled = null;
// Same text, same answer: retyping or backspacing costs nothing.
const placesCache = new Map();
// One address search may make this many calls before asking for typing instead.
const SEARCHES_PER_ADDRESS = 12;

/**
 * "Search on Google Maps" above an address box. Picking a suggestion fills the
 * address and whichever of city / PIN / state the caller maps. Hidden when the
 * server has no Google key. One session token per search-and-pick, so Google
 * bills it as one lookup.
 */
function AddressSearch({ label, onPick }) {
  const [enabled, setEnabled] = useState(placesEnabled);
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [limitNote, setLimitNote] = useState('');
  const session = useRef('');
  const calls = useRef(0);

  useEffect(() => {
    if (placesEnabled !== null) return;
    fetch('/api/stock/places').then((res) => res.json()).then((json) => {
      placesEnabled = Boolean(json.enabled);
      setEnabled(placesEnabled);
    }).catch(() => setEnabled(false));
  }, []);

  useEffect(() => {
    const text = query.trim().toLowerCase();
    if (!enabled || text.length < 5) { setSuggestions([]); return undefined; }
    if (placesCache.has(text)) { setSuggestions(placesCache.get(text)); return undefined; }
    if (calls.current >= SEARCHES_PER_ADDRESS) { setLimitNote('Pick a suggestion or type the rest by hand.'); return undefined; }
    session.current ||= crypto.randomUUID();
    // Asks only once typing pauses: a whole address usually costs 3–6 calls.
    const timer = setTimeout(() => {
      calls.current += 1;
      fetch(`/api/stock/places?${new URLSearchParams({ q: text, session: session.current })}`)
        .then(async (res) => {
          const json = await res.json();
          if (json.limited) { placesEnabled = false; setLimitNote(json.error); setSuggestions([]); return; }
          placesCache.set(text, json.suggestions || []);
          setSuggestions(json.suggestions || []);
        })
        .catch(() => setSuggestions([]));
    }, 500);
    return () => clearTimeout(timer);
  }, [enabled, query]);

  if (!enabled && !limitNote) return null;
  const pick = async (placeId) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/stock/places?${new URLSearchParams({ placeId, session: session.current })}`);
      if (res.ok) onPick(await res.json());
    } finally {
      session.current = '';
      calls.current = 0;
      if (placesEnabled !== false) setLimitNote('');
      setQuery('');
      setSuggestions([]);
      setBusy(false);
    }
  };

  return (
    <div className="relative col-span-full">
      <span className={FORM_LABEL_CLASS}>{label}</span>
      <div className="relative">
        <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
          disabled={busy || placesEnabled === false}
          placeholder="Gomti Nagar, Hazratganj, shop or landmark…"
          className={`${FORM_INPUT_CLASS} pl-9`}
          autoComplete="off"
          role="combobox"
          aria-expanded={suggestions.length > 0}
        />
      </div>
      {limitNote ? <p className="mt-1 text-xs text-amber-600">{limitNote}</p> : null}
      {suggestions.length ? (
        <ul role="listbox" className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-border bg-popover text-sm shadow-lg">
          {suggestions.map((s) => (
            <li key={s.placeId} role="option" aria-selected="false">
              <button type="button" onClick={() => pick(s.placeId)} className="w-full px-3 py-2 text-left hover:bg-muted">{s.text}</button>
            </li>
          ))}
          <li className="px-3 py-1 text-right text-xs text-muted-foreground">Powered by Google</li>
        </ul>
      ) : null}
    </div>
  );
}

/**
 * The seller's estimate. Item rows are the dispatch form's rows in invoice mode
 * (HSN + GST % instead of returns), so an approved invoice prefills a dispatch
 * as-is. Totals here are a preview; the server recomputes them on save and again
 * on approval. Editing (an approver's review) passes `submitLabel`, and
 * `onSubmitAndApprove` when they may approve it in the same step.
 */
export function InvoiceFormContent({
  form,
  itemsFieldArray,
  onSubmit,
  onSubmitAndApprove,
  submitLabel,
  submitting,
  notice,
  allItems, // null while the products are on their way: the customer and address can be typed meanwhile
  itemsError,
  onRetryItems,
  suggestions,
  branches,
  canPickSeller,
  onAddItem,
  t,
  td,
  userRole,
}) {
  const words = { boxes: td('boxes'), pieces: td('pieces'), bagsTab: td('bagsTab'), brokenShort: td('brokenShort') };
  const [items, charges, locationId, billToStateCode, advanceAmount, customerId] = useWatch({ control: form.control, name: ['items', 'charges', 'locationId', 'billToStateCode', 'advanceAmount', 'customerId'] });
  const chargesFieldArray = useFieldArray({ control: form.control, name: 'charges' });
  // Phones start with who and what; these fields open on a press, or when one needs fixing.
  const [moreOpen, setMoreOpen] = useState(false);
  const { errors } = form.formState;
  const detailsOpen = moreOpen || Boolean(errors.billToStateCode || errors.billToGstin || errors.referredByPhone);
  // Billing address = delivery address (the default): kept in step as the
  // delivery address is typed or picked, so the billing boxes stay hidden.
  const [sameAddress, shipToAddress, shipToPincode] = useWatch({ control: form.control, name: ['sameAddress', 'shipToAddress', 'shipToPincode'] });
  useEffect(() => {
    if (!sameAddress) return;
    const opts = { shouldValidate: form.formState.isSubmitted };
    form.setValue('billToAddress', shipToAddress ?? '', opts);
    form.setValue('billToPincode', shipToPincode ?? '', opts);
  }, [form, sameAddress, shipToAddress, shipToPincode]);
  const branch = branches.find((option) => String(option.id) === String(locationId));
  const sellerState = branch?.stateCode;

  // Picking a saved customer brings their GSTIN and address from their last
  // invoice. `autofill` rides in the form, so it survives a draft: which
  // customer was filled in, and with what.
  const [filledFromLast, setFilledFromLast] = useState(false);
  const [lastRates, setLastRates] = useState({}); // item id → what this customer last paid
  useEffect(() => {
    const id = String(customerId || '');
    if (id === (form.getValues('autofill')?.for || '')) return undefined;
    const fill = (details) => {
      const next = customerFill({
        current: form.getValues(),
        defaults: { billToStateCode: branch?.stateCode, billToCity: branch?.city },
        filled: form.getValues('autofill')?.values,
        details,
      });
      for (const [name, value] of Object.entries(next)) {
        form.setValue(name, value, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
      }
      form.setValue('autofill', { for: id, values: next });
      setFilledFromLast(Boolean(details && next.shipToAddress));
    };
    fill(null); // the previous customer's details go at once, before the new ones arrive
    setLastRates({});
    if (!id) return undefined;
    const controller = new AbortController();
    fetch(`/api/stock/form-suggestions?customerId=${id}`, { cache: 'no-store', signal: controller.signal })
      .then((res) => (res.ok ? res.json() : {}))
      .then(({ billing, lastRates: rates }) => { setLastRates(rates || {}); if (billing) fill(billing); })
      .catch(() => {}); // offline or superseded: the boxes stay typeable
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of customer refills
  }, [customerId, form]);
  // Each item's GST comes from its purchase bill, as the server will apply it.
  const gstById = useMemo(() => new Map((allItems || []).map((item) => [String(item.id), saleGstRate(item.purchase_gst)])), [allItems]);
  const totals = useMemo(
    // Without the products their GST rates are not known, so no total yet.
    () => (allItems && sellerState && billToStateCode
      ? computeInvoiceTotals([
        ...(items || []).map((row) => {
          const gstRate = gstById.get(String(row.itemId)) ?? 18;
          return { ...row, gstRate, ratePerUnit: exclusiveRate(row.ratePerUnit, gstRate) };
        }),
        ...(charges || []).map(chargeLine),
      ], sellerState, billToStateCode)
      : null),
    [allItems, items, charges, sellerState, billToStateCode, gstById]
  );

  const waiting = !allItems;
  const byId = useMemo(() => new Map((allItems || []).map((item) => [String(item.id), item])), [allItems]);
  const { removing, removeRow } = useRowRemoval({ items: itemsFieldArray, charges: chargesFieldArray });
  const blocked = waiting || removing;

  const salespersonOptions = useMemo(() => {
    const people = Array.isArray(suggestions?.salespersons) ? suggestions.salespersons : [];
    return people.map((person) => ({ id: String(person.id), name: String(person.name || ''), home: person.defaultLocationId }));
  }, [suggestions?.salespersons]);

  return (
    <StockForm
      form={form}
      onSubmit={onSubmit}
      busy={submitting}
      blocked={blocked}
      // Stays at the bottom of the form with the running total, so neither needs a scroll to the end.
      footer={(
        <FormFooter icon={submitting || waiting ? Flower : Send} label={submitting ? t('submitting') : waiting ? td('loadingProducts') : submitLabel || t('submitEstimate')} disabled={submitting || blocked}>
          {totals ? (
            <p className="mr-auto text-sm tabular-nums text-muted-foreground max-sm:flex max-sm:w-full max-sm:items-baseline max-sm:justify-between">
              {t('grandTotal')} <b className="text-base font-semibold text-foreground">{formatRupees(totals.grandTotal)}</b>
            </p>
          ) : null}
          {onSubmitAndApprove ? (
            <button type="button" disabled={submitting || blocked} onClick={form.handleSubmit(onSubmitAndApprove)} className={`${SUBMIT_SECONDARY_CLASS} sm:w-auto`}>
              <Check aria-hidden="true" /> {t('saveAndApprove')}
            </button>
          ) : null}
        </FormFooter>
      )}
    >
      <FormSection icon={FileText} title={t('customerDetails')} description={t('branchHint')}>
        <CustomerPhoneNameFields form={form} phoneLabel={t('phone')} nameLabel={t('customer')} />
        <SelectFormField control={form.control} name="locationId" label={t('branch')} placeholder={t('selectBranch')}>
          {branches.map((branch) => (
            <option key={branch.id} value={String(branch.id)}>{branch.name}</option>
          ))}
        </SelectFormField>
        {canPickSeller ? (
          <SuggestComboboxField
            control={form.control}
            name="salespersonName"
            label={t('salesperson')}
            // The name typed has to be matched to a person, so it waits for the list of them.
            disabled={!suggestions?.salespersons}
            options={salespersonOptions.map((option) => option.name)}
            onChangeExtra={(value) => {
              const match = salespersonOptions.find((option) => option.name === value);
              form.setValue('salespersonUserId', match ? match.id : '', { shouldDirty: true });
              // Raising it for someone else: their home branch, when it sells.
              if (match?.home && branches.some((branch) => Number(branch.id) === Number(match.home))) {
                form.setValue('locationId', String(match.home), { shouldDirty: true });
              }
            }}
          />
        ) : null}
        <button type="button" onClick={() => setMoreOpen(!detailsOpen)} aria-expanded={detailsOpen} className="min-h-11 text-left text-sm font-semibold text-brand-primary sm:hidden">
          {t(detailsOpen ? 'fewerDetails' : 'moreDetails')}
        </button>
        <div className={`${detailsOpen ? 'contents' : 'hidden sm:contents'} ${FORM_PAIRS_CLASS}`}>
          <SelectFormField control={form.control} name="billToStateCode" label={t('billToState')} placeholder={t('billToState')}>
            {Object.entries(GST_STATES).map(([code, name]) => (
              <option key={code} value={code}>{code} · {name}</option>
            ))}
          </SelectFormField>
          <StockFormField control={form.control} name="billToGstin" label={`${t('billToGstin')} (${td('optional')})`} maxLength={15} autoCapitalize="characters" />
          <SuggestComboboxField
            control={form.control}
            name="referredByName"
            label={t('referredBy')}
            placeholder={t('referredByPlaceholder')}
            options={suggestions?.referredByName || []}
          />
          <StockFormField control={form.control} name="referredByPhone" label={`${t('referredByPhone')} (${td('optional')})`} type="tel" />
        </div>
      </FormSection>

      {/* Delivery first: it's where the goods go, and usually the billing address too. */}
      <FormSection icon={MapPin} title={t('shipToAddress')} description={filledFromLast ? t('filledFromLast') : undefined}>
        <AddressSearch
          label={t('searchDeliveryAddress')}
          onPick={(place) => {
            const set = (name, value) => value && form.setValue(name, value, { shouldDirty: true, shouldValidate: true });
            set('shipToAddress', place.address);
            set('shipToPincode', place.pincode);
            set('billToCity', place.city);
            set('billToStateCode', place.stateCode);
          }}
        />
        <TextareaFormField control={form.control} name="shipToAddress" label={t('shipToAddress')} />
        <StockFormField control={form.control} name="shipToPincode" label={t('shipToPincode')} inputMode="numeric" digitsOnly maxLength={6} placeholder="226010" half />
        <StockFormField control={form.control} name="billToCity" label={t('city')} placeholder="Lucknow" half />
        <Field control={form.control} name="sameAddress" className="col-span-full">
          {(field) => (
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground max-sm:min-h-11">
              <FormControl>
                <Checkbox checked={field.value !== false} onChange={(e) => field.onChange(e.target.checked)} />
              </FormControl>
              {t('sameAsDelivery')}
            </label>
          )}
        </Field>
        {sameAddress === false ? (
          <>
            <TextareaFormField control={form.control} name="billToAddress" label={t('billToAddress')} />
            <StockFormField control={form.control} name="billToPincode" label={t('pincode')} inputMode="numeric" digitsOnly maxLength={6} placeholder="226010" />
          </>
        ) : null}
      </FormSection>

      <FormSection icon={Package} title={td('items')} grid={false}>
        <ItemLines
          form={form}
          array={itemsFieldArray}
          removeRow={removeRow}
          waiting={waiting}
          error={itemsError}
          onRetry={onRetryItems}
          onAdd={onAddItem}
          addLabel={td('addItem')}
          lineLabel={td('itemLabel')}
          removeLabel={td('removeItem')}
          summary={(row) => saleSummary(row, byId.get(String(row?.itemId)), words, { needsRate: true })}
          renderRow={(index, fieldRow, onRemove) => (
            <DispatchItemRow
              index={index}
              control={form.control}
              allItems={allItems}
              t={td}
              tc={{ hsnCode: t('hsn'), inclGst: t('inclGst'), lastPaid: t('lastPaid') }}
              userRole={userRole}
              onRemove={onRemove}
              lastRates={lastRates}
              invoice
            />
          )}
        />
      </FormSection>

      {/* Optional: cartage or loading billed to the customer. Taxed and booked, never dispatched. */}
      <FormFold open={(charges || []).length > 0 || Boolean(errors.charges)} icon={Truck} title={t('otherCharges')} description={t('otherChargesHint')}>
        {chargesFieldArray.fields.map((fieldRow, index) => (
          <div key={fieldRow.id} data-charge={fieldRow.id} className="mt-4 grid grid-cols-2 items-start gap-4 sm:grid-cols-[2fr_1fr_1fr_auto]">
            <SuggestComboboxField control={form.control} name={`charges.${index}.label`} label={t('charge')} options={CHARGE_NAMES} />
            <StockFormField control={form.control} name={`charges.${index}.sacCode`} label="SAC" inputMode="numeric" digitsOnly maxLength={6} />
            <StockMoneyField control={form.control} name={`charges.${index}.amount`} label={`${t('amount')} (${t('inclGst')})`} />
            <button
              type="button"
              onClick={(e) => removeRow('charges', fieldRow.id, e.currentTarget.closest('[data-charge]'))}
              aria-label={t('removeCharge')}
              title={t('removeCharge')}
              className="mt-5 inline-flex h-11 w-11 items-center justify-center rounded-xl text-rose-700 transition-colors hover:bg-muted focus-ring dark:text-rose-400"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
        <AddRowButton onClick={() => chargesFieldArray.append(newCharge())}>{t('addCharge')}</AddRowButton>
      </FormFold>

      {/* Advance the customer paid: printed as "Less: Advance" and the balance due. */}
      <FormFold open={Number(advanceAmount) > 0 || Boolean(errors.advanceAmount || errors.advanceDate || errors.advanceMode || errors.advanceIdProof)} icon={Wallet} title={t('advanceReceived')} description={t('advanceHint')}>
        <div className={FORM_GRID_CLASS}>
          <StockMoneyField control={form.control} name="advanceAmount" label={t('amount')} placeholder="0" half />
          <StockDateField control={form.control} name="advanceDate" label={t('advanceDate')} half />
          <SelectFormField control={form.control} name="advanceMode" label={t('advanceMode')} placeholder={t('advanceMode')}>
            {ADVANCE_MODES.map((mode) => <option key={mode} value={mode}>{t(`mode_${mode}`)}</option>)}
          </SelectFormField>
          {Number(advanceAmount) > ID_PROOF_ADVANCE ? (
            <StockFormField control={form.control} name="advanceIdProof" label={t('advanceIdProof')} placeholder="ABCDE1234F / 1234 5678 9012" autoCapitalize="characters" />
          ) : null}
        </div>
      </FormFold>

      <NotesFold form={form} label={t('notes')} />

          {totals ? (
          <section className={FORM_SECTION_CLASS}>
              <dl className="ml-auto grid max-w-xs grid-cols-2 gap-y-1 text-sm tabular-nums">
                <dt className="text-slate-500">{t('taxable')}</dt><dd className="text-right">{formatRupees(totals.taxableTotal)}</dd>
                {totals.interState ? (
                  <><dt className="text-slate-500">{t('igst')}</dt><dd className="text-right">{formatRupees(totals.igst)}</dd></>
                ) : (
                  <>
                    <dt className="text-slate-500">{t('cgst')}</dt><dd className="text-right">{formatRupees(totals.cgst)}</dd>
                    <dt className="text-slate-500">{t('sgst')}</dt><dd className="text-right">{formatRupees(totals.sgst)}</dd>
                  </>
                )}
                {totals.roundOff ? <><dt className="text-slate-500">{t('roundOff')}</dt><dd className="text-right">{formatRupees(totals.roundOff)}</dd></> : null}
                <dt className="border-t border-border pt-1 font-semibold">{t('grandTotal')}</dt>
                <dd className="border-t border-border pt-1 text-right font-semibold">{formatRupees(totals.grandTotal)}</dd>
                {Number(advanceAmount) > 0 ? (
                  <>
                    <dt className="text-slate-500">{t('lessAdvance')}</dt><dd className="text-right">− {formatRupees(advanceAmount)}</dd>
                    <dt className="font-semibold">{t('balanceDue')}</dt><dd className="text-right font-semibold">{formatRupees(totals.grandTotal - Number(advanceAmount))}</dd>
                  </>
                ) : null}
              </dl>
          </section>
          ) : null}
    </StockForm>
  );
}
