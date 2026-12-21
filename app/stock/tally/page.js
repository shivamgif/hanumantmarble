'use client';

import { Plug } from 'lucide-react';
import { useAuthUser } from '@/lib/auth-client';
import { useStockAccess } from '@/hooks/useStockAccess';
import { getRoleFlags } from '@/lib/stock-roles.mjs';
import { useLanguage } from '@/contexts/LanguageContext';
import { CLASSES } from '../lib/stock-utils';
import { PageHeader } from '../components/page-header';
import { TallyPanel } from '../components/tally-panel';

/** Everything between Tally and the app: its connection, what to review and the links. Admins and managers. */
export default function TallyPage() {
  const hi = useLanguage().language === 'hi';
  const { user } = useAuthUser();
  const { accessRole } = useStockAccess(user);

  if (!getRoleFlags(accessRole).canApprove) {
    return (
      <div className={CLASSES.contentWrap}>
        <p className="text-sm text-muted-foreground">{hi ? 'यह पेज आपकी कंपनी के एडमिन और मैनेजर के लिए है।' : 'This page is for your company\'s admins and managers.'}</p>
      </div>
    );
  }

  return (
    <div className={CLASSES.contentWrap}>
      <PageHeader icon={Plug} title={hi ? 'टैली' : 'Tally'} subtitle={hi ? 'टैली से आए बिल: क्या जाँचना है, क्या जोड़ना है और कनेक्शन।' : 'Bills from Tally: what to review, what to link, and the connection.'} />
      <TallyPanel />
    </div>
  );
}
