'use client';

import { Loading } from '@/components/ui/flower';
import { TabTrack } from '../components/tab-track';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight, Building2, MapPin, Ruler, Settings, Users } from 'lucide-react';
import { useAuthUser } from '@/lib/auth-client';
import { useStockAccess } from '@/hooks/useStockAccess';
import { getRoleFlags } from '@/lib/stock-roles.mjs';
import { useLanguage } from '@/contexts/LanguageContext';
import { CLASSES, tabButtonClass } from '../lib/stock-utils';
import { CompanyPanel } from '../components/company-panel';
import { PageHeader } from '../components/page-header';
import { BranchesPanel } from '../components/branches-panel';
import { ItemTypesPanel } from '../components/item-types-panel';

const TABS = [
  { key: 'company', label: 'Company', hi: 'कंपनी', icon: Building2 },
  { key: 'gst', label: 'GST & branches', hi: 'GST और शाखाएँ', icon: MapPin },
  { key: 'units', label: 'Item units', hi: 'आइटम की इकाइयाँ', icon: Ruler },
  { key: 'more', label: 'Users & attendance', hi: 'उपयोगकर्ता और हाज़िरी', icon: Users },
];

/**
 * One place for a company's own setup, as in other business software.
 * Each tab is the panel that already existed elsewhere; the panels check
 * permissions with their own APIs.
 */
export default function SettingsPage() {
  return <Suspense fallback={<Loading className="h-28" />}><SettingsContent /></Suspense>;
}

function SettingsContent() {
  const hi = useLanguage().language === 'hi';
  const { user } = useAuthUser();
  const { accessRole } = useStockAccess(user);
  const requested = useSearchParams().get('tab');
  const tab = TABS.some((entry) => entry.key === requested) ? requested : 'company';
  const setTab = (key) => window.history.replaceState(null, '', '/stock/settings?tab=' + key);

  if (!getRoleFlags(accessRole).canApprove) {
    return (
      <div className={CLASSES.contentWrap}>
        <p className="text-sm text-muted-foreground">Settings are for your company&apos;s admins and managers.</p>
      </div>
    );
  }

  return (
    <div className={CLASSES.contentWrap}>
      <PageHeader
        icon={Settings}
        title={hi ? 'सेटिंग्स' : 'Settings'}
        tabs={(
          <TabTrack role="tablist">
            {TABS.map(({ key, label, hi: labelHi, icon: Icon }) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={tabButtonClass(tab === key, TABS.length)}>
                <Icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 truncate">{key === 'more' && !getRoleFlags(accessRole).canManageUsers ? (hi ? 'हाज़िरी' : 'Attendance') : hi ? labelHi : label}</span>
              </button>
            ))}
          </TabTrack>
        )}
      />

      {tab === 'company' ? <CompanyPanel /> : null}
      {tab === 'gst' ? <BranchesPanel /> : null}
      {tab === 'units' ? <ItemTypesPanel /> : null}
      {tab === 'more' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {[
            getRoleFlags(accessRole).canManageUsers && { href: '/stock/admin?focus=users', title: hi ? 'उपयोगकर्ता और भूमिकाएँ' : 'Users & roles', text: hi ? 'ईमेल से स्टाफ़ जोड़ें, उनकी भूमिका, डिवीज़न और शाखा तय करें।' : 'Add staff by email, set their role, divisions and home branch.' },
            { href: '/stock/attendance?view=settings', title: hi ? 'हाज़िरी के नियम' : 'Attendance rules', text: hi ? 'शिफ्ट का समय, साप्ताहिक अवकाश, छुट्टियाँ, सेल्फ़ी और कियोस्क।' : 'Shift timings, weekly off, holidays, selfies and kiosks.' },
          ].filter(Boolean).map(({ href, title, text }) => (
            <Link key={href} href={href} className={`${CLASSES.card} group block transition-colors hover:border-foreground/30`}>
              <h2 className={`${CLASSES.title} flex items-center justify-between`}>
                {title} <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5" />
              </h2>
              <p className="mt-1 text-sm text-slate-500">{text}</p>
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
