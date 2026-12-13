'use client';
// The Customers tab: where sales come from (a Google map with one bubble per
// PIN code), the areas written in the party's address, new vs repeat customers
// per month, B2B share, and regular customers who have stopped buying.
import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, ResponsiveContainer, Tooltip as RechartsTooltip } from 'recharts';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation } from '@/lib/translations';
import { bucketSlice } from '@/lib/analytics-range.mjs';
import { AnalyticsCard, EmptyState, formatBucketLabel, formatBucketLong, formatCompactINR, formatINR } from '../../components/dashboard-ui';
import { BAR, BAR_CURSOR, BAR_GAP, CHART_MARGIN, DataTable, GRID, KitTooltip, Legend, RankedBars, SERIES, X_AXIS, Y_AXIS, ScopeTag, colorOf, useTableView } from './chart-kit';

const MAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_KEY;

const useT = () => {
  const { language } = useLanguage();
  return (key) => getTranslation(`stock.analytics.${key}`, language);
};

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const shortDate = (d) => (d ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)) : '—');

// One script tag for the page's life. The key is a browser key limited to the
// Maps JavaScript API and this app's domains, with a daily cap.
let mapsLoading;
function loadMaps() {
  if (window.google?.maps?.importLibrary) return Promise.resolve();
  mapsLoading ||= new Promise((resolve, reject) => {
    window.__hmMapsReady = resolve;
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(MAPS_KEY)}&v=weekly&loading=async&callback=__hmMapsReady`;
    s.async = true;
    s.onerror = () => {
      mapsLoading = null;
      reject(new Error('Google Maps did not load'));
    };
    document.head.appendChild(s);
  });
  return mapsLoading;
}

// Bubble size in screen pixels, kept as the map zooms: area follows the value,
// within a narrow band so the biggest PIN does not swamp the map and the
// smallest stays easy to see and hover.
const MAP_GREEN = '#15803d';
const MAX_PX = 24;
const MIN_PX = 9;
const metresPerPx = (lat, zoom) => (156543.03 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;

// Google draws with real colours, not CSS variables.
const cssColor = (c) => (c.startsWith('var(') ? getComputedStyle(document.documentElement).getPropertyValue(c.slice(4, -1)).trim() || '#257de0' : c);

function PinMap({ pins, metric, onPick, labels, colorFor }) {
  const box = useRef(null);
  const [map, setMap] = useState(null);
  const [failed, setFailed] = useState(false);

  // One map for the widget's life (each new map is a billed load): a filter
  // or the toggle only moves the view and redraws bubbles.
  useEffect(() => {
    let alive = true;
    loadMaps()
      .then(async () => {
        if (!alive || !box.current) return;
        const { Map } = await window.google.maps.importLibrary('maps');
        await window.google.maps.importLibrary('core');
        const m = new Map(box.current, {
          center: { lat: 26.85, lng: 80.95 },
          zoom: 11,
          mapTypeControl: false,
          streetViewControl: false,
          clickableIcons: false,
        });
        if (alive) setMap(m);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  // Frame the PINs that make up 90% of sales, so one far-off customer does
  // not zoom the city out to a dot.
  useEffect(() => {
    if (!map) return;
    const total = pins.reduce((s, p) => s + Math.max(p.revenue, 0), 0);
    const bounds = new window.google.maps.LatLngBounds();
    let running = 0;
    for (const p of pins) {
      bounds.extend({ lat: p.lat, lng: p.lng });
      running += Math.max(p.revenue, 0);
      if (total > 0 && running / total >= 0.9) break;
    }
    map.fitBounds(bounds, 32);
    window.google.maps.event.addListenerOnce(map, 'idle', () => map.getZoom() > 14 && map.setZoom(14));
  }, [map, pins]);

  useEffect(() => {
    if (!map) return undefined;
    const { Circle, InfoWindow, event } = window.google.maps;
    const max = Math.max(...pins.map((p) => p[metric]), 1);
    const tip = new InfoWindow({ disableAutoPan: true });
    const zoom = map.getZoom();
    const circles = pins
      .filter((p) => p[metric] > 0)
      .sort((a, b) => b[metric] - a[metric])
      .map((p, i) => {
        const px = Math.max(MIN_PX, MAX_PX * Math.sqrt(p[metric] / max));
        const color = cssColor(colorFor(p.branch));
        const circle = new Circle({
          map,
          center: { lat: p.lat, lng: p.lng },
          radius: px * metresPerPx(p.lat, zoom),
          fillColor: color,
          fillOpacity: 0.55, // see-through, so overlaps and the streets under them show
          strokeColor: color, // a solid ring in the same colour gives light fills an edge
          strokeOpacity: 1,
          strokeWeight: 2,
          zIndex: i, // the smaller drawn last, on top
        });
        circle.px = px;
        // Text nodes only: the area comes from Tally's party ledger.
        const body = document.createElement('div');
        body.style.cssText = 'font: 12px system-ui; color: #111; line-height: 1.4';
        const head = document.createElement('strong');
        head.textContent = `${p.pincode}${p.area ? ` · ${p.area}` : ''}`;
        body.append(head, document.createElement('br'), `${formatINR(p.revenue)} · ${p.customers} ${labels.customers} · ${p.invoices} ${labels.invoices}`);
        if (p.branch) body.append(document.createElement('br'), `${labels.mostly} ${p.branch}${p.branchShare != null ? ` (${Math.round(p.branchShare * 100)}%)` : ''}`);
        circle.addListener('mouseover', () => {
          tip.setContent(body);
          tip.setPosition({ lat: p.lat, lng: p.lng });
          tip.open({ map });
        });
        circle.addListener('mouseout', () => tip.close());
        circle.addListener('click', () => onPick(p));
        return circle;
      });
    // Circles are sized in metres; keep them the same size on screen at every zoom.
    const listener = map.addListener('zoom_changed', () => {
      const z = map.getZoom();
      for (const c of circles) c.setRadius(c.px * metresPerPx(c.getCenter().lat(), z));
    });
    return () => {
      event.removeListener(listener);
      tip.close();
      for (const c of circles) c.setMap(null);
    };
  }, [map, pins, metric, onPick, labels, colorFor]);

  if (failed) return null;
  return <div ref={box} className="h-96 w-full overflow-hidden rounded-lg bg-muted" />;
}

/** One bubble per PIN, area by sales (or customers); a bubble opens that PIN's customers. */
export function CustomerMapWidget({ data: fresh, branches, branch, onBranch, onDrill }) {
  const t = useT();
  const [metric, setMetric] = useState('revenue');
  const [table, tableButton] = useTableView();
  // While a new filter loads, keep the last map on screen (dimmed) rather
  // than a placeholder, so the Google map is not built again.
  const last = useRef(fresh);
  if (fresh) last.current = fresh;
  const data = fresh || last.current;
  const loading = !fresh && Boolean(data);
  const pins = useMemo(() => data?.pins || [], [data]);
  const pick = useRef(null);
  pick.current = (p) => onDrill?.({ title: `${p.pincode}${p.area ? ` · ${p.area}` : ''}`, filter: { pincode: p.pincode }, by: 'customer' });
  // Stable across renders, so the map is not rebuilt on every parent render.
  const [onPick] = useState(() => (p) => pick.current(p));
  const customersLabel = t('customersShort').toLowerCase();
  const invoicesLabel = t('dispatchesUnit');
  const mostlyLabel = t('mostlyAt');
  const labels = useMemo(() => ({ customers: customersLabel, invoices: invoicesLabel, mostly: mostlyLabel }), [customersLabel, invoicesLabel, mostlyLabel]);
  // Same colours as the branch chart: place in the full branch list, except the
  // light teal, which washes out on the map: a deep green there instead.
  const colorFor = useMemo(() => {
    const of = colorOf(branches);
    return (name) => (of(name) === SERIES[2] ? MAP_GREEN : of(name));
  }, [branches]);
  // Branch buttons double as the legend: the colour key, and a click shows
  // only that branch's customers (the page's Branch filter).
  const chip = (value, label, color) => (
    <button
      key={value || 'all'}
      type="button"
      onClick={() => onBranch?.(value)}
      aria-pressed={(branch || '') === value}
      className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors focus-ring ${(branch || '') === value ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
    >
      {color ? <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: color }} /> : null}
      <span className="max-w-[10rem] truncate">{label}</span>
    </button>
  );
  const branchList = [...new Set([...(branches || []), branch].filter(Boolean))];

  if (!data) return <AnalyticsCard title={t('customerMap')}><div className="h-96 animate-pulse rounded-lg bg-muted" /></AnalyticsCard>;
  const { unplaced, pinCoverage } = data;
  const toggle = (
    <div className="flex items-center gap-1">
      {['revenue', 'customers'].map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => setMetric(m)}
          aria-pressed={metric === m}
          className={`rounded-md px-2 py-1 text-xs transition-colors focus-ring ${metric === m ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
        >
          {t(m === 'revenue' ? 'revenue' : 'customersShort')}
        </button>
      ))}
      {tableButton}
    </div>
  );
  return (
    <AnalyticsCard
      title={t('customerMap')}
      subtitle={t('customerMapSubtitle')}
      topRight={toggle}
      contextBar={[
        pinCoverage != null ? `${t('pinKnownFor')} ${Math.round(pinCoverage * 100)}% ${t('ofSales')}` : null,
        unplaced?.outside?.revenue ? `${t('outsideUp')} ${formatCompactINR(unplaced.outside.revenue)}` : null,
        unplaced?.none?.revenue ? `${t('noPin')} ${formatCompactINR(unplaced.none.revenue)}` : null,
      ].filter(Boolean).join(' · ')}
    >
      {!pins.length ? (
        <EmptyState label={t('noPinData')} />
      ) : table || !MAPS_KEY ? (
        <>
          {!MAPS_KEY ? <p className="mb-2 text-xs text-muted-foreground">{t('mapNeedsKey')}</p> : null}
          <DataTable
            columns={[
              { key: 'pincode', label: t('dim_pincode') },
              { key: 'area', label: t('area'), format: (v) => v || '—' },
              { key: 'branch', label: t('dim_branch'), format: (v) => v || '—' },
              { key: 'customers', label: t('customersShort') },
              { key: 'invoices', label: capital(t('dispatchesUnit')) },
              { key: 'revenue', label: t('revenue'), format: formatINR },
            ]}
            rows={pins}
            onRow={onDrill ? onPick : undefined}
          />
        </>
      ) : (
        <>
          <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-busy={loading}>
            <PinMap pins={pins} metric={metric} onPick={onPick} labels={labels} colorFor={colorFor} />
          </div>
        </>
      )}
      {branchList.length ? (
        <div className="mt-2 flex flex-wrap items-center gap-1" role="group" aria-label={t('dim_branch')}>
          {chip('', t('allBranches'))}
          {branchList.map((b) => chip(b, b, colorFor(b)))}
        </div>
      ) : null}
    </AnalyticsCard>
  );
}

