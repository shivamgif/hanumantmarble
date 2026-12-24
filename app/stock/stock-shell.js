'use client';

import { PageLoading } from '@/components/ui/flower';
import { BarChart2, BookOpen, Clock, FileText, Home, Plug, Settings, Users } from 'lucide-react';
import { getLogoutHref, StockSessionContext, useAuthUser } from '@/lib/auth-client';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLayoutPref } from '@/hooks/useLayoutPref';
import { ACCENTS, accentOf, accentText, onAccent } from '@/lib/accent.mjs';
import { useTheme } from 'next-themes';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation } from '@/lib/translations';
import BrandedLoginPage from '@/components/BrandedLoginPage';

import { canSell, getRoleFlags } from '@/lib/stock-roles.mjs';
import { loadStockUser, primeDashboard, primeStockAccess, useStockAccess } from '@/hooks/useStockAccess';
import { forgetPushOnThisDevice, useStockNotifications } from '@/hooks/useStockNotifications';
import { useStockShortcuts } from '@/hooks/useStockShortcuts';

import { TooltipProvider } from '@/components/ui/tooltip';
import StockSidebar from '@/components/stock/layout/StockSidebar';
import StockTopbar, { ShortcutsSheet } from '@/components/stock/layout/StockTopbar';
import StockNotificationsSheet from '@/components/stock/layout/StockNotificationsSheet';
import { useClockInReminder } from '@/components/stock/layout/ClockInReminder';
import OfflineBar from '@/components/stock/layout/OfflineBar';
import { Toaster } from '@/app/stock/components/stock-toast';
import { CompanyMark } from '@/components/ui/brand-mark';
import { PRODUCT_NAME } from '@/lib/product';
import { markStaffDevice } from '@/lib/analytics.mjs';

primeStockAccess();
primeDashboard();

const ALWAYS_SHOWN = new Set(['/stock', '/stock/settings']);

// Before the shell can draw (sign-in, access): the flower, in the middle of the
// window. No room is left for the sidebar, which is not there yet.
function FullScreenLoading({ label }) {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0b0f1a]">
      <PageLoading label={label} />
    </div>
  );
}

const CLASSES = {
  shell: 'relative min-h-screen bg-slate-50/80 font-sans text-slate-900 dark:bg-[#0b0f1a] dark:text-slate-100',
  sidebar: 'glass-side fixed inset-y-2 left-2 z-30 hidden rounded-3xl lg:flex lg:flex-col transition-[width] duration-200 print:!hidden',
};

