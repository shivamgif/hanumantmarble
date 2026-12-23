'use client';

import { Flower } from '@/components/ui/flower';
import { memo, useEffect, useMemo, useState } from 'react';
import { useFormState, useWatch } from 'react-hook-form';
import { FileText, Package, ReceiptText, Truck } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { FormControl } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  AttachmentField,
  Field,
  SelectFormField,
  StockDateField,
  StockFormField,
  StockMoneyField,
  SuggestCombobox,
  SuggestComboboxField,
} from './stock-form-fields';
import { FormFooter, FormSection, ItemCard, ItemLines, NotesFold, StockForm, useRowRemoval } from './form-parts';
import { qtyText } from './to-load';
import { FORM_INPUT_CLASS, FORM_PAIRS_CLASS, round3, toNumber, segmentClass } from '../lib/stock-utils';
import { Segments } from './tab-track';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation } from '@/lib/translations';
import { normalizePlate } from '@/lib/stock-inbound-trips.mjs';
import { formatDay } from '@/lib/dates.mjs';
import { purchaseLine, sqmPerBox } from '@/lib/form-lines.mjs';
import { itemKind } from '@/lib/purchase-orders.mjs';

const NUMBERS_CLASS = `grid grid-cols-2 items-start gap-4 sm:grid-cols-3 xl:grid-cols-5 ${FORM_PAIRS_CLASS}`;

// Transporter, truck and driver, plus the escape hatch for the rare delivery
// that shows up with no transport paperwork at all: then a note says why
// (refineTransporter in lib/forms/stock-forms.js).
function TransporterFields({ form, unknown, suggestions, tc }) {
  return (
    <>
      {unknown ? null : (
        <>
          <SuggestComboboxField control={form.control} name="transporterName" label={tc.transporter} options={suggestions?.transporterName} />
          <StockFormField control={form.control} name="truckLicensePlate" label={tc.truck} placeholder="RJ 14 XY 0000" list="sg-truckLicensePlate" half />
          <StockFormField control={form.control} name="driverName" label={tc.driver} list="sg-driverName" half />
        </>
      )}
      <Field control={form.control} name="transporterUnknown" className="col-span-full">
        {(field) => (
          <label className="flex cursor-pointer items-start gap-2">
            <FormControl>
              <Checkbox
                className="mt-0.5"
                checked={Boolean(field.value)}
                onChange={(event) => {
                  field.onChange(event.target.checked);
                  if (event.target.checked) {
                    // Clear rather than keep-and-ignore, so what is stored
                    // matches what the form says was unavailable.
                    for (const name of ['transporterName', 'truckLicensePlate', 'driverName']) form.setValue(name, '', { shouldValidate: true });
                  }
                }}
              />
            </FormControl>
            <span>
              <span className="block text-sm font-medium text-foreground">{tc.noTransporterDetails}</span>
              <span className="block text-xs text-muted-foreground">{unknown ? tc.noTransporterWhy : tc.noTransporterHint}</span>
            </span>
          </label>
        )}
      </Field>
    </>
  );
}

// Freight weight, stored in kg, typed in kg or tonnes.
function FreightWeightField({ form, label }) {
  const [unit, setUnit] = useState('kg');
  return (
    <Field control={form.control} name="freightWeightKg" label={label}>
      {(field) => (
        <div className="flex items-center gap-2">
          <FormControl>
            <Input
              type="number"
              min="0"
              step="0.001"
              placeholder="0"
              inputMode="decimal"
              className={`${FORM_INPUT_CLASS} min-w-0 flex-1`}
              value={field.value === '' || field.value == null ? '' : unit === 't' ? String(round3(toNumber(field.value) / 1000)) : field.value}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '') { field.onChange(''); return; }
                const num = parseFloat(raw);
                if (isNaN(num)) return;
                field.onChange(unit === 't' ? String(num * 1000) : raw);
              }}
              onBlur={field.onBlur}
            />
          </FormControl>
          <Segments aria-label={label} className="shrink-0">
            {['kg', 't'].map((u) => (
              <button key={u} type="button" onClick={() => setUnit(u)} aria-pressed={unit === u} className={segmentClass(unit === u)}>{u}</button>
            ))}
          </Segments>
        </div>
      )}
    </Field>
  );
}

