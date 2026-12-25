'use client';
// The Website tab: hanumantmarble.com's visitors, from Google Analytics
// (lib/website-analytics.mjs shapes the payload).
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, ResponsiveContainer, Tooltip as RechartsTooltip } from 'recharts';
import { Loading } from '@/components/ui/flower';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation } from '@/lib/translations';
import { AnalyticsCard, EmptyState, TrendCapsule, formatBucketLabel, formatBucketLong } from '../../components/dashboard-ui';
import { BAR, BAR_CURSOR, CHART_MARGIN, DataTable, GRID, KitTooltip, RankedBars, SERIES, X_AXIS, Y_AXIS, useTableView } from './chart-kit';

const useT = () => {
  const { language } = useLanguage();
  return (key) => getTranslation(`stock.analytics.website.${key}`, language);
};
const number = (value) => Number(value || 0).toLocaleString('en-IN');

/** Up or down on the period before; nothing when there is none to compare with. */
function Change({ value, before }) {
  if (!before) return null;
  const pct = ((value - before) / before) * 100;
  return <TrendCapsule value={pct} isPositive={pct >= 0} />;
}

export function WebsiteSummaryWidget({ data }) {
  const t = useT();
  const tiles = data ? [
    ...(data.visitors ? ['visitors', 'views', 'visits'].map((key) => ({ key, ...data[key] })) : []),
    { key: 'activeNow', value: data.activeNow },
  ] : [];
  return (
    <AnalyticsCard title={t('summary')} subtitle={t('summaryHint')} contextBar={data ? `${t('since')} ${formatBucketLong(data.trackingFrom, 'day')}. ${t('delay')}` : null}>
      {!data ? <Loading rows={2} /> : (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-5 lg:grid-cols-4">
          {tiles.map(({ key, value, before }) => (
            <div key={key} className="min-w-0">
              <dt className="text-xs font-medium text-muted-foreground">{t(key)}</dt>
              <dd className="mt-1 flex flex-wrap items-baseline gap-2">
                <span className="text-3xl font-semibold tracking-tight tabular-nums text-foreground">{number(value)}</span>
                <Change value={value} before={before} />
              </dd>
              <dd className="mt-0.5 text-xs text-muted-foreground">{t(`${key}Hint`)}</dd>
            </div>
          ))}
        </dl>
      )}
    </AnalyticsCard>
  );
}

export function WebsiteTrendChart({ data }) {
  const t = useT();
  const [table, tableButton] = useTableView();
  const bucket = data?.range?.bucket || 'day';
  const long = (v) => formatBucketLong(v, bucket);
  const rows = data?.trend || [];
  return (
    <AnalyticsCard title={t('trend')} subtitle={t(bucket === 'day' ? 'trendDays' : 'trendMonths')} topRight={rows.length ? tableButton : null}>
      {!data ? <Loading rows={5} /> : !rows.length ? <EmptyState label={t('nothing')} /> : table ? (
        <DataTable
          columns={[{ key: 'bucket', label: t('date'), format: long }, { key: 'visitors', label: t('visitors'), format: number }, { key: 'views', label: t('views'), format: number }]}
          rows={rows}
        />
      ) : (
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} debounce={50}>
            <BarChart data={rows} margin={CHART_MARGIN}>
              <CartesianGrid {...GRID} />
              <XAxis dataKey="bucket" {...X_AXIS} tickFormatter={(v) => formatBucketLabel(v, bucket)} />
              <YAxis {...Y_AXIS} width={36} allowDecimals={false} />
              <RechartsTooltip
                cursor={BAR_CURSOR}
                content={(props) => (
                  <KitTooltip {...props} labelFormatter={long} formatter={number} hint={props.payload?.[0] ? `${t('views')}: ${number(props.payload[0].payload.views)}` : null} />
                )}
              />
              <Bar dataKey="visitors" name={t('visitors')} fill={SERIES[0]} {...BAR} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </AnalyticsCard>
  );
}

export function WebsiteEnquiriesWidget({ data }) {
  const t = useT();
  return (
    <AnalyticsCard title={t('enquiries')} subtitle={t('enquiriesHint')}>
      {!data ? <Loading rows={5} /> : !data.enquiries ? <EmptyState label={t('nothing')} /> : (
        <ul className="divide-y divide-border/60">
          {data.enquiries.map(({ event, value, before }) => (
            <li key={event} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <span className="min-w-0 text-sm text-foreground">{t(event)}</span>
              <span className="flex shrink-0 items-center gap-2">
                <Change value={value} before={before} />
                <span className="text-lg font-semibold tabular-nums text-foreground">{number(value)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </AnalyticsCard>
  );
}

function RankedCard({ title, subtitle, data, rows, label }) {
  const t = useT();
  return (
    <AnalyticsCard title={title} subtitle={subtitle}>
      {!data ? <Loading rows={5} /> : !rows?.length ? <EmptyState label={t('nothing')} />
        : <RankedBars rows={rows.map(({ name, value }) => ({ key: name, value, ...label(name) }))} format={number} />}
    </AnalyticsCard>
  );
}

const TRANSLATED_SOURCES = ['direct', 'google', 'googleAds', 'unknown'];
export function WebsiteSourcesWidget({ data }) {
  const t = useT();
  return <RankedCard title={t('sources')} subtitle={t('sourcesHint')} data={data} rows={data?.sources}
    label={(name) => ({ label: TRANSLATED_SOURCES.includes(name) ? t(`from_${name}`) : name })} />;
}

export function WebsiteCitiesWidget({ data }) {
  const t = useT();
  return <RankedCard title={t('cities')} subtitle={t('citiesHint')} data={data} rows={data?.cities}
    label={(name) => ({ label: name === 'unknown' ? t('from_unknown') : name })} />;
}

const NAMED_PAGES = { '/': 'home', '/quote': 'quote', '/about': 'about', '/wishlist': 'wishlist', '/orders': 'orders', '/profile': 'profile', '/privacy': 'privacy' };
export function WebsitePagesWidget({ data }) {
  const t = useT();
  const label = (path) => {
    if (NAMED_PAGES[path]) return { label: t(`page_${NAMED_PAGES[path]}`) };
    const product = /^\/products\/([^/]+)$/.exec(path)?.[1];
    return product ? { label: product.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()), sub: t('product') } : { label: path };
  };
  return <RankedCard title={t('pages')} subtitle={t('pagesHint')} data={data} rows={data?.pages} label={label} />;
}