export default function StockShell({ children }) {
  const { user, isLoading, error } = useAuthUser(loadStockUser);
  const { language, toggleLanguage } = useLanguage();
  const { resolvedTheme, setTheme } = useTheme();
  const pathname = usePathname();

  const dashboardSearchRef = useRef(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const { accessLoading, hasResolvedAccessOnce, accessApproved, accessMessage, accessRole, accessUser, accessTenant, accessTenants } = useStockAccess(user);
  const notificationsState = useStockNotifications({ user, accessApproved });
  const { waiting, loadNotifications } = notificationsState;
  // Pages read these through useAuthUser/useStockAccess instead of refetching.
  const sharedSession = useMemo(() => ({
    waiting,
    // After approving something, so the counts don't wait for the next poll.
    refreshWaiting: () => loadNotifications({ silent: true }),
    auth: { user, error, isLoading },
    access: { accessLoading, hasResolvedAccessOnce, accessApproved, accessMessage, accessRole, accessUser, accessTenant, accessTenants },
  }), [waiting, loadNotifications, user, error, isLoading, accessLoading, hasResolvedAccessOnce, accessApproved, accessMessage, accessRole, accessUser, accessTenant, accessTenants]);

  useEffect(() => { if (accessApproved) markStaffDevice(); }, [accessApproved]);

  // The company's accent. On <body>, not the shell, so Radix sheets and menus
  // (portalled into <body>) pick it up too. globals.css reads these. They are also
  // kept for the next visit, whose first loading screen comes before the company
  // is known (ACCENT_FROM_LAST_VISIT in layout.js); until then nothing is set here.
  const accentKey = accessTenant ? accentOf(accessTenant.accent) : null;
  useEffect(() => {
    if (!accentKey) return undefined;
    const accent = ACCENTS[accentKey];
    const colours = {
      '--accent-light': accent.light,
      '--accent-dark': accent.dark,
      '--accent-on-light': onAccent(accent.light),
      '--accent-on-dark': onAccent(accent.dark),
      '--accent-text-light': accentText(accent.light),
      '--accent-text-dark': accentText(accent.dark, true),
    };
    const { style } = document.body;
    Object.entries(colours).forEach(([name, value]) => style.setProperty(name, value));
    try { localStorage.setItem('stock-accent', JSON.stringify(colours)); } catch { /* private window: saffron next time */ }
    return () => Object.keys(colours).forEach((name) => style.removeProperty(name));
  }, [accentKey]);

  const { isApplePlatform, shortcutsOpen, setShortcutsOpen } = useStockShortcuts({ dashboardSearchRef, accessRole });

  const t = (key) => getTranslation(`stock.layout.${key}`, language);
  const tc = {
    brandFull: accessTenant?.name || PRODUCT_NAME,
    stockAccess: language === 'hi' ? 'कार्यक्षेत्र पहुंच' : 'Workspace access',
    openNotifications: language === 'hi' ? 'सूचनाएं खोलें' : 'Open notifications',
    switchToLight: language === 'hi' ? 'लाइट थीम में बदलें' : 'Switch to light theme',
    switchToDark: language === 'hi' ? 'डार्क थीम में बदलें' : 'Switch to dark theme',
    light: language === 'hi' ? 'लाइट' : 'Light',
    dark: language === 'hi' ? 'डार्क' : 'Dark',
    dashboardAria: `${accessTenant?.name || PRODUCT_NAME} ${language === 'hi' ? 'डैशबोर्ड' : 'dashboard'}`,
    mobileNav: language === 'hi' ? 'मोबाइल नेविगेशन' : 'Mobile navigation',
    adminHub: language === 'hi' ? 'एडमिन हब' : 'Admin Hub',
    dashboard: language === 'hi' ? 'डैशबोर्ड' : 'Dashboard',
    analytics: language === 'hi' ? 'विश्लेषण' : 'Analytics',
    notifications: language === 'hi' ? 'सूचनाएं' : 'Notifications',
    notificationsSubtitle: language === 'hi' ? 'संचालन अलर्ट और शिपमेंट अपडेट।' : 'Operational alerts and shipment updates.',
    unread: language === 'hi' ? 'अपठित' : 'unread',
    markAllRead: language === 'hi' ? 'सभी को पढ़ा हुआ चिन्हित करें' : 'Mark all read',
    loadingNotifications: language === 'hi' ? 'सूचनाएं लोड हो रही हैं...' : 'Loading notifications...',
    noNotifications: language === 'hi' ? 'अभी कोई सूचना नहीं है।' : 'No notifications yet.',
    open: language === 'hi' ? 'खोलें' : 'Open',
  };

  const isDarkTheme = resolvedTheme === 'dark';
  const primaryModifierLabel = isApplePlatform ? 'CMD + ' : 'Ctrl + ';
  const isUnauthorizedError = error?.message === 'Unauthorized' || error?.status === 401;

  async function handleStockLogout() {
    await forgetPushOnThisDevice();
    document.cookie = `hm-login-return-to=${encodeURIComponent('/stock')}; Path=/; Max-Age=300; SameSite=Lax`;
    window.location.href = getLogoutHref(window.location.origin);
  }

  // Keep stock, sales and personal progress together in the default seller
  // layout. A person's saved navigation order still takes precedence.
  const seller = accessRole === 'salesperson';
  const attendance = { href: '/stock/attendance', label: t('attendance'), icon: Clock, badge: waiting?.leave, queue: '/stock/attendance?view=leave&pending=1', task: language === 'hi' ? 'लंबित छुट्टियाँ' : 'Pending leave' };
  const navigationItems = [{ href: '/stock', label: t('dashboard'), icon: Home }];
  if (!seller) navigationItems.push(attendance);

  // Sellers raise estimates, approvers issue them. Stock staff reach single
  // invoices by QR or the dispatch form's picker, so no list link for them.
  // read_only_admin can still open /stock/invoices directly.
  if (!['read_only_admin', 'stock_maintainer'].includes(accessRole)) {
    navigationItems.push({ href: '/stock/invoices', label: t(seller ? 'sales' : 'invoices'), icon: FileText, badge: waiting?.invoices, queue: '/stock/invoices?tab=review', task: language === 'hi' ? 'स्वीकृति के लिए एस्टिमेट' : 'Estimates awaiting your approval' });
  }
  // Books: approvers run them, read_only_admin reads. Salespeople never see them.
  if (['admin', 'manager', 'read_only_admin'].includes(accessRole)) {
    navigationItems.push({ href: '/stock/accounts', label: t('accounts'), icon: BookOpen });
  }
  if (accessRole === 'admin' || accessRole === 'manager') {
    navigationItems.push({ href: '/stock/admin', label: t('adminDashboard'), icon: Users, badge: waiting ? waiting.shipments + waiting.requests : 0, queue: waiting?.shipments ? '/stock/admin?focus=approvals' : '/stock/admin?focus=change-requests', task: language === 'hi' ? 'स्वीकृतियाँ और बदलाव' : 'Approvals and changes' });
    navigationItems.push({ href: '/stock/tally', label: language === 'hi' ? 'टैली' : 'Tally', icon: Plug, badge: waiting?.tally, queue: '/stock/tally?tally=review', task: language === 'hi' ? 'टैली में निर्णय' : 'Tally decisions' });
    navigationItems.push({ href: '/stock/settings', label: language === 'hi' ? 'सेटिंग्स' : 'Settings', icon: Settings });
  }
  if (getRoleFlags(accessRole).canViewAllAnalytics || accessRole === 'salesperson') {
    navigationItems.push({ href: '/stock/analytics', label: t(seller ? 'progress' : 'analytics'), icon: BarChart2 });
  }

  if (seller) navigationItems.push(attendance);

  // The person's own sidebar order (Customize sidebar). The role decides which
  // links exist; the saved prefs only sort and hide those, so they can never
  // add a page. Dashboard stays first and Settings cannot be hidden, so nobody
  // locks themselves out of putting it back.
  const navKey = navigationItems.map((item) => item.href).join('|');
  const navDefaults = useMemo(() => navKey.split('|').map((id) => ({ id })), [navKey]);
  const navLayout = useLayoutPref('nav', navDefaults, accessUser?.ui_prefs?.nav);
  const byHref = Object.fromEntries(navigationItems.map((item) => [item.href, item]));
  const arrangedNav = [
    ...navLayout.items.filter((item) => item.id === '/stock'),
    ...navLayout.items.filter((item) => item.id !== '/stock'),
  ].map((item) => ({ ...byHref[item.id], hidden: item.hidden && !ALWAYS_SHOWN.has(item.id) }));
  const visibleNav = arrangedNav.filter((item) => !item.hidden);
  const saveNav = (list) => navLayout.save(list.map((item) => ({ id: item.href, span: 12, hidden: item.hidden })));

  const isActiveRoute = (href) => {
    const cleanHref = href.split('#')[0];
    if (cleanHref === '/stock') {
      return pathname === '/stock';
    }
    return pathname?.startsWith(cleanHref);
  };

  const reminder = useClockInReminder({
    t,
    enabled: accessApproved && accessRole === 'salesperson' && !isActiveRoute('/stock/attendance'),
    tenantId: accessTenant?.id,
    userId: accessUser?.id,
  });

  const besideSidebar = sidebarCollapsed ? 'lg:pl-20' : 'lg:pl-[15.5rem]';
  if (isLoading) {
    return <FullScreenLoading />;
  }

  if (error && !isUnauthorizedError) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-50 dark:bg-[#0b0f1a]">
        <div className="text-center max-w-sm px-4">
          <h1 className="text-lg font-semibold text-red-600">{t('accessError')}</h1>
          <p className="text-sm text-slate-500 mt-2">{error.message}</p>
        </div>
      </div>
    );
  }

  if (!user) {
    // The page reads the "signed out" from here instead of asking again.
    return <StockSessionContext.Provider value={sharedSession}><BrandedLoginPage returnTo="/stock" isInline /></StockSessionContext.Provider>;
  }

  if (accessLoading && !hasResolvedAccessOnce) {
    return <FullScreenLoading label={t('loadingAccess')} />;
  }

  if (!accessApproved) {
    return (
      <div className="relative min-h-screen overflow-hidden bg-background px-4 py-10 text-foreground">
        <div className="relative z-10 flex min-h-[calc(100vh-5rem)] items-center justify-center">
          <div className="max-w-xl rounded-lg border border-border bg-card p-8 shadow-card">
            <div className="mb-6 flex items-center gap-2">
              <CompanyMark name={PRODUCT_NAME} size={40} priority />
              <div>
                <p className="text-sm font-semibold text-foreground">{PRODUCT_NAME}</p>
                <p className="text-sm text-muted-foreground">{getTranslation('stock.layout.stockAccess', language)}</p>
              </div>
            </div>
            <h1 className="page-title">{t('waitingApproval')}</h1>
            <p className="mt-2 text-muted-foreground">{accessMessage}</p>
            <p className="mt-2 text-sm text-muted-foreground">{t('waitingDetails')}</p>
            <div className="mt-6 flex flex-wrap gap-2">
              <button type="button" onClick={handleStockLogout} className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted">{t('logout')}</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <StockSessionContext.Provider value={sharedSession}>
    <TooltipProvider delayDuration={200}>
    <div className={CLASSES.shell}>
      <StockSidebar
        classes={{ ...CLASSES, sidebar: `${CLASSES.sidebar} ${sidebarCollapsed ? 'w-[4.5rem]' : 'w-60'}` }}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        t={t}
        language={language}
        toggleLanguage={toggleLanguage}
        setNotificationOpen={notificationsState.setNotificationOpen}
        unreadCount={notificationsState.unreadCount}
        navigationItems={visibleNav}
        allNavItems={arrangedNav}
        onNavChange={saveNav}
        onNavReset={navLayout.reset}
        lockedNav={ALWAYS_SHOWN}
        isActiveRoute={isActiveRoute}
        user={user}
        setTheme={setTheme}
        isDarkTheme={isDarkTheme}
        handleStockLogout={handleStockLogout}
        tenant={accessTenant}
        tenants={accessTenants}
      />

      {/* Outside the page's own layer (z-10), or every side panel covers the messages about it. */}
      <Toaster reminder={reminder} />
      <div className={`relative z-10 flex min-h-screen flex-col transition-[padding] duration-200 print:!pl-0 ${besideSidebar}`}>
        {/* Printing an invoice prints the invoice, not the app around it. */}
        <div className="contents print:hidden">
        <StockTopbar
          t={t}
          language={language}
          toggleLanguage={toggleLanguage}
          setNotificationOpen={notificationsState.setNotificationOpen}
          unreadCount={notificationsState.unreadCount}
          setTheme={setTheme}
          isDarkTheme={isDarkTheme}
          handleStockLogout={handleStockLogout}
          dashboardSearchRef={dashboardSearchRef}
          accessRole={accessRole}
          sells={canSell(accessUser)}
          primaryModifierLabel={primaryModifierLabel}
          navigationItems={visibleNav}
          isActiveRoute={isActiveRoute}
          tenant={accessTenant}
          tenants={accessTenants}
        />
        </div>
        <OfflineBar language={language} />

        <main className="flex-1">
          <div className="mx-auto w-full max-w-[1600px]">
            {children}
          </div>
        </main>

        <footer className="mx-auto w-full max-w-[1600px] px-4 pb-[calc(var(--stock-dock,0px)+1.5rem)] pt-2 sm:px-6 lg:px-8 print:hidden">
          <p className="flex flex-wrap items-center gap-x-2 border-t border-border pt-4 text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">{tc.brandFull}</span>
            <span aria-hidden="true">·</span>
            <span>{t('footerTitle')}</span>
            <button type="button" onClick={() => setShortcutsOpen(true)} className="ml-auto hidden rounded-lg hover:text-foreground lg:inline">
              {language === 'hi' ? 'कीबोर्ड शॉर्टकट' : 'Keyboard shortcuts'} <kbd className="ml-1 rounded-lg border border-border bg-card px-1 font-sans">?</kbd>
            </button>
          </p>
        </footer>
      </div>

      <ShortcutsSheet open={shortcutsOpen} onOpenChange={setShortcutsOpen} isApple={isApplePlatform} language={language} />

      <StockNotificationsSheet
        t={t}
        language={language}
        notificationOpen={notificationsState.notificationOpen}
        setNotificationOpen={notificationsState.setNotificationOpen}
        unreadCount={notificationsState.unreadCount}
        notifications={notificationsState.notifications}
        notificationLoading={notificationsState.notificationLoading}
        notificationError={notificationsState.notificationError}
        notificationUpdating={notificationsState.notificationUpdating}
        markAllNotificationsRead={notificationsState.markAllNotificationsRead}
        handleNotificationNavigate={notificationsState.handleNotificationNavigate}
        pushPermission={notificationsState.pushPermission}
        enablePush={notificationsState.enablePush}
      />
    </div>
    </TooltipProvider>
    </StockSessionContext.Provider>
  );
}
