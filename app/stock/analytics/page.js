'use client';
import { Loading, PageLoading } from '@/components/ui/flower';
import dynamic from 'next/dynamic';
import { toast } from '@/app/stock/components/stock-toast';
import { TabTrack } from '../components/tab-track';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import { ApprovalDetails } from '../admin/approval-queue';
import { useLanguage } from '@/contexts/LanguageContext';
import { Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { plainError } from '@/lib/plain-error.mjs';
import { getTranslation } from '@/lib/translations';
import { StockSessionContext, useAuthUser } from '@/lib/auth-client';
import { useStockAccess } from '@/hooks/useStockAccess';
import { canSell, getRoleFlags } from '@/lib/stock-roles.mjs';
import { useRouter, useSearchParams } from 'next/navigation';
import { Boxes, Download, Globe, LayoutGrid, MapPin, TrendingUp, UserCheck, Users } from 'lucide-react';
import { CLASSES, paceAdjustedTarget } from '../components/dashboard-ui';
import { getJson, PILL_BUTTON_CLASS, tabButtonClass } from '../lib/stock-utils';
import { LayoutMenu, WidgetGrid } from './components/widget-grid';
import { useLayoutPref } from '@/hooks/useLayoutPref';
import { PageHeader } from '../components/page-header';
import { ErrorBox } from '../components/error-box';
import {
  StockHealthScorecard,
  HeroCallouts,
  Leaderboard,
  ReorderNowWidget,
  DeadStockWidget,
  PendingQueueWidget,
  myPerformanceLayout,
  useMyPerformanceWidgets,
  CustomerConcentrationWidget,
  PriceDispersionWidget,
  ActivityFeedWidget,
  RiskInventoryTable,
} from './components/widgets';
import { AttendanceSummaryWidget } from './components/attendance-widget';
import { RangePicker } from './components/range-picker';
import { DrillSheet } from './components/drill-sheet';
import { FilterBar } from './components/filter-bar';
import { parseAnalyticsRange, rangeQuery } from '@/lib/analytics-range.mjs';
import { STOREFRONT_TENANT_ID } from '@/lib/analytics.mjs';

// Recharts is about a third of this page's code, so everything that draws with it
// loads apart from the page: started on opening (warmCharts), beside the data.
const CHART_FILES = [
  () => import('./components/charts'),
  () => import('./components/branches-mix'),
  () => import('./components/customers'),
  () => import('./components/widget-charts'),
];
const warmCharts = () => { for (const load of CHART_FILES) load().catch(() => {}); };
const [charts, mix, customers, widgetCharts] = CHART_FILES;
const lazyWidget = (load, name) => dynamic(() => load().then((m) => m[name]), { loading: () => <Loading rows={5} /> });

const SalesRevenueChart = lazyWidget(charts, 'SalesRevenueChart');
const TopDivisionsChart = lazyWidget(charts, 'TopDivisionsChart');
const MonthlyCostVolumeChart = lazyWidget(charts, 'MonthlyCostVolumeChart');
const MonthlyProfitChart = lazyWidget(charts, 'MonthlyProfitChart');
const SalespersonTrendChart = lazyWidget(charts, 'SalespersonTrendChart');
const TopSellersWidget = lazyWidget(charts, 'TopSellersWidget');
const BranchComparisonChart = lazyWidget(mix, 'BranchComparisonChart');
const SalesCalendar = lazyWidget(mix, 'SalesCalendar');
const PickupShareChart = lazyWidget(mix, 'PickupShareChart');
const ProductMixWidget = lazyWidget(mix, 'ProductMixWidget');
const BrandReturnsWidget = lazyWidget(mix, 'BrandReturnsWidget');
const CustomerMapWidget = lazyWidget(customers, 'CustomerMapWidget');
const CustomerAreasWidget = lazyWidget(customers, 'CustomerAreasWidget');
const NewRepeatChart = lazyWidget(customers, 'NewRepeatChart');
const B2bShareWidget = lazyWidget(customers, 'B2bShareWidget');
const QuietCustomersWidget = lazyWidget(customers, 'QuietCustomersWidget');
const SalespersonSpotlight = lazyWidget(widgetCharts, 'SalespersonSpotlight');

// Not warmed with the rest: only the storefront's own company has this tab.
const website = () => import('./components/website');
const WebsiteSummaryWidget = lazyWidget(website, 'WebsiteSummaryWidget');
const WebsiteTrendChart = lazyWidget(website, 'WebsiteTrendChart');
const WebsiteEnquiriesWidget = lazyWidget(website, 'WebsiteEnquiriesWidget');
const WebsiteSourcesWidget = lazyWidget(website, 'WebsiteSourcesWidget');
const WebsiteCitiesWidget = lazyWidget(website, 'WebsiteCitiesWidget');
const WebsitePagesWidget = lazyWidget(website, 'WebsitePagesWidget');

const Competition = dynamic(() => import('./components/competition'), { loading: () => <Loading rows={6} /> });

const SALES_FILTERS = ['branch', 'division', 'salesperson'];

const TABS = [
  { id: 'overview', labelKey: 'tabOverview', icon: LayoutGrid },
  { id: 'sales', labelKey: 'tabSales', icon: TrendingUp },
  { id: 'customers', labelKey: 'tabCustomers', icon: MapPin },
  { id: 'inventory', labelKey: 'tabInventory', icon: Boxes },
  { id: 'team', labelKey: 'tabTeam', icon: Users },
];

// Only for the company the public website belongs to.
const WEBSITE_TAB = { id: 'website', labelKey: 'tabWebsite', icon: Globe };

// Only for someone who sees the company view AND sells: a pure salesperson gets
// the standalone page instead, and an admin who does not sell never sees it.
const MY_PERFORMANCE_TAB = { id: 'me', labelKey: 'tabMyPerformance', icon: UserCheck };

// Each tab's default arrangement on the 12-column grid. Pairs in a row add up
// to 12 so nothing leaves a gap; a user's own arrangement (Customize) is
// merged over this, so adding a widget here reaches everyone.
// Width follows what a widget holds: charts over time and wide tables get the
// row, one-column lists get a third (a list stretched full width puts each
// name a screen away from its number), and the two action queues pair up.
const ANALYTICS_LAYOUT = {
  overview: [{ id: 'health', span: 12 }, { id: 'revenue', span: 12 }, { id: 'reorder', span: 8 }, { id: 'pending', span: 4 }],
  sales: [{ id: 'profit', span: 8 }, { id: 'divisions', span: 4 }, { id: 'branches', span: 12 }, { id: 'calendar', span: 8 }, { id: 'pickup', span: 4 }, { id: 'costVolume', span: 8 }, { id: 'concentration', span: 4 }, { id: 'dispersion', span: 12 }],
  customers: [{ id: 'customerMap', span: 8 }, { id: 'areas', span: 4 }, { id: 'newRepeat', span: 8 }, { id: 'b2b', span: 4 }, { id: 'quiet', span: 12 }],
  inventory: [{ id: 'topSellers', span: 12 }, { id: 'mix', span: 8 }, { id: 'brandReturns', span: 4 }, { id: 'risk', span: 8 }, { id: 'deadStock', span: 4 }],
  team: [{ id: 'spotlight', span: 12 }, { id: 'salesTrend', span: 12 }, { id: 'pace', span: 8 }, { id: 'activity', span: 4 }, { id: 'attendance', span: 12 }],
  website: [{ id: 'webSummary', span: 12 }, { id: 'webTrend', span: 8 }, { id: 'webEnquiries', span: 4 }, { id: 'webSources', span: 4 }, { id: 'webCities', span: 4 }, { id: 'webPages', span: 4 }],
};
const NO_WIDGETS = [];

function AnalyticsDashboardInner() {
  const { language } = useLanguage();
  const t = (key) => getTranslation(`stock.analytics.${key}`, language);
  const { user } = useAuthUser();
  const { accessRole, accessLoading, hasResolvedAccessOnce, accessUser, accessTenant } = useStockAccess(user);
  const router = useRouter();
  const searchParams = useSearchParams();
  const [adminAnalytics, setAdminAnalytics] = useState(null);
  const [salespersonAnalytics, setSalespersonAnalytics] = useState(null);
  // The Customers tab's own payload, fetched the first time the tab opens for a range.
  const [customerData, setCustomerData] = useState(null);
  // The Website tab's, the same way. A failure takes the place of its cards: they have nothing older to show.
  const [websiteData, setWebsiteData] = useState(null);
  const [websiteError, setWebsiteError] = useState(null);
  // The time window lives in the URL (?range=6m or ?from=&to=), so a refresh
  // or a shared link opens on the same slice. Every fetch below is cut to it.
  const range = useMemo(() => parseAnalyticsRange(searchParams), [searchParams]);
  // The filter bar (branch / division / salesperson) lives in the URL beside
  // the range and rides along on every fetch, CSV and drill.
  const filterQuery = useMemo(() => {
    const params = new URLSearchParams();
    for (const key of SALES_FILTERS) if (searchParams.get(key)) params.set(key, searchParams.get(key));
    return params.toString();
  }, [searchParams]);
  const filters = useMemo(() => Object.fromEntries(new URLSearchParams(filterQuery)), [filterQuery]);
  const query = [rangeQuery(range), filterQuery].filter(Boolean).join('&');
  // Kept in ?tab= too, so a refresh or a shared link lands on the same tab —
  // the same arrangement as /stock/attendance?view=.
  const [activeTab, setActiveTab] = useState(() => searchParams.get('tab') || 'overview');
  // The side sheet behind a clicked chart mark: { title, filter, by } or null.
  const [drill, setDrillRaw] = useState(null);
  // A drill opened under the filter bar keeps its filters.
  const setDrill = useCallback((request) => {
    if (!request) return setDrillRaw(null);
    const filter = { ...filters, ...request.filter };
    // Broken down by something the filter already fixes would be one row: take the next free dimension.
    const by = filter[request.by] ? ['division', 'item', 'customer', 'salesperson', 'branch'].find((d) => !filter[d]) : request.by;
    setDrillRaw({ ...request, filter, by });
  }, [filters]);
  // null = spotlight falls back to the top performer; lifted here so the
  // leaderboard rows can drive the selection too.
  const [selectedSalesperson, setSelectedSalesperson] = useState(null);
  const [loading, setLoading] = useState(true);
  // The range and filters the figures on screen are for. Until it matches the ones picked, nothing on them can be pressed or exported.
  const [loadedQuery, setLoadedQuery] = useState(null);
  const [retry, setRetry] = useState(0);
  const latestQuery = useRef(query);
  useEffect(() => { latestQuery.current = query; }, [query]);
  useEffect(warmCharts, []);
  const [error, setError] = useState(null);
  // A failed approve/reject, or a failed refetch with data already on screen.
  // Shown as a banner: it must not replace a dashboard that is still valid.
  const [reasonDialog, setReasonDialog] = useState(null);

  const roleFlags = getRoleFlags(accessRole);
  // admin, manager and read_only_admin all see the company-wide analytics; only the
  // first two get the approve/reject actions inside it.
  const canViewAllAnalytics = roleFlags.canViewAllAnalytics;
  const canApprove = roleFlags.canApprove;
  const isSalesperson = accessRole === 'salesperson';
  // An admin or manager flagged to also sell. They keep the company view and
  // gain a tab for their own numbers — nothing is taken away.
  const sellsToo = canSell(accessUser);
  const isAuthorized = canViewAllAnalytics || sellsToo;
  const ownGoal = Number(accessUser?.monthly_sales_goal ?? 0);
  const visibleTabs = useMemo(
    () => [
      ...TABS,
      ...(accessTenant?.id === STOREFRONT_TENANT_ID ? [WEBSITE_TAB] : []),
      ...(sellsToo && canViewAllAnalytics ? [MY_PERFORMANCE_TAB] : []),
    ],
    [sellsToo, canViewAllAnalytics, accessTenant?.id]
  );
  const currentTab = visibleTabs.some((tab) => tab.id === activeTab) ? activeTab : 'overview';
  const layout = useLayoutPref(`analytics.${currentTab}`, ANALYTICS_LAYOUT[currentTab] || NO_WIDGETS, accessUser?.ui_prefs?.[`analytics.${currentTab}`]);
  // A salesperson's own cards: the whole page for a salesperson, the My
  // Performance tab for an admin who sells. Saved as analytics.me either way.
  const meWidgets = useMyPerformanceWidgets({ data: salespersonAnalytics, goal: ownGoal });
  const hasSellFirst = Boolean(meWidgets.sellFirst);
  const hasFollowUps = Boolean(meWidgets.followUps);
  const meDefaults = useMemo(() => myPerformanceLayout(hasSellFirst, hasFollowUps), [hasSellFirst, hasFollowUps]);
  const meLayout = useLayoutPref('analytics.me', meDefaults, accessUser?.ui_prefs?.['analytics.me']);
  const meMenu = <LayoutMenu items={meLayout.items} widgets={meWidgets} onChange={meLayout.save} onReset={meLayout.reset} t={t} />;
  const competing = sellsToo && (isSalesperson || currentTab === 'me') && searchParams.get('view') === 'competition';
  const selectPerformance = (team) => {
    const params = new URLSearchParams(searchParams);
    if (team) params.set('view', 'competition');
    else params.delete('view');
    const qs = params.toString();
    window.history.replaceState(null, '', qs ? `/stock/analytics?${qs}` : '/stock/analytics');
  };
  const performanceTabs = (
    <div className="flex min-w-0 items-center justify-between gap-2">
      <div className="min-w-0 flex-1">
        <TabTrack role="group" aria-label={t('tabMyPerformance')}>
          {[false, true].map((team) => (
            <button type="button" key={String(team)} aria-current={team === competing ? 'true' : undefined}
              className={`${tabButtonClass(team === competing)} focus-ring`}
              onClick={() => selectPerformance(team)}>
              {t(team ? 'competition.title' : 'competition.mine')}
            </button>
          ))}
        </TabTrack>
      </div>
      {isSalesperson && <div className={competing ? 'invisible' : ''}>{meMenu}</div>}
    </div>
  );
  const meGrid = competing
    ? <Competition key={`${accessTenant?.id}:${accessUser?.id}`} />
    : <WidgetGrid items={meLayout.items} widgets={meWidgets} onChange={meLayout.save} t={t} />;

  const pushUrl = useCallback(
    (tab, nextQuery) => {
      const params = new URLSearchParams(nextQuery);
      if (params.get('range') === '6m') params.delete('range'); // the default needs no param
      if (tab !== 'overview') params.set('tab', tab);
      const qs = params.toString();
      router.replace(qs ? `/stock/analytics?${qs}` : '/stock/analytics', { scroll: false });
    },
    [router]
  );
  const selectTab = useCallback(
    (id) => {
      setActiveTab(id);
      pushUrl(id, query);
    },
    [pushUrl, query]
  );
  const setRange = useCallback(
    (next) => pushUrl(activeTab, [next.preset ? `range=${next.preset}` : `from=${next.from}&to=${next.to}`, filterQuery].filter(Boolean).join('&')),
    [pushUrl, activeTab, filterQuery]
  );
  const setFilters = useCallback(
    (next) => {
      const params = new URLSearchParams(rangeQuery(range));
      for (const key of SALES_FILTERS) if (next[key]) params.set(key, next[key]);
      pushUrl(activeTab, params.toString());
    },
    [pushUrl, activeTab, range]
  );

  useEffect(() => {
    if (!accessLoading && hasResolvedAccessOnce && !isAuthorized) {
      router.replace('/stock/admin');
    }
  }, [accessLoading, hasResolvedAccessOnce, isAuthorized, router]);

  useEffect(() => {
    let mounted = true;
    async function loadData() {
      setLoading(true);
      setError(null);
      try {
        // Independent, not either/or: someone who sees the company view and
        // also sells needs both payloads on the same page — fetched together.
        // A revisit paints the last payload at once, then the fresh one.
        const load = async (url, set) => {
          const json = await getJson(url, (cached) => {
            if (!mounted) return;
            set(cached);
            setLoadedQuery(query);
            setLoading(false);
          });
          if (mounted) { set(json); setLoadedQuery(query); }
        };
        await Promise.all([
          canViewAllAnalytics && load(`/api/stock/admin/analytics?${query}`, setAdminAnalytics),
          sellsToo && load(`/api/stock/salesperson-analytics?${query}`, setSalespersonAnalytics),
        ]);
      } catch (err) {
        if (mounted) { setError(err.message); toast.error(err.message); }
      } finally {
        if (mounted) setLoading(false);
      }
    }
    if (user && isAuthorized) loadData();
    return () => {
      mounted = false;
    };
  }, [user, query, canViewAllAnalytics, sellsToo, isAuthorized, retry]);

  useEffect(() => {
    if (currentTab !== 'customers' || !user || !canViewAllAnalytics) return undefined;
    let mounted = true;
    setCustomerData(null);
    getJson(`/api/stock/admin/analytics?${query}&section=customers`, (cached) => mounted && setCustomerData(cached))
      .then((json) => mounted && setCustomerData(json))
      .catch((err) => mounted && toast.error(err.message));
    return () => {
      mounted = false;
    };
  }, [currentTab, user, query, canViewAllAnalytics]);

  // Dates only: Google knows nothing of branches or sellers. Text, so opening the tab asks once.
  const websiteQuery = rangeQuery(range);
  useEffect(() => {
    if (currentTab !== 'website' || !user || !canViewAllAnalytics) return undefined;
    let mounted = true;
    setWebsiteData(null);
    setWebsiteError(null);
    getJson(`/api/stock/admin/analytics/website?${websiteQuery}`, (cached) => mounted && setWebsiteData(cached))
      .then((json) => mounted && setWebsiteData(json))
      .catch((err) => mounted && setWebsiteError(err.message));
    return () => {
      mounted = false;
    };
  }, [currentTab, user, websiteQuery, canViewAllAnalytics, retry]);

  const [pendingActionLoading, setPendingActionLoading] = useState(null);

  const refetchAnalytics = useCallback(async () => {
    if (!canViewAllAnalytics) return;
    try {
      const response = await fetch(`/api/stock/admin/analytics?${query}&fresh=1`, { cache: 'no-store' });
      const json = await response.json();
      if (response.ok && latestQuery.current === query) setAdminAnalytics(json);
    } catch {}
  }, [query, canViewAllAnalytics]);

  // The same counts as the sidebar badges, each opening the page that lists exactly those.
  const { waiting, refreshWaiting } = useContext(StockSessionContext) || {};

  const approvePending = useCallback(async (item) => {
    setPendingActionLoading(String(item.id));
    try {
      const response = await fetch(`/api/stock/outbound-shipments/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Failed');
      refreshWaiting?.();
      await refetchAnalytics();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPendingActionLoading(null);
    }
  }, [refetchAnalytics, refreshWaiting]);

  const rejectPending = useCallback(async (item, reason) => {
    setPendingActionLoading(String(item.id));
    try {
      const response = await fetch(`/api/stock/outbound-shipments/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', notes: reason, reason }),
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Failed');
      refreshWaiting?.();
      await refetchAnalytics();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPendingActionLoading(null);
    }
  }, [refetchAnalytics, refreshWaiting]);

  const handlePendingApprove = useCallback((item) => {
    const hi = language === 'hi';
    setReasonDialog({
      title: getTranslation('stock.admin.approveShipment', language),
      description: hi ? `${item.shipment_number} को मंज़ूर करने से स्टॉक बदल जाएगा।` : `Approving ${item.shipment_number} changes stock straight away.`,
      details: <ApprovalDetails item={item} hi={hi} />,
      inputType: 'none',
      confirmText: getTranslation('stock.analytics.approve', language),
      dismissText: hi ? 'वापस' : 'Cancel',
      onSubmit: () => approvePending(item),
    });
  }, [approvePending, language]);

  const handlePendingReject = useCallback((item) => {
    const hi = language === 'hi';
    setReasonDialog({
      title: hi ? 'शिपमेंट अस्वीकार करें' : 'Reject shipment',
      description: hi ? `${item.shipment_number} अस्वीकार करने से स्टॉक नहीं बदलेगा।` : `Reject ${item.shipment_number}? Stock levels will stay the same.`,
      details: <ApprovalDetails item={item} hi={hi} />,
      placeholder: getTranslation('stock.analytics.rejectReasonPrompt', language),
      confirmText: getTranslation('stock.analytics.reject', language),
      dismissText: hi ? 'वापस' : 'Cancel',
      tone: 'rose',
      onSubmit: (reason) => rejectPending(item, reason || getTranslation('stock.analytics.rejectedFromAnalytics', language)),
    });
  }, [rejectPending, language]);

  const jumpTo = useCallback((tab, widgetId) => {
    selectTab(tab);
    requestAnimationFrame(() => {
      document.getElementById(widgetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, [selectTab]);

  const goToCallout = useCallback((tab, target) => {
    if (target.startsWith('/')) router.push(target);
    else jumpTo(tab, target);
  }, [router, jumpTo]);

  const salespersonGoalsAll = useMemo(() => adminAnalytics?.salespersonGoals || [], [adminAnalytics?.salespersonGoals]);
  const salespeopleBehindPace = useMemo(() => {
    return salespersonGoalsAll.filter((r) => {
      const goal = Number(r.goal || 0);
      const actual = Number(r.actual || 0);
      return goal > 0 && actual < paceAdjustedTarget(goal);
    }).length;
  }, [salespersonGoalsAll]);

  // The loading screen is for the first load only. Switching the range keeps the
  // current figures up (dimmed, below) until the new ones arrive.
  const hasData = Boolean(adminAnalytics || salespersonAnalytics);
  if (loading && !hasData) return <PageLoading />;
  if (error && !hasData) return <div className={CLASSES.contentWrap}><ErrorBox error={error} /></div>;

  const outOfDate = loadedQuery !== query;
  const staleNotice = error && outOfDate
    ? <ErrorBox error={`${plainError(error, language)} ${t('staleFigures')}`} onRetry={() => setRetry((n) => n + 1)} /> : null;

  if (isSalesperson) {
    return (
      <div className={`${CLASSES.contentWrap} overflow-x-clip`}>
        <PageHeader
          icon={TrendingUp}
          title={language === 'hi' ? 'प्रगति' : 'Progress'}
        />

        {performanceTabs}
        {staleNotice}
        <div aria-busy={loading} className={outOfDate ? 'pointer-events-none opacity-60' : ''}>{meGrid}</div>
      </div>
    );
  }

  // The server's reading of the range wins (bucket size, partial last bucket).
  const dataRange = adminAnalytics?.range || range;
  const periodTotals = adminAnalytics?.periodTotals;

  const divisionRisk = adminAnalytics?.inventoryHealth?.divisionRisk || [];
  const divisionPerformance = adminAnalytics?.divisionPerformance?.ranking || [];
  const dispatchTrend = adminAnalytics?.dispatchPerformance?.trend || [];
  const inboundTrend = adminAnalytics?.inboundFlow?.trend || [];
  const salespersonRanking = adminAnalytics?.salespersonPerformance?.ranking || [];
  const salespersonTrend = adminAnalytics?.salespersonPerformance?.trend || [];
  const monthlyProfit = adminAnalytics?.monthlyProfit || [];
  const approvalOps = adminAnalytics?.approvalOps || {};
  const stockRisk = adminAnalytics?.stockRisk || {};
  const reorderNow = adminAnalytics?.reorderNow || [];
  const deadStock = adminAnalytics?.deadStock || {};
  const pendingQueue = adminAnalytics?.pendingQueue || [];
  const salespersonGoals = salespersonGoalsAll;
  const customerConcentration = adminAnalytics?.customerConcentration || [];
  const priceDispersion = adminAnalytics?.priceDispersion || [];
  const activityFeed = adminAnalytics?.activityFeed || [];
  const abcItems = adminAnalytics?.abcItems || [];

  // Every widget the tabs can show, by id; ANALYTICS_LAYOUT says where.
  const widgets = {
    health: {
      title: t('w.health'),
      node: (
        <StockHealthScorecard
          data={divisionRisk}
          stockRisk={stockRisk}
          approvalOps={approvalOps}
          periodTotals={periodTotals}
          revenueTrend={dispatchTrend}
          profitTrend={monthlyProfit}
          range={dataRange}
        />
      ),
    },
    revenue: { title: t('w.revenue'), node: <SalesRevenueChart data={dispatchTrend} range={dataRange} periodTotals={periodTotals} stillLoading={adminAnalytics?.stillLoading} onDrill={setDrill} /> },
    pending: {
      title: t('w.pending'),
      node: (
        <PendingQueueWidget
          items={pendingQueue}
          onApprove={canApprove ? handlePendingApprove : undefined}
          onReject={canApprove ? handlePendingReject : undefined}
          actionLoading={pendingActionLoading}
        />
      ),
    },
    reorder: { title: t('w.reorder'), node: <ReorderNowWidget items={reorderNow} query={query} range={dataRange} onDrill={setDrill} /> },
    profit: { title: t('w.profit'), node: <MonthlyProfitChart data={monthlyProfit} range={dataRange} onDrill={setDrill} /> },
    divisions: { title: t('w.divisions'), node: <TopDivisionsChart data={divisionPerformance} onDrill={setDrill} /> },
    costVolume: { title: t('w.costVolume'), node: <MonthlyCostVolumeChart dispatchTrend={dispatchTrend} inboundTrend={inboundTrend} range={dataRange} onDrill={setDrill} /> },
    concentration: { title: t('w.concentration'), node: <CustomerConcentrationWidget rows={customerConcentration} onDrill={setDrill} /> },
    dispersion: { title: t('w.dispersion'), node: <PriceDispersionWidget rows={priceDispersion} onDrill={setDrill} /> },
    customerMap: { title: t('w.customerMap'), node: <CustomerMapWidget data={customerData} branches={adminAnalytics?.filterOptions?.branches} branch={filters.branch} onBranch={(b) => setFilters({ ...filters, branch: b })} onDrill={setDrill} /> },
    areas: { title: t('w.areas'), node: <CustomerAreasWidget data={customerData} onDrill={setDrill} /> },
    newRepeat: { title: t('w.newRepeat'), node: <NewRepeatChart data={customerData} range={dataRange} onDrill={setDrill} /> },
    b2b: { title: t('w.b2b'), node: <B2bShareWidget data={customerData} /> },
    quiet: { title: t('w.quiet'), node: <QuietCustomersWidget data={customerData} query={query} /> },
    branches: { title: t('w.branches'), node: <BranchComparisonChart rows={adminAnalytics?.branchBuckets} buckets={dispatchTrend.map((d) => d.bucket)} branches={adminAnalytics?.filterOptions?.branches} range={dataRange} onDrill={setDrill} /> },
    calendar: { title: t('w.calendar'), node: <SalesCalendar days={adminAnalytics?.salesDays} range={dataRange} onDrill={setDrill} /> },
    pickup: { title: t('w.pickup'), node: <PickupShareChart rows={adminAnalytics?.pickup} range={dataRange} onDrill={setDrill} /> },
    mix: { title: t('w.mix'), node: <ProductMixWidget mix={adminAnalytics?.productMix} divisions={adminAnalytics?.filterOptions?.divisions} onDrill={setDrill} /> },
    brandReturns: { title: t('w.brandReturns'), node: <BrandReturnsWidget rows={adminAnalytics?.productMix?.brandReturns} /> },
    topSellers: { title: t('w.topSellers'), node: <TopSellersWidget items={abcItems} onDrill={setDrill} /> },
    risk: { title: t('w.risk'), node: <RiskInventoryTable divisionRisk={divisionRisk} query={query} /> },
    deadStock: { title: t('w.deadStock'), node: <DeadStockWidget data={deadStock} query={query} range={dataRange} /> },
    spotlight: {
      title: t('w.spotlight'),
      node: (
        <SalespersonSpotlight
          trend={salespersonTrend}
          ranking={salespersonRanking}
          goals={salespersonGoals}
          selected={selectedSalesperson}
          onSelect={setSelectedSalesperson}
          range={dataRange}
          onDrill={setDrill}
        />
      ),
    },
    salesTrend: { title: t('w.salesTrend'), node: <SalespersonTrendChart trend={salespersonTrend} range={dataRange} onDrill={setDrill} /> },
    pace: {
      title: t('w.pace'),
      node: (
        <Leaderboard
          ranking={salespersonRanking}
          goals={salespersonGoals}
          query={query}
          onSelect={setSelectedSalesperson}
          selected={selectedSalesperson}
        />
      ),
    },
    activity: { title: t('w.activity'), node: <ActivityFeedWidget events={activityFeed} /> },
    webSummary: { title: t('website.summary'), node: <WebsiteSummaryWidget data={websiteData} /> },
    webTrend: { title: t('website.trend'), node: <WebsiteTrendChart data={websiteData} /> },
    webEnquiries: { title: t('website.enquiries'), node: <WebsiteEnquiriesWidget data={websiteData} /> },
    webSources: { title: t('website.sources'), node: <WebsiteSourcesWidget data={websiteData} /> },
    webCities: { title: t('website.cities'), node: <WebsiteCitiesWidget data={websiteData} /> },
    webPages: { title: t('website.pages'), node: <WebsitePagesWidget data={websiteData} /> },
    // Absent for those who may not see attendance: WidgetGrid skips ids with no widget.
    ...(roleFlags.canViewAllAttendance ? { attendance: { title: t('w.attendance'), node: <AttendanceSummaryWidget /> } } : {}),
  };

  return (
    <div className={`${CLASSES.contentWrap} overflow-x-clip`}>
      <PageHeader
        icon={LayoutGrid}
        title={t('executiveDashboard')}
      />

      <HeroCallouts
        stockedOut={Number(stockRisk?.zeroStock || 0)}
        waiting={waiting}
        countsLoading={canApprove && !waiting}
        pendingDispatches={Number(adminAnalytics?.approvalOps?.pendingCount || 0)}
        oldestPendingHours={Number(approvalOps?.oldestPendingHours || 0)}
        salespeopleBehindPace={salespeopleBehindPace}
        onNavigate={goToCallout}
      />

      {/* Tabs and the range controls share a row only on wide screens: beside
          them on a laptop, the last tab was cut off. */}
      <div className="flex flex-col gap-2 2xl:flex-row 2xl:items-center 2xl:justify-between">
        {/* Same strip as every other page (see TabTrack). */}
        <TabTrack>
          {visibleTabs.map((tab) => {
            const isActive = currentTab === tab.id;
            const Icon = tab.icon;
            const label = t(tab.labelKey);
            return (
              <button
                key={tab.id}
                onClick={() => selectTab(tab.id)}
                aria-label={label}
                aria-current={isActive ? 'true' : undefined}
                className={tabButtonClass(isActive, visibleTabs.length)}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 truncate">
                  {label}
                </span>
              </button>
            );
          })}
        </TabTrack>

        {!competing && <div className="flex shrink-0 flex-wrap items-center gap-2 2xl:justify-end">
          <RangePicker key={query} value={range} onChange={setRange} t={t} />
          {/* This CSV holds sales, so it has no place beside website figures. */}
          {currentTab !== 'website' && <a
            href={outOfDate ? undefined : `/api/stock/admin/analytics/export?type=trends&${query}`}
            aria-disabled={outOfDate}
            download
            className={`${PILL_BUTTON_CLASS} aria-disabled:pointer-events-none aria-disabled:opacity-50`}
            title={t('downloadTrendsCsv')}
          >
            <Download className="h-4 w-4" />
            CSV
          </a>}
          {currentTab === 'me' ? meMenu : (
            <LayoutMenu items={layout.items} widgets={widgets} onChange={layout.save} onReset={layout.reset} t={t} />
          )}
        </div>}
      </div>

      {currentTab === 'me' && performanceTabs}
      {canViewAllAnalytics && !['me', 'website'].includes(currentTab) ? (
        <FilterBar options={adminAnalytics?.filterOptions} value={filters} onChange={setFilters} />
      ) : null}

      {staleNotice}
      <div aria-busy={loading} className={`space-y-4 transition-opacity duration-200 lg:space-y-6 ${loading || outOfDate ? 'pointer-events-none opacity-60' : ''}`}>
      {currentTab === 'me' ? meGrid : currentTab === 'website' && websiteError ? (
        <ErrorBox error={websiteError === 'website_not_connected' || websiteError === 'website_unavailable' ? t(`website.${websiteError}`) : websiteError} onRetry={() => setRetry((n) => n + 1)} />
      ) : (
        <WidgetGrid items={layout.items} widgets={widgets} onChange={layout.save} t={t} />
      )}

      </div>

      <ReasonDialog request={reasonDialog} onClose={() => setReasonDialog(null)} />
      {canViewAllAnalytics ? <DrillSheet request={drill} range={dataRange} onClose={() => setDrillRaw(null)} /> : null}
    </div>
  );
}

export default function AnalyticsDashboard() {
  // useSearchParams needs a Suspense boundary in the app router.
  return (
    <Suspense fallback={null}>
      <AnalyticsDashboardInner />
    </Suspense>
  );
}
