'use client';
// The two cards of widgets.js that draw a chart, apart so Recharts is not in the page's first load.
import { useMemo } from 'react';
import { ResponsiveContainer, LineChart, Line, BarChart, Bar, ReferenceLine, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip } from 'recharts';
import { ChevronRight } from 'lucide-react';
import { SelectField } from '@/components/ui/select';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation } from '@/lib/translations';
import { AnalyticsCard, EmptyState, TrendCapsule, formatBucketLabel, formatBucketLong, formatCompactINR, formatCompactNumber, formatINR, formatRangeLabel, paceAdjustedTarget } from '../../components/dashboard-ui';
import { deriveSpotlight } from '../lib/spotlight.mjs';
import { ACTIVE_DOT, BAR, BAR_CURSOR, CHART_MARGIN, DataTable, GRID, KitTooltip, LINE_CURSOR, Legend, SERIES, X_AXIS, Y_AXIS, useTableView } from './chart-kit';
import { formatMonthKey, useMeText } from './widgets';

// Six calendar months as bars on the shared chart kit. The current month is
// still filling, so a faint bar behind it shows where it lands at today's
// rate - a month a third done shouldn't read as the worst on the chart. The
// goal is a dashed line.
export function MyTrend({ rows, goal, projected }) {
  const { t, locale } = useMeText();
  const [table, tableButton] = useTableView();
  const data = rows.map((r) => ({
    month: formatMonthKey(r.monthKey, locale),
    value: Number(r.totalValue || 0),
    pace: r.isCurrent && projected > r.totalValue ? projected : null,
    orders: Number(r.dispatchCount || 0),
    isCurrent: Boolean(r.isCurrent),
  }));
  const hasPace = data.some((d) => d.pace != null);
  const paceColor = 'color-mix(in srgb, var(--series-1) 28%, transparent)';

  return (
    <AnalyticsCard
      title={t('trendTitle')}
      subtitle={t('trendSubtitle')}
      topRight={
        <>
          <Legend
            items={[
              { label: t('dispatchValue'), color: SERIES[0] },
              ...(hasPace ? [{ label: t('legendPace'), color: paceColor }] : []),
              ...(goal > 0 ? [{ label: t('goalLine'), color: 'var(--chart-axis)', kind: 'line' }] : []),
            ]}
          />
          {tableButton}
        </>
      }
    >
      {table ? (
        <DataTable
          columns={[
            { key: 'month', label: t('colDate') },
            { key: 'value', label: t('dispatchValue'), format: formatINR },
            { key: 'orders', label: t('dispatches') },
          ]}
          rows={data}
        />
      ) : (
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} debounce={50}>
            {/* barGap -100%: the pace bar sits exactly behind this month's bar. */}
            <BarChart data={data} margin={CHART_MARGIN} barGap="-100%">
              <CartesianGrid {...GRID} />
              <XAxis dataKey="month" {...X_AXIS} />
              <YAxis {...Y_AXIS} tickFormatter={formatCompactINR} />
              <RechartsTooltip
                cursor={BAR_CURSOR}
                content={(props) => {
                  const row = props.payload?.[0]?.payload;
                  return (
                    <KitTooltip
                      {...props}
                      payload={props.payload?.filter((p) => p.dataKey === 'value')}
                      formatter={formatINR}
                      hint={row ? [
                        t('orders', { n: row.orders }),
                        row.isCurrent ? t('inProgress') : null,
                        row.pace != null ? t('atPace', { amount: formatCompactINR(row.pace), pct: goal > 0 ? Math.round((row.pace / goal) * 100) : '—' }) : null,
                      ].filter(Boolean).join(' · ') : null}
                    />
                  );
                }}
              />
              {hasPace ? <Bar dataKey="pace" name={t('legendPace')} fill={paceColor} {...BAR} isAnimationActive={false} /> : null}
              <Bar dataKey="value" name={t('dispatchValue')} fill={SERIES[0]} {...BAR} />
              {goal > 0 ? <ReferenceLine y={goal} stroke="var(--chart-axis)" strokeDasharray="4 4" ifOverflow="extendDomain" /> : null}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </AnalyticsCard>
  );
}

// Individual salesperson view. Derived entirely from the payload the Team tab
// already has: salespersonTrend carries every salesperson x month row (no LIMIT),
// so no extra fetch is needed to scope down to one person.
export function SalespersonSpotlight({ trend, ranking, goals, selected, onSelect, range, onDrill }) {
  const { language } = useLanguage();
  const t = (key) => getTranslation(`stock.analytics.${key}`, language);

  const { roster, active, series, totals, rank, outOf, rankRow, goalRow } = useMemo(
    () => deriveSpotlight(trend, ranking, goals, selected),
    [trend, ranking, goals, selected]
  );

  if (roster.length === 0) {
    return (
      <AnalyticsCard title={t('spotlightTitle')} subtitle={t('spotlightSubtitle')}>
        <EmptyState label={t('noData')} />
      </AnalyticsCard>
    );
  }

  const growthRatio = rankRow?.growth_ratio != null ? Number(rankRow.growth_ratio) : null;
  const consistency = rankRow?.consistency_score != null ? Number(rankRow.consistency_score) : null;
  const goal = Number(goalRow?.goal || 0);
  const goalActual = Number(goalRow?.actual || 0);
  const goalPct = goal > 0 ? (goalActual / goal) * 100 : 0;
  const expected = paceAdjustedTarget(goal);
  const expectedPct = goal > 0 ? (expected / goal) * 100 : 0;
  const behindPace = goalActual < expected;

  const stats = [
    { label: t('revenue'), value: formatCompactINR(totals.revenue) },
    { label: t('units'), value: formatCompactNumber(totals.qty) },
    { label: t('dispatchesShort'), value: formatCompactNumber(totals.shipments) },
    { label: t('consistencyScore'), value: consistency != null ? Math.round(consistency) : '—' },
  ];

  return (
    <AnalyticsCard
      title={t('spotlightTitle')}
      subtitle={t('spotlightSubtitle')}
      contextBar={`${formatRangeLabel(range)} · ${rank != null ? `${t('rank')} ${rank} ${t('ofLabel')} ${outOf}` : t('noData')}`}
      topRight={
        <label className="flex items-center gap-2">
          {onDrill && active ? (
            <button
              type="button"
              onClick={() => onDrill({ title: active, filter: { salesperson: active }, by: 'customer' })}
              className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-ring"
            >
              {t('details')} <ChevronRight className="h-3 w-3" />
            </button>
          ) : null}
          <span className="sr-only">{t('selectSalesperson')}</span>
          <SelectField
            value={active || ''}
            onChange={(e) => onSelect?.(e.target.value)}
            className="max-w-[14rem] rounded-lg border border-border bg-card px-4 py-2 text-xs font-bold text-slate-900 dark:text-slate-100 focus-ring"
          >
            {roster.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </SelectField>
        </label>
      }
    >
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <p className="text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate">{active}</p>
        {growthRatio != null ? <TrendCapsule value={growthRatio * 100} isPositive={growthRatio >= 0} /> : null}
        <span className="text-xs font-medium text-slate-400">{t('growthVsLastPeriod')}</span>
      </div>

      <div className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-lg border border-border/60 bg-muted/30 px-4 py-2">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{s.label}</p>
            <p className="mt-1 text-lg font-bold font-sans tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">{s.value}</p>
          </div>
        ))}
      </div>

      {goal > 0 ? (
        <div className="space-y-1 mb-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('salesPace')}</span>
            <span className={`text-xs font-bold tabular-nums ${behindPace ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
              {Math.round(goalPct)}%{behindPace ? ` · ${t('behindPace')}` : ''}
            </span>
          </div>
          <div className="relative h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className={`absolute top-0 left-0 h-full rounded-full ${behindPace ? 'bg-rose-500' : 'bg-emerald-500'}`}
              style={{ width: `${Math.min(100, goalPct)}%` }}
            />
            <div
              className="absolute top-0 h-full w-0.5 bg-slate-900 dark:bg-slate-100 opacity-60"
              style={{ left: `${Math.min(100, expectedPct)}%` }}
              title={`${t('expectedPace')} ${Math.round(expectedPct)}%`}
            />
          </div>
          <p className="text-[11px] font-bold text-slate-400 tabular-nums">
            {formatCompactINR(goalActual)} / {formatCompactINR(goal)} · {t('expectedPace')} {formatCompactINR(expected)}
          </p>
        </div>
      ) : (
        <p className="mb-4 text-xs font-medium text-slate-400">{t('noGoal')}</p>
      )}

      {series.length === 0 ? (
        <EmptyState label={t('noData')} />
      ) : (
        <div className="h-[220px]">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} debounce={50}>
            {/* ponytail: only buckets with sales are plotted; zero-fill if day ranges look gappy. */}
            <LineChart data={series} margin={CHART_MARGIN}>
              <CartesianGrid {...GRID} />
              <XAxis dataKey="bucket" {...X_AXIS} tickFormatter={(v) => formatBucketLabel(v, range?.bucket)} />
              <YAxis {...Y_AXIS} tickFormatter={formatCompactINR} />
              <RechartsTooltip cursor={LINE_CURSOR} content={<KitTooltip formatter={formatINR} labelFormatter={(v) => formatBucketLong(v, range?.bucket)} />} />
              <Line
                type="monotone"
                dataKey="revenue"
                name={t('revenue')}
                stroke={SERIES[0]}
                strokeWidth={2}
                dot={series.length <= 12 ? { r: 2.5, fill: SERIES[0], strokeWidth: 0 } : false}
                activeDot={ACTIVE_DOT}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </AnalyticsCard>
  );
}
