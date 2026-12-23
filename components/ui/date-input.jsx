'use client';

import { forwardRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { cn } from '@/lib/utils';
import { istToday } from '@/lib/attendance.mjs';
import { tr } from '@/lib/translations';
import { FORM_INPUT_CLASS } from '@/app/stock/lib/stock-utils';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

const focusDay = (event) => {
  event.preventDefault();
  event.currentTarget.querySelector('[role="grid"] button[tabindex="0"]')?.focus({ preventScroll: true });
};

/**
 * Every date in the staff app. It stays a real date input: with a keyboard you
 * type the day straight in, and on a phone a tap opens the phone's own picker,
 * which nothing beats there. With a mouse its icon opens the app's calendar
 * instead of the browser's (.date-input in globals.css hides that one).
 *
 * Takes and reports values like any input: `onChange` gets an event with
 * `target.value` as "YYYY-MM-DD". `className` sizes the field.
 */
export const DateInput = forwardRef(function DateInput({ value, onChange, min, max, required, disabled, className, ...props }, ref) {
  const [open, setOpen] = useState(false);
  const today = istToday();
  const pick = (next) => {
    onChange({ target: { name: props.name, value: next } });
    setOpen(false);
  };
  const inReach = (!min || today >= min) && (!max || today <= max);
  const link = 'min-h-9 rounded-lg px-2 text-[13px] font-semibold text-brand-primary transition-colors hover:bg-muted focus-ring';
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <span className={cn('date-input relative block w-full', className)}>
          <input
            ref={ref} type="date" value={value || ''} onChange={onChange} min={min || undefined} max={max || undefined}
            required={required} disabled={disabled} {...props}
            className={`${FORM_INPUT_CLASS} !pr-10 disabled:opacity-50 ${value ? '' : 'text-muted-foreground'}`}
          />
          <PopoverTrigger asChild>
            <button type="button" disabled={disabled} aria-label={tr('Open calendar')}
              className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-xl text-muted-foreground transition-colors hover:text-foreground focus-ring disabled:opacity-50 aria-expanded:text-brand-primary [@media(pointer:coarse)]:pointer-events-none">
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
            </button>
          </PopoverTrigger>
        </span>
      </PopoverAnchor>
      {/* Above the confirm dialogs too, which ask for dates. The focus goes to the day here, not only in
          the calendar: a sheet around this field takes it back until the popover has opened. */}
      <PopoverContent solid align="end" className="z-[10000] w-auto p-0" onOpenAutoFocus={focusDay}>
        <Calendar value={value} min={min} max={max} onSelect={pick} />
        {inReach || (value && !required) ? (
          <div className="flex justify-between border-t border-border px-3 py-1.5">
            {value && !required ? <button type="button" className={link} onClick={() => pick('')}>{tr('Clear')}</button> : <span />}
            {inReach ? <button type="button" className={link} onClick={() => pick(today)}>{tr('Today')}</button> : null}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
});
