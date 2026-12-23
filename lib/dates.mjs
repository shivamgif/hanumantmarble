// How the staff app writes a date: "5 Nov 2026", on India's calendar, on every
// screen. Printed documents and spreadsheet exports keep their numeric dates.

function write(value, options, locale) {
  if (value == null || value === '') return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  // A bare day ('2026-11-05') is that day everywhere, not a moment in UTC.
  const timeZone = /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'UTC' : 'Asia/Kolkata';
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone, ...options }).format(date);
}

/** "5 Nov 2026"; `year: false` → "5 Nov". '' for no date. */
export const formatDay = (value, { year = true, locale = 'en-IN' } = {}) => write(value, year ? { year: 'numeric' } : {}, locale);

/** "5 Nov 2026, 4:05 pm"; `year: false` → "5 Nov, 4:05 pm". */
export const formatDayTime = (value, { year = true, locale = 'en-IN' } = {}) =>
  write(value, { ...(year ? { year: 'numeric' } : {}), hour: 'numeric', minute: '2-digit' }, locale);
