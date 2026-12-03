// What is on hand, by division. No grand total: boxes, bags and sqft don't add up.
export function StockStatsGrid({ divisions, pending }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2">
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        {divisions.map(({ label, value, isBag, isSqft }) => (
          <div key={label}>
            <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
            <dd className="text-lg font-semibold leading-tight tabular-nums text-slate-900 dark:text-slate-50">
              {value.toLocaleString('en-IN')}
              {isBag || isSqft ? <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">{isBag ? 'bags' : 'sqft'}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
      <dl className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {pending.map(({ label, value, icon: Icon }) => (
          <div key={label} className="flex items-center gap-2">
            <Icon className="h-4 w-4 shrink-0 text-slate-400" strokeWidth={1.75} aria-hidden="true" />
            <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
            <dd className="text-sm font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
