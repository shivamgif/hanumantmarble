'use client';

import { useState } from 'react';
import { DayPicker } from 'react-day-picker';
import { hi } from 'date-fns/locale/hi';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { istToday } from '@/lib/attendance.mjs';
import { phraseLocale, tr } from '@/lib/translations';

// The staff app's one calendar. Dates go in and out as "YYYY-MM-DD", months as "YYYY-MM".
// Tapping the month's name swaps the days for the twelve months, so a date years
// back is a few taps away; the panel keeps its size throughout.

const noon = (iso) => new Date(`${iso.length === 7 ? `${iso}-01` : iso}T12:00`);
const isoMonth = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
const isoDay = (date) => `${isoMonth(date)}-${String(date.getDate()).padStart(2, '0')}`;
const monthName = (date, month) => date.toLocaleDateString(phraseLocale(), { month, ...(month === 'long' ? { year: 'numeric' } : {}) });

function Header({ title, onTitle, open, onStep, canBack, canForward, unit }) {
  const arrow = 'flex h-9 w-9 items-center justify-center rounded-full text-brand-primary transition-colors hover:bg-muted active:bg-muted focus-ring disabled:pointer-events-none disabled:opacity-30 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';
  return (
    <div className="flex items-center justify-between pb-1 pl-2">
      {onTitle ? (
        <button type="button" onClick={onTitle} aria-expanded={open} title={tr('Choose a month')} className="-ml-1 flex min-h-9 items-center gap-1 rounded-lg px-1 text-[15px] font-semibold text-foreground transition-colors hover:bg-muted focus-ring">
          <span aria-live="polite">{title}</span>
          <ChevronDown aria-hidden="true" className={`h-4 w-4 text-brand-primary transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
        </button>
      ) : <span className="text-[15px] font-semibold tabular-nums text-foreground" aria-live="polite">{title}</span>}
      <div className="flex">
        <button type="button" className={arrow} disabled={!canBack} onClick={() => onStep(-1)} aria-label={unit === 'year' ? tr('Previous year') : tr('Previous month')}><ChevronLeft className="h-5 w-5" /></button>
        <button type="button" className={arrow} disabled={!canForward} onClick={() => onStep(1)} aria-label={unit === 'year' ? tr('Next year') : tr('Next month')}><ChevronRight className="h-5 w-5" /></button>
      </div>
    </div>
  );
}

function Months({ year, value, now, min, max, onPick, className }) {
  return (
    <div className={cn('grid grid-cols-3 gap-1', className)}>
      {Array.from({ length: 12 }, (_, index) => {
        const month = `${year}-${String(index + 1).padStart(2, '0')}`;
        const on = month === value;
        return (
          <button
            key={month}
            type="button"
            aria-pressed={on}
            aria-label={monthName(noon(month), 'long')}
            disabled={Boolean((min && month < min.slice(0, 7)) || (max && month > max.slice(0, 7)))}
            onClick={() => onPick(month)}
            className={`min-h-11 rounded-xl px-3 text-sm transition-colors focus-ring disabled:pointer-events-none disabled:opacity-30 ${
              on ? 'bg-primary font-semibold text-primary-foreground' : `hover:bg-muted ${month === now ? 'font-semibold text-brand-primary' : 'text-foreground'}`}`}
          >
            {monthName(noon(month), 'short')}
          </button>
        );
      })}
    </div>
  );
}

/** A year of months to choose one from. */
export function MonthGrid({ value, onSelect, min, max }) {
  const now = istToday().slice(0, 7);
  const [year, setYear] = useState(Number((value || now).slice(0, 4)));
  return (
    <div className="w-64 p-3">
      <Header
        title={year} unit="year" onStep={(n) => setYear(year + n)}
        canBack={!min || year > Number(min.slice(0, 4))} canForward={!max || year < Number(max.slice(0, 4))}
      />
      <Months year={year} value={value} now={now} min={min} max={max} onPick={onSelect} />
    </div>
  );
}

export function Calendar({ value, onSelect, min, max, today = istToday() }) {
  const [month, setMonth] = useState(() => noon(value || (max && max < today ? max : today)));
  const [picking, setPicking] = useState(false);
  const shown = isoMonth(month);
  const reach = picking ? 4 : 7; // steps by a year while the months are open
  return (
    <div className="w-[304px] p-3">
      <Header
        title={monthName(month, 'long')} onTitle={() => setPicking(!picking)} open={picking} unit={picking ? 'year' : 'month'}
        onStep={(n) => setMonth(new Date(month.getFullYear() + (picking ? n : 0), month.getMonth() + (picking ? 0 : n), 1, 12))}
        canBack={!min || shown.slice(0, reach) > min.slice(0, reach)} canForward={!max || shown.slice(0, reach) < max.slice(0, reach)}
      />
      {picking ? (
        <Months
          year={month.getFullYear()} value={shown} now={today.slice(0, 7)} min={min} max={max}
          onPick={(next) => { setMonth(noon(next)); setPicking(false); }} className="h-[268px] animate-fade-in"
        />
      ) : (
        <DayPicker
          mode="single" autoFocus required hideNavigation fixedWeeks showOutsideDays weekStartsOn={1}
          locale={phraseLocale() === 'hi-IN' ? hi : undefined}
          selected={value ? noon(value) : undefined} onSelect={(date) => onSelect(isoDay(date))}
          month={month} onMonthChange={setMonth} today={noon(today)}
          disabled={[...(min ? [{ before: noon(min) }] : []), ...(max ? [{ after: noon(max) }] : [])]}
          classNames={{
            month_caption: 'sr-only',
            month_grid: 'w-full border-collapse',
            weekdays: 'flex',
            weekday: 'h-7 w-10 text-center text-xs font-medium leading-7 text-muted-foreground',
            week: 'flex',
            day: 'h-10 w-10 p-0',
            day_button: 'flex h-10 w-10 items-center justify-center rounded-full text-[15px] tabular-nums text-foreground transition-colors hover:bg-muted focus-ring',
            selected: '[&>button]:!bg-primary [&>button]:font-semibold [&>button]:!text-primary-foreground',
            today: '[&>button]:font-semibold [&>button]:text-brand-primary',
            // The neighbours' days only hold the sixth row open, so the panel never changes height.
            outside: 'invisible',
            disabled: '[&>button]:pointer-events-none [&>button]:opacity-30',
          }}
        />
      )}
    </div>
  );
}
