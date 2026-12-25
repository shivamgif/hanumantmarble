'use client';

import { Loading } from '@/components/ui/flower';
import Link from 'next/link';
import { useLanguage } from '@/contexts/LanguageContext';
import { TabTrack } from '../components/tab-track';
import { useCallback, useEffect, useState } from 'react';
import { BarChart3, BookOpen, HandCoins, Notebook, Plus, Receipt, Settings2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { saveList, savedList } from '@/lib/list-return';
import { useAuthUser } from '@/lib/auth-client';
import { useStockAccess } from '@/hooks/useStockAccess';
import { getRoleFlags } from '@/lib/stock-roles.mjs';
import { CLASSES, PILL_PRIMARY_BUTTON_CLASS, tabButtonClass, KBD_ON_PRIMARY_CLASS } from '../lib/stock-utils';
import { ErrorBox } from '../components/error-box';
import { PageHeader } from '../components/page-header';
import { SelectField } from '@/components/ui/select';
import { StockToast } from '../components/stock-toast';
import { useAccountsText, VoucherSheet } from '../components/voucher-form';
import { DayBookPanel, GstReturnsPanel, LedgersPanel, OutstandingPanel, ReportsPanel, SetupPanel } from '../components/accounts-panels';

/**
 * Books per business. Approvers run everything; read_only_admin reads.
 */
export default function AccountsPage() {
  const t = useAccountsText();
  const hi = useLanguage().language === 'hi';
  const { user } = useAuthUser();
  const { accessRole, accessUser } = useStockAccess(user);
  const isApprover = getRoleFlags(accessRole).canApprove;

  const [businesses, setBusinesses] = useState(null);
  const searchParams = useSearchParams();
  const [back] = useState(() => savedList('/stock/accounts', searchParams)); // returning from a ledger
  const [businessId, setBusinessId] = useState(back.businessId ?? null);
  const [loadedLedgers, setLoadedLedgers] = useState(null);
  const ledgers = loadedLedgers?.businessId === businessId ? loadedLedgers.list : null; // never another business's
  const [tab, setTab] = useState(back.tab || 'daybook');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [toast, setToast] = useState(null);
  const [error, setError] = useState('');
  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  useEffect(() => {
    fetch('/api/stock/businesses', { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load businesses');
        const active = json.businesses.filter((b) => b.isActive);
        setBusinesses(active);
        setBusinessId((id) => (active.some((b) => b.id === id) ? id : active[0]?.id ?? null));
      })
      .catch((err) => setError(err.message));
  }, []);

  // Ledgers for the voucher form; the panels load their own views.
  useEffect(() => {
    if (!businessId) return undefined;
    let current = true;
    setError('');
    fetch(`/api/stock/accounts/ledgers?businessId=${businessId}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load ledgers');
        if (current) setLoadedLedgers({ businessId, list: json.ledgers });
      })
      .catch((err) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [businessId, refreshKey]);

  const business = businesses?.find((b) => b.id === businessId);
  const view = business ? { id: business.id, legal_name: business.legalName } : null;
  const tabs = ['daybook', 'outstanding', 'ledgers', 'reports', 'gst', 'setup'];
  const tabIcons = { daybook: BookOpen, outstanding: HandCoins, ledgers: Notebook, reports: BarChart3, gst: Receipt, setup: Settings2 };
  const panelProps = { business: view, isApprover, refreshKey, onChanged: refresh, notify: setToast, t };

  return (
    <div className={CLASSES.contentWrap} onClickCapture={() => saveList('/stock/accounts', { tab, businessId })}>
      <PageHeader
        icon={BookOpen}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={(
          <>
            {businesses?.length === 1 && <span className="text-sm font-medium [overflow-wrap:anywhere]">{businesses[0].legalName}</span>}
            {businesses?.length > 1 ? (
              <SelectField aria-label={t('business')} value={businessId ?? ''} onChange={(e) => setBusinessId(Number(e.target.value))} className="w-auto min-w-[12rem]">
                {businesses.map((b) => <option key={b.id} value={b.id}>{b.legalName}</option>)}
              </SelectField>
            ) : null}
            {isApprover && view ? (
              <button type="button" onClick={() => setSheetOpen(true)} disabled={!ledgers} className={PILL_PRIMARY_BUTTON_CLASS} aria-keyshortcuts="N">
                <Plus /> {t('newVoucher')} <kbd aria-hidden="true" className={KBD_ON_PRIMARY_CLASS}>N</kbd>
              </button>
            ) : null}
          </>
        )}
        tabs={view && tabs.length > 1 ? (
          <TabTrack role="tablist">
            {tabs.map((key) => { const Icon = tabIcons[key]; return (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={tabButtonClass(tab === key, tabs.length)}>
                <Icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 truncate">{t(key)}</span>
              </button>
            ); })}
          </TabTrack>
        ) : null}
      />

      {error ? <ErrorBox error={error} onRetry={businesses ? refresh : undefined} /> : null}

      {view ? (
        <>
          {tab === 'daybook' ? <DayBookPanel {...panelProps} role={accessRole} me={accessUser?.id} /> : null}
          {tab === 'outstanding' ? <OutstandingPanel {...panelProps} /> : null}
          {tab === 'ledgers' ? <LedgersPanel {...panelProps} /> : null}
          {tab === 'reports' ? <ReportsPanel {...panelProps} /> : null}
          {tab === 'gst' ? <GstReturnsPanel {...panelProps} /> : null}
          {tab === 'setup' ? <SetupPanel {...panelProps} /> : null}
          <VoucherSheet open={sheetOpen && Boolean(ledgers)} onOpenChange={setSheetOpen} business={view} ledgers={ledgers || []}
            onSaved={(message) => { setToast({ type: 'success', message }); refresh(); }} t={t} />
        </>
      ) : !error && businesses?.length === 0 ? (
        <section className={CLASSES.card}>
          <h2 className={CLASSES.title}>{hi ? 'कोई सक्रिय व्यवसाय नहीं है' : 'No active business'}</h2>
          {isApprover ? (
            <Link className="mt-2 inline-block text-sm underline" href="/stock/settings?tab=gst">
              {hi ? 'जीएसटी और शाखाएँ खोलें' : 'Open GST and branches'}
            </Link>
          ) : <p className="mt-2 text-sm">{hi ? 'अपने प्रबंधक से संपर्क करें।' : 'Ask a manager to activate a business.'}</p>}
        </section>
      ) : !error ? <Loading rows={6} /> : null}

      <StockToast toast={toast} />
    </div>
  );
}