/** Areas as written after the party's name in Tally, ranked by sales. */
export function CustomerAreasWidget({ data, onDrill }) {
  const t = useT();
  // Bills with no area written are a note, not the biggest bar.
  const rows = (data?.areas || []).filter((r) => r.area && Number(r.revenue) !== 0);
  const unwritten = Number((data?.areas || []).find((r) => !r.area)?.revenue || 0);
  const total = Number(data?.totalRevenue || 0);
  return (
    <AnalyticsCard
      title={t('topAreas')}
      subtitle={t('topAreasSubtitle')}
      contextBar={unwritten && total > 0 ? `${t('noArea')}: ${Math.round((unwritten / total) * 100)}% ${t('ofSales')}` : null}
    >
      {!rows.length ? (
        <EmptyState label={t('noData')} />
      ) : (
        <div className="max-h-96 overflow-auto">
          <RankedBars
            rows={rows.map((r) => ({
              key: r.area,
              label: r.area,
              value: Number(r.revenue),
              share: total > 0 ? (Number(r.revenue) / total) * 100 : null,
            }))}
            format={formatCompactINR}
            onSelect={onDrill ? (row) => onDrill({ title: row.label, filter: { area: row.key }, by: 'customer' }) : undefined}
          />
        </div>
      )}
    </AnalyticsCard>
  );
}

