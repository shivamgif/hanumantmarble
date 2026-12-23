'use client';

import { useState, useCallback, useMemo, useEffect, useRef, useId } from 'react';
import { UploadCloud, Search, Check, X as XIcon } from 'lucide-react';
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { useWatch } from 'react-hook-form';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation, tr } from '@/lib/translations';
import { phoneKey } from '@/lib/stock-customer-match.mjs';
import { FORM_LABEL_CLASS, FORM_INPUT_CLASS, countedUnit } from '../lib/stock-utils';
import { SelectField } from '@/components/ui/select';

const MAX_RESULTS = 200;

function useIsMobile(breakpoint = 640) {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, [breakpoint]);
  return isMobile;
}

function ComboboxRow({ active, selected, onSelect, onHover, children, rowRef }) {
  return (
    <li>
      <button
        ref={rowRef}
        type="button"
        role="option"
        aria-selected={selected}
        className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors ${
          active ? 'bg-muted text-foreground' : 'hover:bg-border/70'
        }`}
        onMouseDown={(e) => {
          e.preventDefault();
          onSelect();
        }}
        onMouseMove={onHover}
      >
        {selected ? <Check className="h-3.5 w-3.5 shrink-0 text-brand-primary" /> : <span className="h-3.5 w-3.5 shrink-0" />}
        <span className="min-w-0 flex-1 truncate">{children}</span>
      </button>
    </li>
  );
}

function MobilePickerSheet({ open, onOpenChange, title, placeholder, searchValue, onSearchChange, rows, renderLabel, isSelected, onSelect, creatable = false, onCreate, hasExactMatch = false }) {
  const trimmed = searchValue.trim();
  const showCreate = creatable && trimmed.length > 0 && !hasExactMatch;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="h-[85vh] flex flex-col p-0 gap-0">
        <div className="sticky top-0 z-10 border-b border-border bg-background px-4 pt-6 pb-4 space-y-2">
          <SheetTitle className="text-sm font-medium text-slate-500">{title}</SheetTitle>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              autoFocus
              value={searchValue}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={placeholder}
              className="pl-10 pr-10"
              autoComplete="off"
            />
            {searchValue ? (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-muted-foreground hover:bg-muted"
                aria-label={tr('Clear')}
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-2 py-2">
          {showCreate ? (
            <ul className="space-y-1 mb-1">
              <li>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm bg-muted text-foreground hover:bg-border"
                  onMouseDown={(e) => { e.preventDefault(); onCreate(trimmed); }}
                  onClick={(e) => { e.preventDefault(); onCreate(trimmed); }}
                >
                  <span className="h-3.5 w-3.5 shrink-0 text-xs font-bold">+</span>
                  <span className="truncate">Use &quot;{trimmed}&quot;</span>
                </button>
              </li>
            </ul>
          ) : null}
          {rows.length === 0 && !showCreate ? (
            <div className="px-4 py-6 text-center text-sm text-muted-foreground">No matches</div>
          ) : (
            <ul className="space-y-1">
              {rows.map((row, i) => (
                <ComboboxRow
                  key={row.key ?? i}
                  active={false}
                  selected={isSelected(row)}
                  onSelect={() => onSelect(row)}
                  onHover={() => {}}
                >
                  {renderLabel(row)}
                </ComboboxRow>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** A half-typed form came back. `onFresh`: the form takes photos, which a draft can't keep; drops any added since. */
export function DraftNotice({ draft, onFresh = null }) {
  const { language } = useLanguage();
  if (!draft?.restored) return null;
  const t = (key) => getTranslation(`stock.dashboard.${key}`, language);
  return (
    <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted px-4 py-2 text-sm text-foreground">
      <span>{t('draftRestored')}{onFresh ? ` ${t('draftPhotos')}` : ''}</span>
      <button type="button" onClick={() => { onFresh?.(); draft.startFresh(); }} className="rounded-lg font-semibold text-brand-primary underline-offset-4 hover:underline focus-ring">{t('startFresh')}</button>
    </div>
  );
}

export function AttachmentField({ label, accept = 'image/*,.pdf', onChange, file, hint, tc }) {
  const id = useId();
  // Same label and 36px row as the text inputs beside it, so the grid lines up.
  return (
    <div className="min-w-0">
      <Label htmlFor={id} className={FORM_LABEL_CLASS}>{label}{tc?.optional ? ` (${tc.optional})` : ''}</Label>
      <label className="flex h-9 min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-input bg-card px-4 text-sm transition-[border-color,box-shadow] focus-within:border-slate-400 focus-within:ring-2 focus-within:ring-brand-primary/15 dark:focus-within:border-slate-500">
        <input
          id={id}
          type="file"
          accept={accept}
          className="sr-only"
          onChange={(event) => onChange(event.target.files?.[0] || null)}
        />
        <UploadCloud className="h-4 w-4 shrink-0 text-brand-primary" aria-hidden="true" />
        <span className={`min-w-0 flex-1 truncate ${file ? 'text-foreground' : 'text-slate-400'}`}>{file ? file.name : (hint || tc.attachHint)}</span>
        <span className="shrink-0 text-xs font-medium text-muted-foreground">{file ? tc.replaceFile : tc.chooseFile}</span>
      </label>
    </div>
  );
}

export function FormSectionTitle({ icon: Icon, title, description }) {
  return (
    <div className="flex items-start gap-2">
      {Icon ? <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
      </div>
    </div>
  );
}

export function SuggestCombobox({ value, onChange, options = [], title, placeholder, className, onBlur, disabled, inputRef, hideEmpty = false, ...props }) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [mobileSearch, setMobileSearch] = useState('');
  const isMobile = useIsMobile();
  const activeRowRef = useRef(null);

  const current = String(value ?? '');
  const desktopNeedle = current.trim().toLowerCase();
  const mobileNeedle = mobileSearch.trim().toLowerCase();
  const needle = isMobile ? mobileNeedle : desktopNeedle;

  const filtered = useMemo(() => [...new Set((options || [])
    .filter((opt) => opt != null && String(opt).trim() !== '')
    .map((opt) => String(opt))
    .filter((opt) => (needle ? opt.toLowerCase().includes(needle) : true)))]
    .slice(0, MAX_RESULTS), [options, needle]);

  useEffect(() => { setActiveIndex(0); }, [needle, open]);

  useEffect(() => {
    if (open && activeRowRef.current) {
      activeRowRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, open]);

  const commit = useCallback((opt) => {
    onChange(String(opt));
    setOpen(false);
    setMobileSearch('');
  }, [onChange]);

  const handleChange = useCallback((e) => {
    onChange(e.target.value);
    if (!open && !isMobile) setOpen(true);
  }, [onChange, open, isMobile]);

  const handleFocus = useCallback(() => {
    if (isMobile) {
      setMobileSearch(current);
      setOpen(true);
    } else {
      setOpen(true);
    }
  }, [isMobile, current]);

  const handleKeyDown = useCallback((e) => {
    if (!open || isMobile) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter') {
      if (filtered.length > 0) {
        e.preventDefault();
        commit(filtered[activeIndex] ?? filtered[0]);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }, [open, isMobile, filtered, activeIndex, commit]);

  if (isMobile) {
    return (
      <>
        <Input
          ref={inputRef}
          value={current}
          readOnly
          onFocus={handleFocus}
          onClick={handleFocus}
          onBlur={onBlur}
          placeholder={placeholder}
          className={className || FORM_INPUT_CLASS}
          disabled={disabled}
          autoComplete="off"
          {...props}
        />
        <MobilePickerSheet
          open={open}
          onOpenChange={(v) => { setOpen(v); if (!v) setMobileSearch(''); }}
          title={title || placeholder || 'Select'}
          placeholder={placeholder || title || 'Search or type new...'}
          searchValue={mobileSearch}
          onSearchChange={(v) => { setMobileSearch(v); onChange(v); }}
          rows={filtered.map((opt) => ({ key: opt, value: opt }))}
          renderLabel={(row) => row.value}
          isSelected={(row) => row.value === current}
          onSelect={(row) => commit(row.value)}
          creatable
          hasExactMatch={filtered.some((opt) => opt.toLowerCase() === mobileSearch.trim().toLowerCase())}
          onCreate={(v) => commit(v)}
        />
      </>
    );
  }

  return (
    <Popover open={open && (filtered.length > 0 || (!hideEmpty && desktopNeedle.length > 0))} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Input
          ref={inputRef}
          value={current}
          onChange={handleChange}
          onFocus={handleFocus}
          onBlur={onBlur}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={className || FORM_INPUT_CLASS}
          disabled={disabled}
          autoComplete="off"
          {...props}
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        collisionPadding={8}
        className="min-w-[280px] w-[max(var(--radix-popover-trigger-width),320px)] max-h-[min(60vh,28rem)] p-1 overflow-hidden"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={() => setOpen(false)}
      >
        {filtered.length === 0 ? (
          <div className="px-4 py-4 text-center text-sm text-muted-foreground">No matches</div>
        ) : (
          <ScrollArea className="max-h-[min(60vh,28rem)]">
            <ul className="space-y-1 pr-1" role="listbox">
              {filtered.map((opt, i) => (
                <ComboboxRow
                  key={`${opt}-${i}`}
                  rowRef={i === activeIndex ? activeRowRef : null}
                  active={i === activeIndex}
                  selected={opt === current}
                  onSelect={() => commit(opt)}
                  onHover={() => setActiveIndex(i)}
                >
                  {opt}
                </ComboboxRow>
              ))}
            </ul>
          </ScrollArea>
        )}
      </PopoverContent>
    </Popover>
  );
}

function itemLabel(item) {
  const grade = item.grade ? ` · ${item.grade}` : '';
  const bag = item.unit_of_measure === 'bag' ? ' (Bag)'
    : item.unit_of_measure === 'sqft' ? ' (Stone)' : '';
  return `${item.sku} - ${item.name}${grade}${bag}`;
}

/**
 * Which godown stock moves at. Hidden while the company has only one: the
 * server then uses it anyway. `godowns`: suggestions.godowns.
 */
export function GodownSelect({ godowns, value, onChange, label, className = '', disabled = false }) {
  if (!godowns || godowns.length < 2) return null;
  return (
    <label className={`grid min-w-0 ${className}`}>
      <span className={FORM_LABEL_CLASS}>{label}</span>
      <SelectField value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={FORM_INPUT_CLASS}>
        {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </SelectField>
    </label>
  );
}

// Available stock summary for picker rows — helps distinguish near-duplicate
// SKUs (same name, different stock) at selection time. Display-only.
const promised = (item) => (Number(item.promised_qty) > 0 ? ` · ${Number(item.promised_qty).toLocaleString('en-IN')} promised` : '');

export function itemStockSummary(item) {
  // Stone is stocked in sqft; reading the box columns would tell a salesperson
  // "0 whole" for an item that has thousands of sqft on hand.
  if (item.unit_of_measure === 'sqft') {
    const sqft = Number(item.current_sqft ?? 0);
    const size = item.last_slab_size_label ? ` · last ${item.last_slab_size_label}` : '';
    return `${sqft.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${tr('sqft')}${size}${promised(item)}`;
  }
  const whole = Number(item.current_whole_qty ?? 0);
  const broken = Number(item.current_broken_qty ?? 0);
  const unit = item.unit_of_measure === 'bag' ? tr(countedUnit(item)) : tr('whole');
  const parts = [`${whole} ${unit}`];
  if (broken > 0) parts.push(tr`${broken} broken`);
  return parts.join(' · ') + promised(item);
}

export function ItemSuggestCombobox({ value, onChange, onItemSelect, items = [], placeholder, className, onBlur, disabled, fallbackLabel, ...props }) {
  const [open, setOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [mobileSearch, setMobileSearch] = useState('');
  const isMobile = useIsMobile();
  const activeRowRef = useRef(null);

  useEffect(() => {
    if (!isTyping) {
      const found = (items || []).find((i) => String(i.id) === String(value));
      setInputText(found ? itemLabel(found) : (fallbackLabel || ''));
    }
  }, [value, items, isTyping, fallbackLabel]);

  const desktopNeedle = isTyping ? inputText.trim().toLowerCase() : '';
  const mobileNeedle = mobileSearch.trim().toLowerCase();
  const needle = isMobile ? mobileNeedle : desktopNeedle;

  const filtered = useMemo(() => {
    return (items || [])
      .filter((i) => {
        if (!needle) return true;
        const sku = (i.sku || '').toLowerCase();
        const name = (i.name || '').toLowerCase();
        const grade = (i.grade || '').toLowerCase();
        return sku.includes(needle) || name.includes(needle) || grade.includes(needle);
      })
      .slice(0, MAX_RESULTS);
  }, [items, needle]);

  useEffect(() => { setActiveIndex(0); }, [needle, open]);

  useEffect(() => {
    if (open && activeRowRef.current) {
      activeRowRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, open]);

  const handleSelect = useCallback((item) => {
    setIsTyping(false);
    setInputText(itemLabel(item));
    setOpen(false);
    setMobileSearch('');
    onChange(String(item.id));
    onItemSelect?.(item);
  }, [onChange, onItemSelect]);

  const tryAutoSelect = useCallback(() => {
    const raw = inputText.trim().toLowerCase();
    if (!raw) return false;
    const exact = (items || []).find((i) => (i.sku || '').toLowerCase() === raw);
    if (exact) { handleSelect(exact); return true; }
    if (filtered.length === 1 && !isMobile) { handleSelect(filtered[0]); return true; }
    return false;
  }, [inputText, items, filtered, handleSelect, isMobile]);

  const handleChange = useCallback((e) => {
    setInputText(e.target.value);
    setIsTyping(true);
    if (!open) setOpen(true);
  }, [open]);

  const handleFocus = useCallback(() => {
    if (isMobile) {
      setMobileSearch('');
      setOpen(true);
    } else {
      setOpen(true);
    }
  }, [isMobile]);

  const handleKeyDown = useCallback((e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter') {
      if (open && filtered.length > 0) {
        e.preventDefault();
        handleSelect(filtered[activeIndex] ?? filtered[0]);
      }
    } else if (e.key === 'Tab') {
      tryAutoSelect();
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }, [open, filtered, activeIndex, handleSelect, tryAutoSelect]);

  const handleBlur = useCallback((e) => {
    tryAutoSelect();
    setIsTyping(false);
    onBlur?.(e);
  }, [onBlur, tryAutoSelect]);

  if (isMobile) {
    return (
      <>
        <Input
          value={inputText}
          readOnly
          onFocus={handleFocus}
          onClick={handleFocus}
          onBlur={onBlur}
          placeholder={placeholder}
          className={className || FORM_INPUT_CLASS}
          disabled={disabled}
          autoComplete="off"
          {...props}
        />
        <MobilePickerSheet
          open={open}
          onOpenChange={(v) => { setOpen(v); if (!v) setMobileSearch(''); }}
          title={placeholder || 'Select item'}
          placeholder="Search by SKU, name, grade..."
          searchValue={mobileSearch}
          onSearchChange={setMobileSearch}
          rows={filtered.map((it) => ({ key: it.id, item: it }))}
          renderLabel={(row) => (
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{itemLabel(row.item)}</span>
              <span className="text-xs text-muted-foreground">{itemStockSummary(row.item)}</span>
            </span>
          )}
          isSelected={(row) => String(row.item.id) === String(value)}
          onSelect={(row) => handleSelect(row.item)}
        />
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Input
          value={inputText}
          onChange={handleChange}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={className || FORM_INPUT_CLASS}
          disabled={disabled}
          autoComplete="off"
          {...props}
        />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        collisionPadding={8}
        className="min-w-[320px] w-[max(var(--radix-popover-trigger-width),420px)] max-h-[min(60vh,28rem)] p-1 overflow-hidden"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={() => setOpen(false)}
      >
        {filtered.length === 0 ? (
          <div className="px-4 py-4 text-center text-sm text-muted-foreground">No matches</div>
        ) : (
          <ScrollArea className="max-h-[min(60vh,28rem)]">
            <ul className="space-y-1 pr-1" role="listbox">
              {filtered.map((item, i) => (
                <ComboboxRow
                  key={item.id}
                  rowRef={i === activeIndex ? activeRowRef : null}
                  active={i === activeIndex}
                  selected={String(item.id) === String(value)}
                  onSelect={() => handleSelect(item)}
                  onHover={() => setActiveIndex(i)}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{itemLabel(item)}</span>
                    <span className="text-xs text-muted-foreground">{itemStockSummary(item)}</span>
                  </span>
                </ComboboxRow>
              ))}
            </ul>
          </ScrollArea>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The one field every form is built from: label, control, a note and the
 * mistake, always spaced the same. `children(field)` is the control, wrapped in
 * <FormControl>. `half`: short enough to share a line on a phone (FORM_GRID_CLASS).
 * `warn`: a caution about what was typed; `hint`: plain help.
 */
export function Field({ control, name, label, hint, warn, half = false, className = '', children }) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={`min-w-0 ${half ? 'half' : ''} ${className}`}>
          {label ? <FormLabel className={FORM_LABEL_CLASS}>{label}</FormLabel> : null}
          {children(field)}
          {warn ? <p role="status" className="text-xs text-amber-700 dark:text-amber-400">{warn}</p> : null}
          {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
          <FormMessage className="text-xs" />
        </FormItem>
      )}
    />
  );
}

export function SuggestComboboxField({ control, name, label, placeholder, options, className, disabled, onChangeExtra, hideEmpty, half }) {
  return (
    <Field control={control} name={name} label={label} half={half}>
      {(field) => (
        <FormControl>
          <SuggestCombobox
            value={field.value ?? ''}
            onChange={(v) => {
              field.onChange(v);
              onChangeExtra?.(v);
            }}
            onBlur={field.onBlur}
            options={options}
            title={label}
            placeholder={placeholder}
            className={className}
            disabled={disabled}
            hideEmpty={hideEmpty}
          />
        </FormControl>
      )}
    </Field>
  );
}

export function StockFormField({ control, name, label, placeholder, type = 'text', className, digitsOnly, invoiceChars, hint, warn, half, ...props }) {
  return (
    <Field control={control} name={name} label={label} hint={hint} warn={warn} half={half}>
      {(field) => (
        <FormControl>
          <Input
            {...field}
            value={field.value ?? ''}
            type={type}
            placeholder={placeholder}
            className={className || FORM_INPUT_CLASS}
            onChange={(e) => {
              if (digitsOnly) field.onChange(e.target.value.replace(/\D/g, ''));
              else if (invoiceChars) field.onChange(e.target.value.toUpperCase().replace(/[^A-Z0-9/-]/g, ''));
              else field.onChange(e);
            }}
            {...props}
          />
        </FormControl>
      )}
    </Field>
  );
}

/** `children`: the <option>s. */
export function SelectFormField({ control, name, label, placeholder, onChange, half, children }) {
  return (
    <Field control={control} name={name} label={label} half={half}>
      {(field) => (
        <FormControl>
          <SelectField value={field.value ?? ''} onChange={onChange ? (e) => onChange(e.target.value) : field.onChange} placeholder={placeholder} className={FORM_INPUT_CLASS}>
            {children}
          </SelectField>
        </FormControl>
      )}
    </Field>
  );
}

export function TextareaFormField({ control, name, label, rows = 2 }) {
  return (
    <Field control={control} name={name} label={label}>
      {(field) => (
        <FormControl>
          <Textarea {...field} value={field.value ?? ''} rows={rows} className={`${FORM_INPUT_CLASS} shadow-none`} />
        </FormControl>
      )}
    </Field>
  );
}

/** The save key on a submit button, as this device's keyboard names it. */
export function SaveKey() {
  const [mod, setMod] = useState('Ctrl');
  useEffect(() => { if (/mac|iphone|ipad/i.test(navigator.platform)) setMod('⌘'); }, []);
  return <kbd aria-hidden="true" className="hidden rounded-lg bg-white/20 px-2 font-sans text-[11px] font-medium sm:inline">{mod} ↵</kbd>;
}

// Saved customers from /api/stock/form-suggestions for `query` (a query
// string, '' for none), 300 ms after it settles. `fresh` is false while the
// answer on hand is for an earlier query.
function useCustomerLookup(query) {
  const [result, setResult] = useState({ query: '', customers: [] });
  useEffect(() => {
    if (!query || query === result.query) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/stock/form-suggestions?${query}`, { cache: 'no-store', signal: controller.signal });
        setResult({ query, customers: res.ok ? (await res.json()).customers || [] : [] });
      } catch {
        // Aborted, or offline: suggestions are a convenience, the name stays typeable.
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, result.query]);
  return useMemo(
    () => ({ customers: query ? result.customers : [], fresh: !!query && result.query === query }),
    [query, result]
  );
}

