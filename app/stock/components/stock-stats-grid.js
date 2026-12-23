// What is on hand, by division. No grand total: bags, pieces and sqft don't add up.
export function StockStatsGrid({ divisions, pending, scoped, allLabel }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      {scoped && <span className="text-xs font-medium text-muted-foreground">{allLabel}</span>}
      {/* Phones: one line that scrolls sideways, so the list starts higher. */}
      <dl className="flex min-w-0 gap-x-4 gap-y-1 scrollbar-none max-sm:overflow-x-auto sm:flex-wrap">
        {divisions.map(({ label, division, value, unit }) => (
          <div key={label} className="flex shrink-0 items-baseline gap-x-1.5 whitespace-nowrap">
            <dt className="text-xs text-slate-500 dark:text-slate-400">{division}</dt>
            <dd className="text-sm font-semibold leading-tight tabular-nums text-slate-900 dark:text-slate-50">
              {value.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
              <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">{unit}</span>
            </dd>
          </div>
        ))}
      </dl>
      {pending.length ? <dl className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {pending.map(({ label, value, icon: Icon }) => (
          <div key={label} className="flex items-center gap-2">
            <Icon className="h-4 w-4 shrink-0 text-slate-400" strokeWidth={1.75} aria-hidden="true" />
            <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
            <dd className="text-sm font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl> : null}
    </div>
  );
}
