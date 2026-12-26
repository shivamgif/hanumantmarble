'use client';

import { PageLoading } from '@/components/ui/flower';
import { backFrom } from '@/lib/list-return';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { ArrowLeft, Printer } from 'lucide-react';
import { InvoiceDocument, useInvoiceText } from '../../../components/invoice-document';
import { formatRupees } from '../../../components/invoice-form';
import { CLASSES, formatDateTime, PILL_BUTTON_CLASS, DOC_ACTIONS_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../../../lib/stock-utils';
import { WhatsAppSendButton, WhatsAppSends } from '../../../components/invoice-whatsapp';

const NOTE = 'rounded-lg px-4 py-2 text-sm font-medium print:hidden';

/** An invoice billed in Tally, on the same page as the app's own: the paper, then its dispatches. */
export default function TallyInvoicePage() {
  const { id } = useParams();
  const searchParams = useSearchParams();
  const t = useInvoiceText();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [company, setCompany] = useState(null);
  const [sentKey, setSentKey] = useState(0);

  useEffect(() => {
    fetch('/api/stock/company', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => setCompany(json?.company || null))
      .catch(() => setCompany(null));
  }, []);

  useEffect(() => {
    fetch(`/api/stock/tally-invoices/${id}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load invoice');
        setData(json);
      })
      .catch((err) => setError(err.message));
  }, [id]);

  if (error) return <div className={CLASSES.contentWrap}><p className="text-sm text-rose-500">{error}</p></div>;
  if (!data?.invoice) return <PageLoading />;
  const { invoice } = data;
  const api = `/api/stock/tally-invoices/${invoice.id}/whatsapp`;

  const toolbar = (
    <div className="space-y-2 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={backFrom(searchParams, '/stock/invoices')} className={PILL_BUTTON_CLASS}>
          <ArrowLeft className="h-3.5 w-3.5" /> {t('back')}
        </Link>
        <span className="ml-auto text-xs text-slate-500">
          {t('billedInTally')}
          {data.appInvoice ? (
            <Link href={`/stock/invoices/${data.appInvoice.id}`} className="hover:underline">
              {' '}· {t('appRef')} {data.appInvoice.number || `#${data.appInvoice.id}`}
            </Link>
          ) : null}
        </span>
        <div className={`${DOC_ACTIONS_CLASS} empty:hidden`}>
          {data.canSend ? <WhatsAppSendButton invoice={invoice} api={api} t={t} onSent={() => setSentKey((k) => k + 1)} /> : null}
          {data.linesLoaded ? (
            <button type="button" onClick={() => window.print()} className={PILL_PRIMARY_BUTTON_CLASS}>
              <Printer className="h-3.5 w-3.5" /> {t('print')}
            </button>
          ) : null}
        </div>
      </div>
      {invoice.status === 'cancelled' ? <p className={`${NOTE} bg-rose-500/10 text-rose-700`}>{t('deletedInTally')}</p> : null}
      {data.held ? <p className={`${NOTE} bg-amber-500/10 text-amber-700`}>{t('heldInTally')}</p> : null}
      {data.einvoiceGap ? <p className={`${NOTE} bg-amber-500/10 text-amber-700 dark:text-amber-300`}>{t(data.einvoiceGap === 'missing' ? 'tallyIrnMissing' : 'tallyIrnUnread')}</p> : null}
      {data.ewbGap ? <p className={`${NOTE} bg-amber-500/10 text-amber-700 dark:text-amber-300`}>{t(data.ewbGap === 'missing' ? 'tallyEwbMissing' : 'tallyEwbUnread', { limit: formatRupees(data.seller?.business?.ewbThreshold ?? 50000) })}</p> : null}
    </div>
  );

  const dispatches = (
    <section className="glass-panel space-y-2 rounded-lg p-4 print:hidden">
      <h2 className="text-sm font-semibold">{t('linkedDispatches')}</h2>
      {data.dispatches.length ? (
        <ul className="space-y-1 text-sm">
          {data.dispatches.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-2">
              <Link href={`/stock?view=dispatches&entityType=outbound_shipment&entityId=${d.id}`} className="font-medium hover:underline">{d.shipment_number}</Link>
              <span className="text-slate-500">{formatDateTime(d.date)} · {d.customer || '—'}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-slate-500">{t('noLinkedDispatches')}</p>}
    </section>
  );

  // History invoices arrive as headers first; their items follow (the backfill).
  if (!data.linesLoaded) {
    return (
      <div className={CLASSES.contentWrap}>
        {toolbar}
        <section className="glass-panel space-y-1 rounded-lg p-4">
          <p className="text-lg font-semibold">
            {invoice.kind === 'credit_note' ? t('creditNoteTitle') : t('taxInvoice')} {invoice.invoice_number}
          </p>
          <p className="text-sm">
            {invoice.customer_id ? <Link href={`/stock/customers/${invoice.customer_id}`} className="hover:underline">{invoice.bill_to_name}</Link> : invoice.bill_to_name}
            {invoice.bill_to_address ? <span className="text-slate-500"> · {invoice.bill_to_address.split('\n')[0]}</span> : null}
          </p>
          <p className="text-xs text-slate-500">
            {formatDateTime(invoice.invoice_date_text)}{invoice.salesperson_name ? ` · ${invoice.salesperson_name}` : ''}
          </p>
          <p className="text-sm font-semibold tabular-nums">{formatRupees(invoice.grand_total)}</p>
          <p className="pt-2 text-sm text-slate-500">{t('linesComing')}</p>
        </section>
        {dispatches}
      </div>
    );
  }

  return (
    <InvoiceDocument invoice={invoice} seller={data.seller} company={company} fromTally toolbar={toolbar}>
      <WhatsAppSends invoiceId={invoice.id} api={api} t={t} canShare={data.canSend} refreshKey={sentKey} onChange={() => setSentKey((k) => k + 1)} />
      {dispatches}
    </InvoiceDocument>
  );
}