// Phone first, then the customer. The name box suggests the customers already
// saved on that number; when the number has none (or none is typed yet) it
// searches saved customers by name, shown with their phone. Picking one sends
// its id, so the sale goes to that customer even from a new number. Any other
// name can still be typed: the server saves it as a separate customer.
export function CustomerPhoneNameFields({ form, phoneLabel, nameLabel, autoFocus = false }) {
  const [phone, name] = useWatch({ control: form.control, name: ['customerPhoneNumber', 'customerName'] });
  const key = phoneKey(phone);
  const needle = String(name ?? '').trim().replace(/\s+/g, ' ');

  const onPhone = useCustomerLookup(key.length === 10 ? `phone=${key}` : '');
  const phoneHasNone = key.length !== 10 || (onPhone.fresh && onPhone.customers.length === 0);
  const byName = useCustomerLookup(phoneHasNone && needle.length >= 2 ? `customerName=${encodeURIComponent(needle)}` : '');

  // Label -> customer. On a number every row shares the phone, so the name is
  // enough; a name search shows the phone to tell same-named customers apart.
  const options = useMemo(() => {
    const map = new Map();
    const usePhone = onPhone.fresh && onPhone.customers.length > 0;
    for (const c of usePhone ? onPhone.customers : byName.customers) {
      const label = usePhone || !c.phone ? c.name : `${c.name} · ${c.phone}`;
      if (!map.has(label)) map.set(label, c);
    }
    return map;
  }, [onPhone, byName]);

  const pick = useCallback((customer) => {
    const opts = { shouldDirty: true, shouldValidate: true };
    form.setValue('customerName', customer.name, opts);
    form.setValue('customerId', String(customer.id), opts);
    if (!String(form.getValues('customerPhoneNumber') || '').trim() && customer.phone) {
      form.setValue('customerPhoneNumber', customer.phone, opts);
    }
  }, [form]);

  // One customer on the number and no name yet: fill it in, once per number,
  // so clearing the name to type a different one sticks.
  const filledFor = useRef('');
  useEffect(() => {
    if (key.length !== 10) { filledFor.current = ''; return; } // cleared, e.g. form reset after saving
    if (!onPhone.fresh || filledFor.current === key) return;
    filledFor.current = key;
    if (onPhone.customers.length === 1 && !String(form.getValues('customerName') || '').trim()) {
      pick(onPhone.customers[0]);
    }
  }, [onPhone, key, form, pick]);

  return (
    <>
      <StockFormField control={form.control} name="customerPhoneNumber" label={phoneLabel} placeholder="+91 9876543210" type="tel" autoFocus={autoFocus} />
      <SuggestComboboxField
        control={form.control}
        name="customerName"
        label={nameLabel}
        options={[...options.keys()]}
        hideEmpty
        onChangeExtra={(value) => {
          const customer = options.get(value);
          // Typing over a picked name makes it a new entry again.
          if (customer) pick(customer);
          else form.setValue('customerId', '', { shouldDirty: true });
        }}
      />
    </>
  );
}

export function StockMoneyField({ control, name, label, hint, half, placeholder = '0.00' }) {
  return (
    <Field control={control} name={name} label={label} hint={hint} half={half}>
      {(field) => (
        <div className="relative">
          <span className="pointer-events-none absolute left-4 top-1/2 z-10 -translate-y-1/2 text-sm text-muted-foreground" aria-hidden="true">₹</span>
          <FormControl>
            <Input {...field} value={field.value ?? ''} type="number" min="0" step="0.01" placeholder={placeholder} className={`${FORM_INPUT_CLASS} pl-8`} />
          </FormControl>
        </div>
      )}
    </Field>
  );
}

/** The device's own picker, like every other date in the app. An edited dispatch carries its time too: kept unless the day changes. */
export function StockDateField({ control, name, label, half }) {
  return (
    <Field control={control} name={name} label={label} half={half}>
      {(field) => (
        <FormControl>
          <Input {...field} type="date" value={String(field.value || '').slice(0, 10)} className={`${FORM_INPUT_CLASS} ${field.value ? '' : 'text-muted-foreground'}`} />
        </FormControl>
      )}
    </Field>
  );
}