const inr = (value) => `\u20b9${Math.round(Number(value || 0)).toLocaleString('en-IN')}`;

// Freight is charged once per lorry, and a lorry often brings several invoices.
// When the truck typed here already has a trip within a few days of this
// invoice, offer to add the invoice to it: the freight fields then show that
// trip's charge, shared by every invoice on it, instead of inviting a second
// copy of the same charge.
//
// Nothing is pre-selected. "Separate delivery" used to be ticked from the
// start, so an operator who never looked at this card booked the lorry again
// with the freight they had already typed - which is how RJ 10 GC 0916 was
// charged Rs 1,87,660 twice for 15 Sep. The choice is now the operator's to
// make, and tripChoice stays "" until they make it, which blocks the save.
// Separate is still allowed; it just has to be said out loud, and when the
// amount matches a trip already on the truck it has to be said twice.
function TripPicker({ form }) {
  const { language } = useLanguage();
  const tt = (key) => getTranslation(`stock.dashboard.${key}`, language);
  // useWatch subscribes this component itself. form.watch only re-renders the
  // component that called useForm, and only for names registered since the
  // last form.reset() - which clears that list. The purchase sheet resets the
  // form every time it opens or closes, so after that, typing a plate never
  // reached this component and the trip was never looked up.
  const [plate, date, watchedTripId, watchedChoice, typedTransport, typedLabour] = useWatch({
    control: form.control,
    name: ['truckLicensePlate', 'invoiceDate', 'tripId', 'tripChoice', 'transportCost', 'laborCost'],
  });
  const tripId = watchedTripId || '';
  const choice = watchedChoice || '';
  const [trips, setTrips] = useState([]);
  // The radio the operator actually clicked, kept apart from tripChoice: while
  // a matching amount is waiting to be confirmed, "separate" is selected on
  // screen but is not yet an answer the save will accept.
  const [pickedSeparate, setPickedSeparate] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  // On edit, the purchase's own trip comes back too. Alone on it, that is not
  // "another delivery by this truck", so it is not offered.
  const ownTripId = String(form.formState.defaultValues?.tripId || '');

  useEffect(() => {
    // normalizePlate, not a copy of it: this has to key the truck exactly the
    // way the plate_key generated column does, or the form offers a trip the
    // server will not match, or misses one it would.
    const plateKey = normalizePlate(plate);
    if (plateKey.length < 4 || !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
      setTrips([]);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/stock/inbound-trips?plate=${encodeURIComponent(plateKey)}&date=${date}`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : { trips: null }))
        .then((json) => {
          if (!json.trips) return; // a failed lookup changes nothing
          setTrips(json.trips);
          // A trip picked for a different truck or date must not ride along.
          const current = form.getValues('tripId');
          if (current && !json.trips.some((trip) => String(trip.id) === String(current))) {
            form.setValue('tripId', '', { shouldDirty: true });
          }
        })
        .catch(() => {});
    }, 400);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [plate, date, form]);

  const offered = trips.filter((trip) => !(String(trip.id) === ownTripId && (trip.shipments?.length || 0) <= 1));

  // The freight being typed is already on one of this truck's trips. That is
  // not a coincidence worth waving through - it is what the same lorry keyed
  // twice looks like, down to the rupee.
  const amountMatch = offered.find(
    (trip) =>
      Number(typedTransport || 0) > 0 &&
      Number(typedTransport || 0) === Number(trip.delivery_cost || 0) &&
      Number(typedLabour || 0) === Number(trip.unloading_labour_cost || 0)
  );
  const needsConfirm = Boolean(amountMatch) && !tripId && pickedSeparate;

  // tripChoice is what the schema refuses to save while empty, so every path
  // through this card has to end by setting it. Derived in one place rather
  // than in each handler: the amounts can change after "separate" is picked,
  // and the answer has to follow them.
  useEffect(() => {
    const next = offered.length === 0
      ? 'none'
      : tripId
        ? String(tripId)
        : pickedSeparate && (!needsConfirm || confirmed)
          ? 'separate'
          : '';
    if (form.getValues('tripChoice') !== next) {
      form.setValue('tripChoice', next, { shouldDirty: false });
    }
    // `choice` too: loading a saved purchase resets the form and blanks the answer.
  }, [offered.length, tripId, pickedSeparate, needsConfirm, confirmed, choice, form]);

  if (offered.length === 0) return null;

  const join = (trip) => {
    setPickedSeparate(false);
    setConfirmed(false);
    form.setValue('tripId', String(trip.id), { shouldDirty: true });
    // Same lorry, same route. Overwritten rather than filled-if-empty: an origin
    // typed before picking the trip is the one that disagrees with the truck.
    if (trip.origin_city) {
      form.setValue('originCity', trip.origin_city, { shouldDirty: true, shouldValidate: true });
    }
    if (trip.destination_warehouse_name) {
      form.setValue('destinationWarehouseName', trip.destination_warehouse_name, { shouldDirty: true, shouldValidate: true });
    }
    // Stored in kg whichever unit the toggle shows; the field converts for display.
    if (Number(trip.freight_weight_kg) > 0) {
      form.setValue('freightWeightKg', String(Number(trip.freight_weight_kg)), { shouldDirty: true, shouldValidate: true });
    }
    form.setValue('transportCost', String(Number(trip.delivery_cost || 0)), { shouldDirty: true, shouldValidate: true });
    form.setValue('laborCost', String(Number(trip.unloading_labour_cost || 0)), { shouldDirty: true, shouldValidate: true });
  };
  const separate = () => {
    const joined = offered.find((trip) => String(trip.id) === String(tripId));
    setPickedSeparate(true);
    setConfirmed(false);
    form.setValue('tripId', '', { shouldDirty: true });
    // Leaving a trip with its charge still in the boxes is how the charge got
    // keyed twice in the first place, so it goes with the trip.
    if (joined
      && Number(form.getValues('transportCost') || 0) === Number(joined.delivery_cost || 0)
      && Number(form.getValues('laborCost') || 0) === Number(joined.unloading_labour_cost || 0)) {
      form.setValue('transportCost', '', { shouldDirty: true, shouldValidate: true });
      form.setValue('laborCost', '', { shouldDirty: true, shouldValidate: true });
    }
  };
  const selected = offered.find((trip) => String(trip.id) === String(tripId));
  // Not `!tripId`: that was true before the operator had answered anything,
  // which is exactly how the duplicate got saved without a decision.
  const separateChecked = pickedSeparate && !tripId;

  return (
    <div className="col-span-full space-y-4 rounded-lg bg-muted p-4">
      <p className="text-sm font-medium text-foreground">{tt('tripFoundTitle')}</p>
      <p className="text-xs text-muted-foreground">{tt('tripFoundHint')}</p>
      <div className="space-y-2" role="radiogroup" aria-label={tt('tripFoundTitle')}>
        {offered.map((trip) => {
          const invoices = (trip.shipments || []).map((ship) => ship.invoice_number || ship.shipment_number).filter(Boolean);
          const checked = String(trip.id) === String(tripId);
          return (
            <label
              key={trip.id}
              className={`flex items-start gap-2 rounded-lg border p-4 cursor-pointer transition-colors ${checked ? 'border-foreground bg-card' : 'border-border bg-card hover:border-input'}`}
            >
              <input type="radio" name="trip-choice" className="mt-0.5" checked={checked} onChange={() => join(trip)} />
              <span className="min-w-0 space-y-1">
                <span className="block text-sm font-medium text-foreground">
                  {formatDay(trip.arrival_date)} · {trip.truck_license_plate}{trip.driver_name ? ` · ${trip.driver_name}` : ''}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {tt('transportCost')} {inr(trip.delivery_cost)} · {tt('laborCost')} {inr(trip.unloading_labour_cost)}
                </span>
                <span className="block text-xs text-muted-foreground truncate" title={invoices.join(', ')}>
                  {invoices.length} {tt('tripInvoices')}: {invoices.join(', ')}
                </span>
              </span>
            </label>
          );
        })}
        <label className={`flex items-center gap-2 rounded-lg border p-4 cursor-pointer transition-colors ${separateChecked ? 'border-foreground bg-card' : 'border-border bg-card hover:border-input'}`}>
          <input type="radio" name="trip-choice" checked={separateChecked} onChange={separate} />
          <span className="text-sm font-medium text-foreground">{tt('tripSeparate')}</span>
        </label>
      </div>
      {selected ? (
        <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">{tt('tripSharedFreightNote')}</p>
      ) : null}
      {needsConfirm ? (
        <div className="space-y-2 rounded-lg border border-border bg-card p-4">
          <p className="text-xs font-semibold text-rose-700 dark:text-rose-400">
            {tt('tripSameAmountWarning')}
          </p>
          <p className="text-xs text-rose-700/90 dark:text-rose-400/90">
            {formatDay(amountMatch.arrival_date)} · {amountMatch.truck_license_plate} ·{' '}
            {tt('transportCost')} {inr(amountMatch.delivery_cost)} · {tt('laborCost')} {inr(amountMatch.unloading_labour_cost)}
            {(amountMatch.shipments || []).length
              ? ` — ${(amountMatch.shipments || []).map((ship) => ship.invoice_number || ship.shipment_number).filter(Boolean).join(', ')}`
              : ''}
          </p>
          <label className="flex items-start gap-2 cursor-pointer">
            <Checkbox
              className="mt-0.5"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span className="text-xs font-semibold text-rose-700 dark:text-rose-400">{tt('tripSameAmountConfirm')}</span>
          </label>
        </div>
      ) : null}
      {choice === '' ? (
        <p className="text-xs font-semibold text-rose-700 dark:text-rose-400">{tt('tripChoiceRequired')}</p>
      ) : null}
    </div>
  );
}

const options = (values) => values.map((value) => <option key={value} value={value}>{value}</option>);
const DIVISIONS = options(['Ceramic', 'Eternity (GVT)', 'Vitronite (PVT)']);
const FINISHES = options(['Polished', 'Vitrified', 'Matte', 'Satin', 'Carving', 'High-gloss']);
const GRADES = options(['Premium', 'Standard', 'Commercial']);

// What a tile is, field by field: the product's own column, then its form field.
const TILE_FACTS = [
  ['brand_name', 'brandName'], ['division_name', 'divisionName'], ['finish', 'finish'], ['width_mm', 'sizeWidthMm'], ['length_mm', 'sizeLengthMm'],
  ['thickness_mm', 'thicknessMm'], ['pieces_per_box', 'piecesPerBox'], ['hsn_code', 'hsnCode'], ['description', 'description'],
];

const TileRow = memo(function TileRow({ index, control, item, saved, itemNames, onItemNameChange, onGradeChange, tc, onRemove }) {
  const errors = useFormState({ control }).errors.items?.[index];
  const name = (key) => `items.${index}.${key}`;
  const known = Boolean(item?.itemId);
  // A catalogue product's details can't be changed here, so they are read, not
  // typed. Only those it has: one made from Tally may have no finish or HSN
  // yet, and a required field must stay typeable.
  const fixed = (column) => known && (!saved || String(saved[column] ?? '').trim() !== '');
  const read = new Set(TILE_FACTS.filter(([column, key]) => fixed(column) && String(item[key] ?? '').trim() !== '' && !errors?.[key]).map(([, key]) => key));
  const facts = [
    read.has('brandName') && item.brandName,
    read.has('divisionName') && item.divisionName,
    read.has('finish') && item.finish,
    read.has('sizeWidthMm') && read.has('sizeLengthMm') && `${Number(item.sizeWidthMm)} × ${Number(item.sizeLengthMm)} ${tc.mm}`,
    read.has('thicknessMm') && `${tc.thickness} ${Number(item.thicknessMm)} ${tc.mm}`,
    read.has('piecesPerBox') && `${Number(item.piecesPerBox)} ${tc.piecesPerBox}`,
    read.has('hsnCode') && `${tc.hsn} ${item.hsnCode}`,
  ].filter(Boolean);
  const sizeRead = read.has('sizeWidthMm') && read.has('sizeLengthMm');
  const field = (column, key, label, props) => (read.has(key) ? null
    : <StockFormField control={control} name={name(key)} label={label} disabled={fixed(column)} half {...props} />);
  const choice = (column, key, label, children) => (read.has(key) ? null : fixed(column)
    ? <StockFormField control={control} name={name(key)} label={label} disabled half />
    : <SelectFormField control={control} name={name(key)} label={label} placeholder={label} half>{children}</SelectFormField>);
  const perBox = sqmPerBox(item);
  const sqm = perBox ? [[tc.orderedSqm, item.orderedBoxes], [tc.wholeSqm, item.wholeQty], [tc.brokenSqm, item.brokenQty]].filter(([, qty]) => toNumber(qty) > 0) : [];

  return (
    <ItemCard
      title={`${tc.itemLabel} ${index + 1}`}
      tag={known ? tc.autofilledCatalog : item?.itemName ? tc.newTileEntry : null}
      tagClass={known ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}
      onRemove={onRemove}
      removeLabel={tc.removeItem}
    >
      <Field control={control} name={name('itemName')} label={tc.name}>
        {(f) => (
          <FormControl>
            <SuggestCombobox value={f.value ?? ''} onChange={(v) => onItemNameChange(index, v)} onBlur={f.onBlur} options={itemNames} title={tc.name} placeholder={tc.typeTileName} />
          </FormControl>
        )}
      </Field>
      {facts.length ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {facts.join(' · ')}
          {read.has('description') ? <span className="block">{item.description}</span> : null}
        </p>
      ) : null}
      <div>
        <div className={NUMBERS_CLASS}>
          <StockFormField control={control} name={name('orderedBoxes')} label={tc.ordered} type="number" placeholder="0" min="0" half />
          <StockFormField control={control} name={name('wholeQty')} label={tc.wholeBox} type="number" placeholder="0" min="0" half />
          <StockFormField control={control} name={name('brokenQty')} label={tc.brokenTiles} type="number" placeholder="0" min="0" half />
          <StockMoneyField control={control} name={name('costPerSqm')} label={tc.costPerSqm} half />
          <StockMoneyField control={control} name={name('discountAmount')} label={tc.discount} half />
        </div>
        {sqm.length ? (
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {sqm.map(([label, qty]) => <span key={label}>{label} <span className="font-semibold tabular-nums text-foreground">{round3(perBox * toNumber(qty))}</span></span>)}
          </p>
        ) : null}
      </div>
      <div className={`grid grid-cols-2 items-start gap-4 sm:grid-cols-3 ${FORM_PAIRS_CLASS}`}>
        {/* Grade tells two products of one name apart, so it can always be changed. */}
        <SelectFormField control={control} name={name('grade')} label={tc.quality} placeholder={tc.quality} onChange={(v) => onGradeChange(index, v)} half>{GRADES}</SelectFormField>
        {field('brand_name', 'brandName', tc.brand, { list: 'sg-brandName' })}
        {choice('division_name', 'divisionName', tc.division, DIVISIONS)}
        {choice('finish', 'finish', tc.finish, FINISHES)}
        {sizeRead ? null : (
          <>
            <StockFormField control={control} name={name('sizeWidthMm')} label={`${tc.width} (${tc.mm})`} type="number" placeholder="600" min="0" step="0.01" disabled={fixed('width_mm')} half />
            <StockFormField control={control} name={name('sizeLengthMm')} label={`${tc.length} (${tc.mm})`} type="number" placeholder="1200" min="0" step="0.01" disabled={fixed('length_mm')} half />
          </>
        )}
        {field('thickness_mm', 'thicknessMm', `${tc.thickness} (${tc.mm})`, { type: 'number', min: '0', step: '0.01' })}
        {field('pieces_per_box', 'piecesPerBox', tc.piecesPerBox, { type: 'number', placeholder: '2', min: '0' })}
        {field('hsn_code', 'hsnCode', tc.hsn, { list: 'sg-hsnCode', digitsOnly: true, inputMode: 'numeric' })}
      </div>
      {field('description', 'description', `${tc.description} (${tc.optional})`)}
    </ItemCard>
  );
});

// Bags and stone: a quantity x a unit rate, no size or box math.
const UnitRow = memo(function UnitRow({ index, control, stone, types, brands, itemNames, onItemNameChange, tc, onRemove }) {
  const name = (key) => `items.${index}.${key}`;
  return (
    <ItemCard title={`${tc.itemLabel} ${index + 1}`} onRemove={onRemove} removeLabel={tc.removeItem}>
      <div className={`grid grid-cols-2 items-start gap-4 sm:grid-cols-3 ${FORM_PAIRS_CLASS}`}>
        <Field control={control} name={name('itemName')} label={tc.productName}>
          {(f) => (
            <FormControl>
              <SuggestCombobox value={f.value ?? ''} onChange={(v) => onItemNameChange(index, v)} onBlur={f.onBlur} options={itemNames} title={tc.productName} placeholder={tc.selectProduct} />
            </FormControl>
          )}
        </Field>
        <SuggestComboboxField control={control} name={name('brandName')} label={tc.brand} options={brands} half />
        <SuggestComboboxField control={control} name={name('typeName')} label={tc.type} options={types} half />
      </div>
      <div className={stone ? `grid grid-cols-2 items-start gap-4 sm:grid-cols-3 ${FORM_PAIRS_CLASS}` : NUMBERS_CLASS}>
        {stone ? (
          <>
            <StockFormField control={control} name={name('qtySqft')} label={tc.qtySqft} type="number" placeholder="0" min="0" step="0.001" half />
            <StockMoneyField control={control} name={name('ratePerSqft')} label={tc.ratePerSqft} half />
            {/* Slab size is recorded per delivery: it changes next time, so it is
                a note on this consignment, not a property of the item. */}
            <StockFormField control={control} name={name('sizeLabel')} label={tc.slabSize} placeholder="2x2 ft" />
            <StockFormField control={control} name={name('thicknessMm')} label={`${tc.thickness} (${tc.mm})`} type="number" placeholder="25" min="0" step="0.01" half />
          </>
        ) : (
          <>
            <StockFormField control={control} name={name('qtyBags')} label={tc.qtyBags} type="number" placeholder="0" min="0" half />
            <StockMoneyField control={control} name={name('ratePerBag')} label={tc.ratePerBag} half />
            <StockFormField control={control} name={name('weightPerUnitKg')} label={`${tc.weightPerBag} (kg)`} type="number" placeholder="25" min="0" step="0.1" half />
          </>
        )}
        <StockMoneyField control={control} name={name('discountAmount')} label={tc.discount} half />
        <StockFormField control={control} name={name('hsnCode')} label={tc.hsn} list="sg-hsnCode" digitsOnly inputMode="numeric" half />
      </div>
      <StockFormField control={control} name={name('description')} label={`${tc.description} (${tc.optional})`} />
    </ItemCard>
  );
});

const unique = (values) => [...new Set(values.filter(Boolean))];

/**
 * The purchase form for tiles, bags and stone. `activeItems` undefined: the
 * products are still loading. The delivery can be typed meanwhile; the lines
 * wait, because a name typed before them would make a product that exists.
 */
export function PurchaseForm({ kind, form, itemsFieldArray, attachments, setAttachment, onSubmit, onInvalid, submitting, notice, suggestions, activeItems, onItemNameChange, onGradeChange, onAddItem, tc }) {
  const waiting = !activeItems;
  const unknown = useWatch({ control: form.control, name: 'transporterUnknown' });
  const { removing, removeRow } = useRowRemoval({ items: itemsFieldArray });
  const byId = useMemo(() => new Map((activeItems || []).map((item) => [String(item.id), item])), [activeItems]);
  const { itemNames, brands, types } = useMemo(() => {
    const same = (activeItems || []).filter((item) => itemKind(item) === kind);
    return { itemNames: unique(same.map((item) => item.name)), brands: unique(same.map((item) => item.brand_name)), types: unique([...(kind === 'bag' ? suggestions?.bagType || [] : []), ...same.map((item) => item.type_name)]) };
  }, [activeItems, kind, suggestions?.bagType]);
  const busy = submitting || notice?.type === 'loading';

  return (
    <StockForm
      form={form}
      onSubmit={onSubmit}
      onInvalid={onInvalid}
      busy={busy}
      blocked={waiting || removing}
      footer={<FormFooter icon={submitting || waiting ? Flower : ReceiptText} label={submitting ? tc.submitting : waiting ? tc.loadingProducts : tc.submitPurchase} disabled={busy || waiting || removing} />}
    >
      <FormSection icon={FileText} title={tc.purchaseBasics}>
        <SuggestComboboxField control={form.control} name="supplierName" label={tc.supplier} options={suggestions?.supplierName} />
        <StockFormField control={form.control} name="invoiceNumber" label={tc.invoiceNo} invoiceChars half />
        <StockDateField control={form.control} name="invoiceDate" label={tc.invoiceDate} half />
        <StockMoneyField control={form.control} name="discountAmount" label={tc.shipmentDiscount} />
        <AttachmentField label={tc.invoicePhoto} file={attachments?.purchaseInvoice} onChange={(file) => setAttachment('purchaseInvoice', file)} hint={tc.invoicePhotoHint} tc={tc} />
        <AttachmentField label={tc.transporterBillPhoto} file={attachments?.transporterBill} onChange={(file) => setAttachment('transporterBill', file)} accept="image/*" hint={tc.transporterBillHint} tc={tc} />
      </FormSection>
      <FormSection icon={Truck} title={tc.transportInvoice}>
        <TransporterFields form={form} unknown={Boolean(unknown)} suggestions={suggestions} tc={tc} />
        <TripPicker form={form} />
        <SuggestComboboxField control={form.control} name="originCity" label={tc.originCity} options={suggestions?.originCity} half />
        <SuggestComboboxField control={form.control} name="destinationWarehouseName" label={tc.destinationWarehouse} options={suggestions?.destinationWarehouseName} half />
      </FormSection>
      <FormSection icon={ReceiptText} title={tc.costsAndFreight}>
        <StockMoneyField control={form.control} name="transportCost" label={tc.transportCost} half />
        <StockMoneyField control={form.control} name="laborCost" label={tc.laborCost} half />
        <FreightWeightField form={form} label={tc.weightKg} />
        <StockFormField control={form.control} name="handlingCostPercent" label={`${tc.handlingCost} %`} type="number" placeholder="1.0" min="0" step="0.1" half />
        <StockFormField control={form.control} name="fuelCostPercent" label={`${tc.fuelCost} %`} type="number" placeholder="5.0" min="0" step="0.1" half />
        {/* Stone is taxed at 5%, tiles and bags at 18%. */}
        <StockFormField control={form.control} name="gstPercent" label={`${tc.gst} %`} type="number" placeholder={kind === 'stone' ? '5.0' : '18.0'} min="0" step="0.1" half />
      </FormSection>
      <FormSection icon={Package} title={tc.items} grid={false}>
        <ItemLines
          form={form}
          array={itemsFieldArray}
          removeRow={removeRow}
          waiting={waiting}
          onAdd={onAddItem}
          addLabel={tc.addItem}
          lineLabel={tc.itemLabel}
          removeLabel={tc.removeItem}
          summary={(row) => {
            const { totals, amount, done } = purchaseLine(kind, row);
            return { title: row?.itemName, detail: qtyText(totals, { ...tc, bagsTab: byId.get(String(row?.itemId))?.unit_label || tc.bagsTab }), amount, done };
          }}
          renderRow={(index, fieldRow, onRemove, row) => (kind === 'tile' ? (
            <TileRow index={index} control={form.control} item={row || fieldRow} saved={byId.get(String((row || fieldRow).itemId))} itemNames={itemNames} onItemNameChange={onItemNameChange} onGradeChange={onGradeChange} tc={tc} onRemove={onRemove} />
          ) : (
            <UnitRow index={index} control={form.control} stone={kind === 'stone'} types={types} brands={brands} itemNames={itemNames} onItemNameChange={onItemNameChange} tc={tc} onRemove={onRemove} />
          ))}
        />
      </FormSection>
      {['truckLicensePlate', 'driverName', 'brandName', 'hsnCode'].map((key) => (
        <datalist key={key} id={`sg-${key}`}>{unique(suggestions?.[key] || []).map((value) => <option key={value} value={value} />)}</datalist>
      ))}
      {/* Its reason is asked for in the notes when there is no transport paperwork. */}
      <NotesFold form={form} label={tc.notes} required={Boolean(unknown)} />
    </StockForm>
  );
}