/** Customers each month: new (first purchase ever that month) vs repeat. */
export function NewRepeatChart({ data, range, onDrill }) {
  const t = useT();
  const [table, tableButton] = useTableView();
  const rows = (data?.newRepeat || []).map((r) => ({
    bucket: r.month,
    fresh: r.new_customers,
    repeat: r.repeat_customers,
    freshRevenue: Number(r.new_revenue),
    repeatRevenue: Number(r.repeat_revenue),
  }));
  if (!rows.length) return <AnalyticsCard title={t('newRepeat')}><EmptyState label={t('noData')} /></AnalyticsCard>;
  const long = (v) => formatBucketLong(v, 'month');
  const drill = onDrill ? (b) => onDrill({ title: long(b), filter: bucketSlice(b, 'month', range), by: 'customer' }) : undefined;
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const repeatShare = sum('freshRevenue') + sum('repeatRevenue') > 0 ? (sum('repeatRevenue') / (sum('freshRevenue') + sum('repeatRevenue'))) * 100 : null;
  return (
    <AnalyticsCard
      title={t('newRepeat')}
      subtitle={t('newRepeatSubtitle')}
      topRight={tableButton}
      contextBar={[
        repeatShare != null ? `${t('repeatShare')}: ${repeatShare.toFixed(0)}% ${t('ofSales')}` : null,
        // Before the history starts nobody can be "repeat": say so rather than imply a surge.
        data?.historyFrom && rows[0]?.bucket <= data.historyFrom.slice(0, 7) + '-01' ? `${t('historyFrom')} ${long(data.historyFrom)}` : null,
      ].filter(Boolean).join(' · ')}
    >
      {table ? (
        <DataTable
          columns={[
            { key: 'bucket', label: t('period'), format: long },
            { key: 'fresh', label: t('newCustomers') },
            { key: 'repeat', label: t('repeatCustomers') },
            { key: 'freshRevenue', label: `${t('newCustomers')} ${t('revenue').toLowerCase()}`, format: formatINR },
            { key: 'repeatRevenue', label: `${t('repeatCustomers')} ${t('revenue').toLowerCase()}`, format: formatINR },
          ]}
          rows={rows}
          onRow={drill ? (r) => drill(r.bucket) : undefined}
        />
      ) : (
        <>
          <div className="mb-3">
            <Legend items={[{ label: t('repeatCustomers'), color: SERIES[0] }, { label: t('newCustomers'), color: SERIES[1] }]} />
          </div>
          <div className={`h-64 w-full ${drill ? 'cursor-pointer' : ''}`}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0} debounce={50}>
              <BarChart data={rows} margin={CHART_MARGIN} barGap={BAR_GAP} onClick={drill ? (s) => s?.activeLabel != null && drill(String(s.activeLabel)) : undefined}>
                <CartesianGrid {...GRID} />
                <XAxis dataKey="bucket" {...X_AXIS} tickFormatter={(v) => formatBucketLabel(v, 'month')} />
                <YAxis {...Y_AXIS} allowDecimals={false} />
                <RechartsTooltip cursor={BAR_CURSOR} content={<KitTooltip labelFormatter={long} />} />
                {/* 2px surface gap between the stacked segments */}
                <Bar dataKey="repeat" name={t('repeatCustomers')} stackId="c" fill={SERIES[0]} stroke="rgb(var(--card))" strokeWidth={2} maxBarSize={BAR.maxBarSize} />
                <Bar dataKey="fresh" name={t('newCustomers')} stackId="c" fill={SERIES[1]} stroke="rgb(var(--card))" strokeWidth={2} maxBarSize={BAR.maxBarSize} radius={BAR.radius} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </AnalyticsCard>
  );
}

/** Sales to GST-registered buyers vs everyone else. A stat tile, not a chart. */
export function B2bShareWidget({ data }) {
  const t = useT();
  const b2b = data?.b2b?.b2b || { revenue: 0, customers: 0, invoices: 0 };
  const walkIn = data?.b2b?.walkIn || { revenue: 0, customers: 0, invoices: 0 };
  const total = b2b.revenue + walkIn.revenue;
  const pct = total > 0 ? (b2b.revenue / total) * 100 : 0;
  const line = (label, r, color) => (
    <div className="text-xs">
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: color }} />
          {label}
        </span>
        <span className="font-semibold tabular-nums text-foreground">{formatCompactINR(r.revenue)}</span>
      </div>
      <p className="mt-0.5 pl-4 tabular-nums text-muted-foreground">
        {r.customers} {t('customersShort').toLowerCase()} · {r.invoices} {t('dispatchesUnit')}
      </p>
    </div>
  );
  return (
    <AnalyticsCard title={t('b2bShare')} subtitle={t('b2bShareSubtitle')}>
      {total === 0 ? (
        <EmptyState label={t('noData')} />
      ) : (
        <div className="space-y-4">
          <div>
            <span className="text-3xl font-semibold tracking-tight tabular-nums text-foreground">{pct.toFixed(0)}%</span>
            <span className="ml-2 text-xs text-muted-foreground">{t('b2bOfSales')}</span>
          </div>
          <div className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full">
            <div className="h-full rounded-l-full" style={{ width: `${pct}%`, backgroundColor: SERIES[0] }} />
            <div className="h-full flex-1 rounded-r-full" style={{ backgroundColor: SERIES[1] }} />
          </div>
          <div className="space-y-2">
            {line(t('b2b'), b2b, SERIES[0])}
            {line(t('walkIn'), walkIn, SERIES[1])}
          </div>
        </div>
      )}
    </AnalyticsCard>
  );
}

