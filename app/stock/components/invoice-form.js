'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFieldArray, useWatch } from 'react-hook-form';
import { Check, ChevronDown, FileText, MapPin, Package, Pencil, Plus, Send, Truck, Wallet, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Textarea } from '@/components/ui/textarea';
import { SelectField } from '@/components/ui/select';
import { CARTAGE_SAC, computeInvoiceTotals, exclusiveRate, GST_STATES, ID_PROOF_ADVANCE, lineQty, lineUnit, saleGstRate } from '@/lib/gst-invoice.mjs';
import { collapseOut } from '@/components/ui/motion';
import { customerFill } from '@/lib/customer-fill.mjs';
import { useInvoiceText } from './invoice-document';
import { CustomerPhoneNameFields, FormSectionTitle, StockDateField, StockFormField, SuggestComboboxField, SaveKey } from './stock-form-fields';
import { DispatchItemRow } from './dispatch-form';
import { FORM_FOOTER_CLASS, FORM_GRID_CLASS, FORM_INPUT_CLASS, FORM_LABEL_CLASS, FORM_SECTION_CLASS, SUBMIT_BUTTON_CLASS, SUBMIT_SECONDARY_CLASS } from '../lib/stock-utils';

// Lives with the document so the public invoice page loads without this form.
export { useInvoiceText };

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

function SelectFormField({ control, name, label, placeholder, children }) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel className={FORM_LABEL_CLASS}>{label}</FormLabel>
          <FormControl>
            <SelectField value={field.value ?? ''} onChange={field.onChange} placeholder={placeholder} className={FORM_INPUT_CLASS}>
              {children}
            </SelectField>
          </FormControl>
          <FormMessage className="text-xs" />
        </FormItem>
      )}
    />
  );
}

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
    <div className="relative sm:col-span-2 xl:col-span-3">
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
          <li className="px-3 py-1 text-right text-[10px] text-slate-400">Powered by Google</li>
        </ul>
      ) : null}
    </div>
  );
}

function TextareaFormField({ control, name, label }) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel className={FORM_LABEL_CLASS}>{label}</FormLabel>
          <FormControl>
            <Textarea {...field} value={field.value ?? ''} rows={2} className={FORM_INPUT_CLASS} />
          </FormControl>
          <FormMessage className="text-xs" />
        </FormItem>
      )}
    />
  );
}

/**
 * The seller's estimate. Item rows are the dispatch form's rows in invoice mode
 * (HSN + GST % instead of returns), so an approved invoice prefills a dispatch
 * as-is. Totals here are a preview; the server recomputes them on save and again
 * on approval. Editing (an approver's review) passes `submitLabel`, and
 * `onSubmitAndApprove` when they may approve it in the same step.
 */
