'use client';
// Release B2: the filter bar, branch comparison, the daily sales calendar,
// counter pickup vs delivery, product mix and returns per brand.
import { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, ResponsiveContainer, Treemap, Tooltip as RechartsTooltip } from 'recharts';
import { X } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation } from '@/lib/translations';
import { bucketSlice } from '@/lib/analytics-range.mjs';
import { AnalyticsCard, EmptyState, formatBucketLabel, formatBucketLong, formatCompactINR, formatINR } from '../../components/dashboard-ui';
import { BAR, BAR_CURSOR, BAR_GAP, CHART_MARGIN, DataTable, GRID, KitTooltip, Legend, OTHER, RankedBars, SERIES, X_AXIS, Y_AXIS, useTableView } from './chart-kit';

const useT = () => {
  const { language } = useLanguage();
  return (key) => getTranslation(`stock.analytics.${key}`, language);
};
const num = (v) => Number(v || 0);
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Colour follows the entity: its place in the range's full, unfiltered list
// (alphabetical), so filtering never repaints the ones left. Past eight: Other.
const colorOf = (list = []) => (name) => {
  const i = list.indexOf(name);
  return i >= 0 && i < SERIES.length ? SERIES[i] : OTHER;
};

/** Branch / division / salesperson, next to the date range. Native selects. */
export function FilterBar({ options, value, onChange }) {
  const t = useT();
  const fields = [
    { key: 'branch', label: t('dim_branch'), list: options?.branches },
    { key: 'division', label: t('dim_division'), list: options?.divisions },
    { key: 'salesperson', label: t('dim_salesperson'), list: options?.salespeople },
  ];
  const active = fields.some((f) => value[f.key]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {fields.map((f) => (
        <label key={f.key} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="sr-only">{f.label}</span>
          <select
            value={value[f.key] || ''}
            onChange={(e) => onChange({ ...value, [f.key]: e.target.value })}
            className={`h-8 max-w-[12rem] rounded-lg border bg-card px-2 text-xs focus-ring ${value[f.key] ? 'border-primary text-foreground' : 'border-border text-muted-foreground'}`}
          >
            <option value="">{`${f.label}: ${t('all')}`}</option>
            {/* A value from the URL that is not in this range still shows as chosen. */}
            {[...new Set([...(f.list || []), value[f.key]].filter(Boolean))].map((v) => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
        </label>
      ))}
      {active ? (
        <button type="button" onClick={() => onChange({})} className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-ring">
          <X className="h-3.5 w-3.5" />
          {t('clearFilters')}
        </button>
      ) : null}
      {active ? <span className="text-[11px] text-muted-foreground">{t('filterScope')}</span> : null}
    </div>
  );
}

/** Net sales per bucket, stacked by branch; the table compares the branches. */
export function BranchComparisonChart({ rows, buckets, branches, range, onDrill }) {
  const t = useT();
  const [table, tableButton] = useTableView();
  const bucket = range?.bucket || 'month';
  const long = (v) => formatBucketLong(v, bucket);
  const color = colorOf(branches);
  const { data, totals } = useMemo(() => {
    const byBucket = new Map(buckets.map((b) => [b, { bucket: b }]));
    const totalsMap = new Map();
    for (const r of rows || []) {
      const row = byBucket.get(r.bucket) || byBucket.set(r.bucket, { bucket: r.bucket }).get(r.bucket);
      row[r.branch] = (row[r.branch] || 0) + num(r.sales) - num(r.returns);
      const tot = totalsMap.get(r.branch) || { branch: r.branch, invoices: 0, sales: 0, returns: 0 };
      tot.invoices += num(r.invoices);
      tot.sales += num(r.sales);
      tot.returns += num(r.returns);
      totalsMap.set(r.branch, tot);
    }
    const list = [...totalsMap.values()]
      .map((r) => ({ ...r, net: r.sales - r.returns, avgBill: r.invoices > 0 ? r.sales / r.invoices : null }))
      .sort((a, b) => b.net - a.net);
    return { data: [...byBucket.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)), totals: list };
  }, [rows, buckets]);

  if (!totals.length) return <AnalyticsCard title={t('branchComparison')}><EmptyState label={t('noData')} /></AnalyticsCard>;
  // Stack order: fixed by the branch list, so a branch keeps its place and colour.
  const stack = [...totals].sort((a, b) => (branches || []).indexOf(a.branch) - (branches || []).indexOf(b.branch));
  const drill = onDrill ? (b, branch) => onDrill({ title: `${branch} · ${long(b)}`, filter: { ...bucketSlice(b, bucket, range), branch }, by: 'division' }) : undefined;
  const top = totals[0];
  const all = totals.reduce((s, r) => s + r.net, 0);
  return (
    <AnalyticsCard
      title={t('branchComparison')}
      subtitle={t('branchComparisonSubtitle')}
      topRight={tableButton}
      contextBar={all > 0 ? `${top.branch}: ${Math.round((top.net / all) * 100)}% ${t('ofSales')}${onDrill ? ` · ${t('clickToDrill')}` : ''}` : null}
    >
      {table ? (
        <DataTable
          columns={[
            { key: 'branch', label: t('dim_branch') },
            { key: 'invoices', label: capital(t('dispatchesUnit')) },
            { key: 'avgBill', label: t('avgBill'), format: (v) => (v == null ? '—' : formatINR(v)) },
            { key: 'sales', label: t('salesGross'), format: formatINR },
            { key: 'returns', label: t('returns'), format: formatINR },
            { key: 'net', label: t('netSales'), format: formatINR },
          ]}
          rows={totals}
          onRow={onDrill ? (r) => onDrill({ title: r.branch, filter: { branch: r.branch }, by: 'division' }) : undefined}
        />
      ) : (
        <>
          <div className="mb-3">
            <Legend items={stack.map((r) => ({ label: r.branch, color: color(r.branch) }))} />
          </div>
          <div className={`h-72 w-full ${drill ? 'cursor-pointer' : ''}`}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} debounce={50}>
              <BarChart data={data} margin={CHART_MARGIN} barGap={BAR_GAP}>
                <CartesianGrid {...GRID} />
                <XAxis dataKey="bucket" {...X_AXIS} tickFormatter={(v) => formatBucketLabel(v, bucket)} />
                <YAxis {...Y_AXIS} tickFormatter={formatCompactINR} />
                <RechartsTooltip cursor={BAR_CURSOR} content={<KitTooltip labelFormatter={long} formatter={(v) => formatINR(v)} />} />
                {stack.map((r, i) => (
                  <Bar
                    key={r.branch}
                    dataKey={r.branch}
                    name={r.branch}
                    stackId="b"
                    fill={color(r.branch)}
                    stroke="rgb(var(--card))"
                    strokeWidth={1}
                    maxBarSize={BAR.maxBarSize}
                    radius={i === stack.length - 1 ? BAR.radius : undefined}
                    onClick={drill ? (d) => drill(d.payload.bucket, r.branch) : undefined}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </AnalyticsCard>
  );
}

// Monday-first weeks for the calendar, from the range's first to last day.
function calendarWeeks(from, to) {
  const start = new Date(`${from}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  const end = new Date(`${to}T00:00:00Z`);
  const weeks = [];
  for (const d = new Date(start); d <= end; ) {
    const week = [];
    for (let i = 0; i < 7; i++, d.setUTCDate(d.getUTCDate() + 1)) week.push(d.toISOString().slice(0, 10));
    weeks.push(week);
  }
  return weeks;
}

// Five steps of one hue for "how much sold that day"; an empty day is the muted cell.
const STEPS = [0.2, 0.4, 0.6, 0.8, 1];

/** Every day of the range as a cell, darker for more sales. A day opens its sales. */
export function SalesCalendar({ days, range, onDrill }) {
  const t = useT();
  const [hover, setHover] = useState(null);
  const byDay = useMemo(() => new Map((days || []).map((d) => [d.day, d])), [days]);
  const cuts = useMemo(() => {
    const values = (days || []).map((d) => num(d.revenue)).filter((v) => v > 0).sort((a, b) => a - b);
    return STEPS.slice(0, -1).map((_, i) => values[Math.floor(((i + 1) / STEPS.length) * values.length)] ?? Infinity);
  }, [days]);
  if (!range?.from || !(days || []).length) return <AnalyticsCard title={t('salesCalendar')}><EmptyState label={t('noData')} /></AnalyticsCard>;
  const weeks = calendarWeeks(range.from, range.to);
  const level = (v) => (v <= 0 ? -1 : cuts.findIndex((c) => v < c) === -1 ? STEPS.length - 1 : cuts.findIndex((c) => v < c));
  const longDay = (d) => formatBucketLong(d, 'day');
  const shown = hover ? byDay.get(hover) : null;
  const best = [...(days || [])].sort((a, b) => num(b.revenue) - num(a.revenue))[0];
  return (
    <AnalyticsCard
      title={t('salesCalendar')}
      subtitle={t('salesCalendarSubtitle')}
      contextBar={best ? `${t('bestDay')}: ${longDay(best.day)} · ${formatCompactINR(num(best.revenue))}` : null}
    >
      <p className="mb-3 h-4 text-xs tabular-nums text-muted-foreground">
        {hover ? `${longDay(hover)} · ${formatINR(num(shown?.revenue))} · ${num(shown?.invoices)} ${t('dispatchesUnit')}` : t('hoverForDay')}
      </p>
      <div className="overflow-x-auto pb-1">
        <div className="inline-flex gap-[3px]" onMouseLeave={() => setHover(null)}>
          <div className="mr-1 grid grid-rows-[12px_repeat(7,12px)] gap-[3px] text-[10px] leading-3 text-muted-foreground">
            <span />
            {['M', '', 'W', '', 'F', '', ''].map((d, i) => <span key={i}>{d}</span>)}
          </div>
          {weeks.map((week) => {
            const firstOfMonth = week.find((d) => d.endsWith('-01'));
            return (
              <div key={week[0]} className="grid grid-rows-[12px_repeat(7,12px)] gap-[3px]">
                <span className="whitespace-nowrap text-[10px] leading-3 text-muted-foreground">
                  {firstOfMonth ? formatBucketLabel(firstOfMonth, 'month') : ''}
                </span>
                {week.map((d) => {
                  const inRange = d >= range.from && d <= range.to;
                  const v = num(byDay.get(d)?.revenue);
                  const l = level(v);
                  if (!inRange) return <span key={d} className="h-3 w-3" />;
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-label={`${longDay(d)}: ${formatINR(v)}`}
                      onMouseEnter={() => setHover(d)}
                      onFocus={() => setHover(d)}
                      onClick={onDrill && v !== 0 ? () => onDrill({ title: longDay(d), filter: { from: d, to: d }, by: 'division' }) : undefined}
                      className={`h-3 w-3 rounded-[3px] focus-ring ${l < 0 ? 'bg-muted' : ''} ${hover === d ? 'ring-1 ring-foreground' : ''}`}
                      style={l >= 0 ? { backgroundColor: SERIES[0], opacity: STEPS[l] } : undefined}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-3 flex items-center gap-1 text-[10px] text-muted-foreground">
        <span className="mr-1">{t('less')}</span>
        <span className="h-3 w-3 rounded-[3px] bg-muted" />
        {STEPS.map((o) => <span key={o} className="h-3 w-3 rounded-[3px]" style={{ backgroundColor: SERIES[0], opacity: o }} />)}
        <span className="ml-1">{t('more')}</span>
      </div>
    </AnalyticsCard>
  );
}

/** Per month: sales collected at the counter vs sent out on a vehicle. */
export function PickupShareChart({ rows, range, onDrill }) {
  const t = useT();
  const [table, tableButton] = useTableView();
  const data = (rows || []).map((r) => ({ bucket: r.month, self: num(r.self), delivered: num(r.delivered) }));
  if (!data.length) return <AnalyticsCard title={t('pickupShare')}><EmptyState label={t('noData')} /></AnalyticsCard>;
  const long = (v) => formatBucketLong(v, 'month');
  const self = data.reduce((s, r) => s + r.self, 0);
  const total = self + data.reduce((s, r) => s + r.delivered, 0);
  const drill = onDrill ? (s) => s?.activeLabel != null && onDrill({ title: long(s.activeLabel), filter: bucketSlice(String(s.activeLabel), 'month', range), by: 'branch' }) : undefined;
  return (
    <AnalyticsCard
      title={t('pickupShare')}
      subtitle={t('pickupShareSubtitle')}
      topRight={tableButton}
      contextBar={total > 0 ? `${t('selfPickup')}: ${Math.round((self / total) * 100)}% ${t('ofSales')}` : null}
    >
      {table ? (
        <DataTable
          columns={[
            { key: 'bucket', label: t('period'), format: long },
            { key: 'delivered', label: t('delivered'), format: formatINR },
            { key: 'self', label: t('selfPickup'), format: formatINR },
          ]}
          rows={data}
        />
      ) : (
        <>
          <div className="mb-3">
            <Legend items={[{ label: t('delivered'), color: SERIES[0] }, { label: t('selfPickup'), color: SERIES[1] }]} />
          </div>
          <div className={`h-56 w-full ${drill ? 'cursor-pointer' : ''}`}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} debounce={50}>
              <BarChart data={data} margin={CHART_MARGIN} barGap={BAR_GAP} onClick={drill}>
                <CartesianGrid {...GRID} />
                <XAxis dataKey="bucket" {...X_AXIS} tickFormatter={(v) => formatBucketLabel(v, 'month')} />
                <YAxis {...Y_AXIS} tickFormatter={formatCompactINR} />
                <RechartsTooltip cursor={BAR_CURSOR} content={<KitTooltip labelFormatter={long} formatter={(v) => formatINR(v)} />} />
                <Bar dataKey="delivered" name={t('delivered')} stackId="p" fill={SERIES[0]} stroke="rgb(var(--card))" strokeWidth={1} maxBarSize={BAR.maxBarSize} />
                <Bar dataKey="self" name={t('selfPickup')} stackId="p" fill={SERIES[1]} stroke="rgb(var(--card))" strokeWidth={1} maxBarSize={BAR.maxBarSize} radius={BAR.radius} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </AnalyticsCard>
  );
}

// A treemap tile: the brand, filled in its division's colour, with a 2px gap.
function MixTile({ x, y, width, height, depth, name, value, color }) {
  if (depth !== 2 || width <= 0 || height <= 0) return null;
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} rx={3} fill={color} stroke="rgb(var(--card))" strokeWidth={2} />
      {width > 64 && height > 30 ? (
        <>
          <text x={x + 6} y={y + 15} fontSize={11} fill="#fff" fontWeight={600}>{String(name).slice(0, Math.floor(width / 7))}</text>
          <text x={x + 6} y={y + 28} fontSize={10} fill="#fff" fillOpacity={0.85}>{formatCompactINR(value)}</text>
        </>
      ) : null}
    </g>
  );
}

/** What sells: brands sized by sales, coloured by division; or the top sizes. */
export function ProductMixWidget({ mix, divisions, onDrill }) {
  const t = useT();
  const [view, setView] = useState('brands');
  const [table, tableButton] = useTableView();
  const color = colorOf(divisions);
  const tree = useMemo(() => {
    const byDivision = new Map();
    for (const r of mix?.tree || []) {
      const d = byDivision.get(r.division) || { name: r.division, children: [] };
      d.children.push({ name: r.brand, size: num(r.revenue), division: r.division, color: color(r.division) });
      byDivision.set(r.division, d);
    }
    return [...byDivision.values()];
  }, [mix, color]);
  const total = (mix?.tree || []).reduce((s, r) => s + num(r.revenue), 0);
  const toggle = (
    <div className="flex items-center gap-1">
      {['brands', 'sizes'].map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => setView(v)}
          aria-pressed={view === v}
          className={`rounded-md px-2 py-1 text-xs transition-colors focus-ring ${view === v ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
        >
          {t(v === 'brands' ? 'byBrand' : 'bySize')}
        </button>
      ))}
      {view === 'brands' ? tableButton : null}
    </div>
  );
  if (!tree.length) return <AnalyticsCard title={t('productMix')}><EmptyState label={t('noData')} /></AnalyticsCard>;
  const sizes = mix?.sizes || [];
  return (
    <AnalyticsCard title={t('productMix')} subtitle={t('productMixSubtitle')} topRight={toggle} contextBar={onDrill && view === 'brands' ? t('clickToDrill') : null}>
      {view === 'sizes' ? (
        sizes.length ? (
          <RankedBars
            rows={sizes.map((s) => ({ key: s.size, label: s.size, value: num(s.revenue), share: total > 0 ? (num(s.revenue) / total) * 100 : null, extra: `${s.items} ${t('itemsShort')}` }))}
            format={formatCompactINR}
          />
        ) : <EmptyState label={t('noData')} />
      ) : table ? (
        <DataTable
          columns={[
            { key: 'division', label: t('dim_division') },
            { key: 'brand', label: t('brand') },
            { key: 'revenue', label: t('revenue'), format: (v) => formatINR(num(v)) },
          ]}
          rows={mix.tree}
          onRow={onDrill ? (r) => onDrill({ title: `${r.division} · ${r.brand}`, filter: { division: r.division }, by: 'item' }) : undefined}
        />
      ) : (
        <>
          <div className="mb-3">
            <Legend items={tree.map((d) => ({ label: d.name, color: color(d.name) }))} />
          </div>
          <div className={`h-80 w-full ${onDrill ? 'cursor-pointer' : ''}`}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} debounce={50}>
              <Treemap
                data={tree}
                dataKey="size"
                isAnimationActive={false}
                content={<MixTile />}
                onClick={onDrill ? (node) => node?.division && onDrill({ title: `${node.division} · ${node.name}`, filter: { division: node.division }, by: 'item' }) : undefined}
              >
                <RechartsTooltip content={<KitTooltip formatter={(v) => formatINR(v)} />} />
              </Treemap>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </AnalyticsCard>
  );
}

/** Credit notes as a share of sales, per brand (the twelve biggest). */
export function BrandReturnsWidget({ rows }) {
  const t = useT();
  const list = (rows || [])
    .map((r) => ({ key: r.brand, label: r.brand, value: num(r.sales) > 0 ? (num(r.returns) / num(r.sales)) * 100 : 0, extra: `${formatCompactINR(num(r.returns))} / ${formatCompactINR(num(r.sales))}` }))
    .sort((a, b) => b.value - a.value);
  return (
    <AnalyticsCard title={t('brandReturns')} subtitle={t('brandReturnsSubtitle')}>
      {list.length ? <RankedBars rows={list} format={(v) => `${v.toFixed(1)}%`} /> : <EmptyState label={t('noData')} />}
    </AnalyticsCard>
  );
}
