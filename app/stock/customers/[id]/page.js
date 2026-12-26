'use client';

import { PageLoading } from '@/components/ui/flower';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { MessageCircle, Phone, Plus, UserRound } from 'lucide-react';
import { canSell, getRoleFlags } from '@/lib/stock-roles.mjs';
import { phoneKey } from '@/lib/stock-customer-match.mjs';
import { invoiceHref } from '@/lib/tally-invoice-roles.mjs';
import { useAuthUser } from '@/lib/auth-client';
import { useStockAccess } from '@/hooks/useStockAccess';
import { useLanguage } from '@/contexts/LanguageContext';
import { followUpText, formatRupees, invoiceStatus, useInvoiceText } from '../../components/invoice-form';
import { PageHeader } from '../../components/page-header';
import { Badge } from '@/components/ui/badge';
import { STATUS_BADGE } from '../../components/credit-notes';
import { CLASSES, formatDateTime, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../../lib/stock-utils';
import { ErrorBox } from '../../components/error-box';
import { formatDay } from '@/lib/dates.mjs';

function List({ title, rows, empty, children }) {
  return (
    <section className="glass-panel overflow-hidden rounded-lg">
      <h2 className="border-b border-border px-4 py-3 text-sm font-semibold text-foreground">{title} <span className="font-normal text-muted-foreground">{rows.length}</span></h2>
      {rows.length ? <ul className="divide-y divide-border">{rows.map(children)}</ul> : <p className="px-4 py-6 text-sm text-muted-foreground">{empty}</p>}
    </section>
  );
}
const ROW = 'flex items-center justify-between gap-4 px-4 py-3 text-sm transition-colors hover:bg-muted/60';

/** A customer at a glance: what they were quoted, what they took, and what they paid for it. */
export default function CustomerPage() {
  const { id } = useParams();
  const t = useInvoiceText();
  const { language } = useLanguage();
  const { user } = useAuthUser();
  const { accessRole, accessUser } = useStockAccess(user);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`/api/stock/customers/${id}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load customer');
        setData(json);
      })
      .catch((err) => setError(err.message));
  }, [id]);

  if (error) return <div className={CLASSES.contentWrap}><ErrorBox error={error} /></div>;
  if (!data) return <PageLoading />;
  const { customer, invoices, dispatches, items } = data;
  const phone = phoneKey(customer.phone);

  return (
    <div className={CLASSES.contentWrap}>
      <PageHeader
        icon={UserRound}
        title={customer.name}
        subtitle={customer.phone}
        actions={(
          <>
            {phone.length === 10 ? (
              <>
                <a href={`tel:+91${phone}`} className={PILL_BUTTON_CLASS}><Phone className="h-3.5 w-3.5" /> {t('call')}</a>
                <a href={`https://wa.me/91${phone}`} target="_blank" rel="noreferrer" className={PILL_BUTTON_CLASS}><MessageCircle className="h-3.5 w-3.5" /> WhatsApp</a>
              </>
            ) : null}
            {canSell(accessUser) || getRoleFlags(accessRole).canApprove ? (
              <Link href={`/stock/invoices?new=estimate&customer=${customer.id}`} className={PILL_PRIMARY_BUTTON_CLASS}><Plus /> {t('newEstimate')}</Link>
            ) : null}
          </>
        )}
      />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <List title={t('title')} rows={invoices} empty={t('noInvoices')}>
          {(row) => (
            <li key={`${row.source}-${row.id}`}>
              <Link href={`${row.source === 'tally' ? `/stock/invoices/tally/${row.id}` : `/stock/invoices/${row.id}`}?from=/stock/customers/${customer.id}`} className={ROW}>
                <span className="min-w-0">
                  <span className="block [overflow-wrap:anywhere] font-medium text-foreground">{row.number || `${t('estimate')} #${row.id}`}{row.tallyNumber && row.tallyNumber !== row.number ? ` · Tally ${row.tallyNumber}` : ''}</span>
                  <span className="text-xs text-muted-foreground">{formatDateTime(row.date)}{row.source === 'tally' ? ` · ${t('billedInTally')}` : ''}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-semibold tabular-nums">{formatRupees(row.total)}</span>
                  {row.source === 'tally' ? (
                    <span className="text-xs text-muted-foreground">
                      {row.deleted ? t('deletedInTally') : row.kind === 'credit_note' ? t('creditNote') : row.dispatches ? t('dispatched') : t('notDispatched')}
                    </span>
                  ) : row.status === 'pending' ? (
                    <Badge variant={row.billed ? 'approved' : 'pending'}>{followUpText(row, t, language)}</Badge>
                  ) : (
                    <Badge variant={STATUS_BADGE[invoiceStatus(row)] || 'neutral'}>{t(invoiceStatus(row))}</Badge>
                  )}
                </span>
              </Link>
            </li>
          )}
        </List>
        <List title={t('itemsBought')} rows={items} empty={t('nothingBought')}>
          {(row) => (
            <li key={row.itemId} className={ROW}>
              <span className="min-w-0">
                <span className="block [overflow-wrap:anywhere] font-medium text-foreground">{row.name}</span>
                <span className="text-xs text-muted-foreground">{row.sku} · {formatDay(row.soldOn)}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-semibold tabular-nums">{formatRupees(row.rate)}</span>
                <span className="text-xs text-muted-foreground">/ {row.unit} · {t('inclGst')}</span>
              </span>
            </li>
          )}
        </List>
        <List title={t('dispatches')} rows={dispatches} empty={t('noDispatches')}>
          {(row) => (
            // Two links in one row: the dispatch, and the invoice its number names.
            <li key={row.id} className={ROW}>
              <span className="min-w-0">
                <Link href={`/stock?view=dispatches&entityType=outbound_shipment&entityId=${row.id}`} className="block [overflow-wrap:anywhere] font-medium text-foreground hover:underline">{row.shipment_number}</Link>
                <span className="text-xs text-muted-foreground">
                  {row.invoice_number ? (
                    invoiceHref(row, accessRole)
                      ? <Link href={invoiceHref(row, accessRole)} className="text-brand-primary hover:underline">{row.invoice_number}</Link>
                      : row.invoice_number
                  ) : null}
                  {row.invoice_number ? ' · ' : ''}{formatDateTime(row.created_at)} · {row.approval_status.replace(/_/g, ' ')}
                </span>
              </span>
              {row.value != null ? <span className="shrink-0 tabular-nums">{formatRupees(row.value)} <span className="text-xs text-muted-foreground">{t('exclGst')}</span></span> : null}
            </li>
          )}
        </List>
      </div>
    </div>
  );
}