// An optional part of the form, folded to its title until it is wanted. It
// opens by itself when it already holds something or has a mistake to fix.
function FormFold({ open, onToggle, icon, title, description, children }) {
  return (
    <details open={open} onToggle={(e) => onToggle(e.currentTarget.open)} className={`group ${FORM_SECTION_CLASS}`}>
      <summary className="flex cursor-pointer list-none items-start justify-between gap-2 rounded-lg focus-ring [&::-webkit-details-marker]:hidden">
        <FormSectionTitle icon={icon} title={title} description={description} />
        <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}

const lineDone = (row) => Boolean(row?.itemId) && lineQty(row) > 0 && Number(row.ratePerUnit) > 0;

// A finished product line, folded to one row: what, how much, for how much.
// A tap opens it again for editing.
function LineSummary({ row, index, label, onOpen, onRemove }) {
  const qty = lineQty(row);
  return (
    <div className="flex items-center rounded-lg border border-border">
      <button type="button" onClick={onOpen} aria-expanded="false" className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-lg px-4 py-2 text-left transition-colors duration-80 active:bg-muted focus-ring">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{row.itemLabel}</span>
          <span className="block text-xs tabular-nums text-muted-foreground">{label} {index + 1} · {qty.toLocaleString('en-IN')} {lineUnit(row)}</span>
        </span>
        <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{formatRupees(qty * Number(row.ratePerUnit))}</span>
        <Pencil className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      {onRemove ? (
        <button type="button" onClick={onRemove} aria-label="Remove item" title="Remove item" className="mr-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-muted dark:text-red-400">
          <X className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}

export function InvoiceFormContent({
  form,
  itemsFieldArray,
  onSubmit,
  onSubmitAndApprove,
  submitLabel,
  submitting,
  notice,
  allItems,
  suggestions,
  branches,
  canPickSeller,
  onAddItem,
  t,
  td,
  userRole,
}) {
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
    () => (sellerState && billToStateCode
      ? computeInvoiceTotals([
        ...(items || []).map((row) => {
          const gstRate = gstById.get(String(row.itemId)) ?? 18;
          return { ...row, gstRate, ratePerUnit: exclusiveRate(row.ratePerUnit, gstRate) };
        }),
        ...(charges || []).map(chargeLine),
      ], sellerState, billToStateCode)
      : null),
    [items, charges, sellerState, billToStateCode, gstById]
  );

  // Lines: every finished line but the last folds to a summary; one opened by
  // hand stays open until the next line is added. Lines added after the form
  // opened rise in; a removed one collapses and the rest settle.
  // During the collapse the form still contains the row. Do not save it or
  // remove another by a stale index. Look the id up in the latest array in
  // case a draft was restored or reset before the animation finished.
  const arrays = useRef(null);
  const [removing, setRemoving] = useState(false);
  useLayoutEffect(() => {
    arrays.current = { items: itemsFieldArray, charges: chargesFieldArray };
    return () => { arrays.current = null; };
  }, [itemsFieldArray, chargesFieldArray]);
  const removeRow = async (name, id, element) => {
    if (removing || !id) return;
    setRemoving(true);
    await collapseOut(element);
    const array = arrays.current?.[name];
    if (!array) return;
    const at = array.fields.findIndex((field) => field.id === id);
    if (at >= 0) array.remove(at);
    setRemoving(false);
  };
  const linesRef = useRef(null);
  const [openLines, setOpenLines] = useState(() => new Set());
  const firstLines = useRef(null);
  if (!firstLines.current) firstLines.current = new Set(itemsFieldArray.fields.map((f) => f.id));
  const lastLineId = itemsFieldArray.fields.at(-1)?.id;
  const addLine = () => { setOpenLines(new Set()); onAddItem(); };
  const removeLine = (index) => {
    const id = itemsFieldArray.fields[index]?.id;
    const el = linesRef.current?.querySelector(`[data-line="${id}"]`);
    removeRow('items', id, el);
  };
  // Optional sections: open when filled or wrong, or when opened by hand.
  const notes = useWatch({ control: form.control, name: 'notes' });
  const [folds, setFolds] = useState({});
  const foldOpen = {
    charges: folds.charges || (charges || []).length > 0 || Boolean(errors.charges),
    advance: folds.advance || Number(advanceAmount) > 0 || Boolean(errors.advanceAmount || errors.advanceDate || errors.advanceMode || errors.advanceIdProof),
    notes: folds.notes || Boolean(String(notes || '').trim()) || Boolean(errors.notes),
  };
  const fold = (name) => (open) => setFolds((all) => (all[name] === open ? all : { ...all, [name]: open }));

  const salespersonOptions = useMemo(() => {
    const people = Array.isArray(suggestions?.salespersons) ? suggestions.salespersons : [];
    return people.map((person) => ({ id: String(person.id), name: String(person.name || ''), home: person.defaultLocationId }));
  }, [suggestions?.salespersons]);

  return (
    <Form {...form}>
      <form className="mt-6" onSubmit={removing ? (event) => event.preventDefault() : form.handleSubmit(onSubmit)}>
        <fieldset disabled={submitting} className="m-0 min-w-0 space-y-6 border-0 p-0">
          <section className={FORM_SECTION_CLASS}>
            <FormSectionTitle icon={FileText} title={t('customerDetails')} description={t('branchHint')} />
            <div className={FORM_GRID_CLASS}>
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
                  placeholder="Salesperson…"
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
              <button type="button" onClick={() => setMoreOpen(!detailsOpen)} aria-expanded={detailsOpen} className="text-left text-sm font-semibold text-brand-primary sm:hidden">
                {t(detailsOpen ? 'fewerDetails' : 'moreDetails')}
              </button>
              <div className={detailsOpen ? 'contents' : 'hidden sm:contents'}>
                <SelectFormField control={form.control} name="billToStateCode" label={t('billToState')} placeholder="State…">
                  {Object.entries(GST_STATES).map(([code, name]) => (
                    <option key={code} value={code}>{code} · {name}</option>
                  ))}
                </SelectFormField>
                <StockFormField control={form.control} name="billToGstin" label={t('billToGstin')} placeholder="Optional" maxLength={15} />
                <SuggestComboboxField
                  control={form.control}
                  name="referredByName"
                  label={t('referredBy')}
                  placeholder={t('referredByPlaceholder')}
                  options={suggestions?.referredByName || []}
                />
                <StockFormField control={form.control} name="referredByPhone" label={t('referredByPhone')} placeholder="Optional" type="tel" />
              </div>
            </div>
          </section>

          <section className={FORM_SECTION_CLASS}>
            <FormSectionTitle icon={MapPin} title={t('shipToAddress')} description={filledFromLast ? t('filledFromLast') : undefined} />
            {/* Delivery first: it's where the goods go, and usually the billing address too. */}
            <div className={FORM_GRID_CLASS}>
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
              <StockFormField control={form.control} name="shipToPincode" label={t('shipToPincode')} inputMode="numeric" digitsOnly maxLength={6} placeholder={sameAddress ? '226010' : 'Optional'} />
              <StockFormField control={form.control} name="billToCity" label={t('city')} placeholder="Lucknow" />
              <FormField
                control={form.control}
                name="sameAddress"
                render={({ field }) => (
                  <FormItem className="sm:col-span-2 xl:col-span-3">
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
                      <FormControl>
                        <Checkbox checked={field.value !== false} onChange={(e) => field.onChange(e.target.checked)} />
                      </FormControl>
                      {t('sameAsDelivery')}
                    </label>
                  </FormItem>
                )}
              />
              {sameAddress === false ? (
                <>
                  <TextareaFormField control={form.control} name="billToAddress" label={t('billToAddress')} />
                  <StockFormField control={form.control} name="billToPincode" label={t('pincode')} inputMode="numeric" digitsOnly maxLength={6} placeholder="226010" />
                </>
              ) : null}
            </div>
          </section>

          <section className={FORM_SECTION_CLASS}>
            <FormSectionTitle icon={Package} title={td('items')} />
            <div ref={linesRef} className="mt-4 space-y-4">
              {itemsFieldArray.fields.map((fieldRow, index) => {
                const row = items?.[index];
                const folded = fieldRow.id !== lastLineId && lineDone(row) && !openLines.has(fieldRow.id) && !errors.items?.[index];
                return (
                  <div key={fieldRow.id} data-line={fieldRow.id} className={firstLines.current.has(fieldRow.id) ? '' : 'animate-rise'}>
                    {folded ? (
                      <LineSummary
                        row={row}
                        index={index}
                        label={td('itemLabel')}
                        onOpen={() => setOpenLines((open) => new Set(open).add(fieldRow.id))}
                        onRemove={itemsFieldArray.fields.length > 1 ? () => removeLine(index) : null}
                      />
                    ) : (
                      <DispatchItemRow
                        index={index}
                        fieldRow={fieldRow}
                        control={form.control}
                        allItems={allItems}
                        t={td}
                        tc={{ hsnCode: t('hsn'), inclGst: t('inclGst'), lastPaid: t('lastPaid') }}
                        userRole={userRole}
                        totalItems={itemsFieldArray.fields.length}
                        onRemoveItem={removeLine}
                        lastRates={lastRates}
                        invoice
                      />
                    )}
                  </div>
                );
              })}
            </div>
            <button type="button" onClick={addLine} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-muted px-4 py-2 text-[13px] font-semibold text-foreground transition hover:bg-border active:scale-[0.96] [&>svg]:text-brand-primary">
              <Plus className="h-3.5 w-3.5" />
              {td('addItem')}
            </button>
          </section>

          {/* Optional: cartage or loading billed to the customer. Taxed and booked, never dispatched. */}
          <FormFold open={foldOpen.charges} onToggle={fold('charges')} icon={Truck} title={t('otherCharges')} description={t('otherChargesHint')}>
              {chargesFieldArray.fields.map((fieldRow, index) => (
                <div key={fieldRow.id} data-charge={fieldRow.id} className="mt-4 grid grid-cols-2 items-start gap-4 sm:grid-cols-[2fr_1fr_1fr_auto]">
                  <SuggestComboboxField control={form.control} name={`charges.${index}.label`} label={t('charge')} options={CHARGE_NAMES} />
                  <StockFormField control={form.control} name={`charges.${index}.sacCode`} label="SAC" inputMode="numeric" digitsOnly maxLength={6} />
                  <StockFormField control={form.control} name={`charges.${index}.amount`} label={`${t('amount')} (₹, ${t('inclGst')})`} inputMode="decimal" placeholder="600" />
                  <button
                    type="button"
                    onClick={(e) => removeRow('charges', fieldRow.id, e.currentTarget.closest('[data-charge]'))}
                    aria-label={t('removeCharge')}
                    className="mt-8 inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-muted hover:text-rose-600"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
            <button type="button" onClick={() => chargesFieldArray.append(newCharge())} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-muted px-4 py-2 text-[13px] font-semibold text-foreground transition hover:bg-border active:scale-[0.96] [&>svg]:text-brand-primary">
              <Plus className="h-3.5 w-3.5" />
              {t('addCharge')}
            </button>
          </FormFold>

          {/* Advance the customer paid: printed as "Less: Advance" and the balance due. */}
          <FormFold open={foldOpen.advance} onToggle={fold('advance')} icon={Wallet} title={t('advanceReceived')} description={t('advanceHint')}>
            <div className={FORM_GRID_CLASS}>
              <StockFormField control={form.control} name="advanceAmount" label={`${t('amount')} (₹)`} inputMode="decimal" placeholder="0" />
              <StockDateField control={form.control} name="advanceDate" label={t('advanceDate')} placeholder={t('advanceDate')} />
              <SelectFormField control={form.control} name="advanceMode" label={t('advanceMode')} placeholder={t('advanceMode')}>
                {ADVANCE_MODES.map((mode) => <option key={mode} value={mode}>{t(`mode_${mode}`)}</option>)}
              </SelectFormField>
              {Number(advanceAmount) > ID_PROOF_ADVANCE ? (
                <StockFormField control={form.control} name="advanceIdProof" label={t('advanceIdProof')} placeholder="ABCDE1234F / 1234 5678 9012" autoCapitalize="characters" />
              ) : null}
            </div>
          </FormFold>

          <FormFold open={foldOpen.notes} onToggle={fold('notes')} icon={FileText} title={t('notes')}>
            <div className="mt-4"><TextareaFormField control={form.control} name="notes" label={t('notes')} /></div>
          </FormFold>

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
        </fieldset>
        {/* Stays at the bottom of the form with the running total, so neither needs a scroll to the end. */}
        <div className={`${FORM_FOOTER_CLASS} sticky -bottom-6 z-10 -mb-6 flex-col gap-2 bg-white pb-[max(1.5rem,env(safe-area-inset-bottom))] dark:bg-slate-950 sm:flex-row sm:items-center`}>
          {totals ? (
            <p className="mr-auto text-sm tabular-nums text-slate-500 dark:text-slate-400">
              {t('grandTotal')} <b className="text-base font-semibold text-foreground">{formatRupees(totals.grandTotal)}</b>
            </p>
          ) : null}
          {onSubmitAndApprove ? (
            <button
              type="button"
              disabled={submitting || removing}
              onClick={form.handleSubmit(onSubmitAndApprove)}
              className={`${SUBMIT_SECONDARY_CLASS} sm:w-auto`}
            >
              <Check className="h-4 w-4" /> {t('saveAndApprove')}
            </button>
          ) : null}
          <button type="submit" disabled={submitting || removing} className={`${SUBMIT_BUTTON_CLASS} sm:w-auto sm:min-w-48`}>
            <Send className="h-4 w-4" />
            {submitting ? t('submitting') : submitLabel || t('submitEstimate')}
            <SaveKey />
          </button>
        </div>
      </form>
    </Form>
  );
}
