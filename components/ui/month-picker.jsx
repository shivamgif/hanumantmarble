'use client';

// `<input type="month">` degrades to a bare text box in Safari and Firefox,
// so this is a real picker: a year of months on the existing Popover.
import { useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { cn } from '@/lib/utils';
import { phraseLocale, tr } from '@/lib/translations';
import { PILL_BUTTON_CLASS } from '@/app/stock/lib/stock-utils';
import { MonthGrid } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/** value / onChange use "YYYY-MM"; max is an optional "YYYY-MM" ceiling. */
export function MonthPicker({ value, onChange, max, className, disabled }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled} className={cn(PILL_BUTTON_CLASS, className)}>
          <CalendarDays aria-hidden="true" />
          {value ? new Date(`${value}-01T12:00`).toLocaleDateString(phraseLocale(), { month: 'short', year: 'numeric' }) : tr('Choose a month')}
        </button>
      </PopoverTrigger>
      <PopoverContent solid className="w-auto p-0" align="start">
        <MonthGrid value={value} max={max} onSelect={(month) => { onChange(month); setOpen(false); }} />
      </PopoverContent>
    </Popover>
  );
}