/** Bought 2+ times, nothing in the last 90 days: worth a call. Not cut by the range. */
export function QuietCustomersWidget({ data, query }) {
  const t = useT();
  const quiet = data?.quiet || { rows: [], total: 0, days: 90 };
  return (
    <AnalyticsCard
      title={t('quietCustomers')}
      subtitle={t('quietCustomersSubtitle')}
      topRight={
        <div className="flex items-center gap-2">
          <ScopeTag>{t('scopeNow')}</ScopeTag>
          {quiet.rows.length ? (
            <a href={`/api/stock/admin/analytics/export?${query}&type=quiet`} className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
              CSV
            </a>
          ) : null}
        </div>
      }
      contextBar={quiet.total > quiet.rows.length ? `${quiet.rows.length} / ${quiet.total}` : null}
    >
      {!quiet.rows.length ? (
        <EmptyState label={t('noQuietCustomers')} />
      ) : (
        <DataTable
          maxHeight="max-h-96"
          columns={[
            { key: 'customer', label: t('customer') },
            { key: 'area', label: t('area'), format: (v) => v || '—' },
            { key: 'phone', label: t('phone'), format: (v) => (v ? <a href={`tel:${v}`} className="underline-offset-2 hover:underline">{v}</a> : '—') },
            { key: 'invoices', label: capital(t('dispatchesUnit')) },
            { key: 'lifetime_value', label: t('lifetimeValue'), format: (v) => formatINR(v) },
            { key: 'first_day', label: t('firstPurchase'), format: shortDate },
            { key: 'last_day', label: t('lastPurchase'), format: shortDate },
          ]}
          rows={quiet.rows}
        />
      )}
    </AnalyticsCard>
  );
}
