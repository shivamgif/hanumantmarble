'use client';

import { backFrom } from '@/lib/list-return';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { ArrowLeft, Pencil, Printer } from 'lucide-react';
import { PageSkeleton } from '@/components/ui/skeleton';
import { InvoiceDocument, useInvoiceText } from '../../components/invoice-document';
import { InvoiceHistory } from '../../components/invoice-history';
import { WhatsAppSendButton, WhatsAppSends } from '../../components/invoice-whatsapp';
import { CLASSES, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../../lib/stock-utils';

/** An invoice as staff see it: the printable document, WhatsApp sends and its history. */
export default function InvoicePrintPage() {
  const { id } = useParams();
  const searchParams = useSearchParams();
  const t = useInvoiceText();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [company, setCompany] = useState(null);
  // Bumped after a send or revoke so the sends list and the history reload.
  const [sentKey, setSentKey] = useState(0);

  useEffect(() => {
    fetch('/api/stock/company', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => setCompany(json?.company || null))
      .catch(() => setCompany(null));
  }, []);

  useEffect(() => {
    fetch(`/api/stock/sales-invoices/${id}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load invoice');
        setData(json);
      })
      .catch((err) => setError(err.message));
  }, [id]);

  if (error) return <div className={CLASSES.contentWrap}><p className="text-sm text-rose-500">{error}</p></div>;
  if (!data?.invoice) return <PageSkeleton />;
  const { invoice } = data;

  return (
    <InvoiceDocument
      invoice={invoice}
      seller={data.seller}
      company={company}
      toolbar={(
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <Link href={backFrom(searchParams, '/stock/invoices')} className={PILL_BUTTON_CLASS}>
            <ArrowLeft className="h-3.5 w-3.5" /> {t('back')}
          </Link>
          <div className="flex flex-wrap gap-2">
            {/* From a notification: straight to the review, not back through the list. */}
            {data.canEdit ? <Link href={`/stock/invoices?review=${invoice.id}`} className={PILL_BUTTON_CLASS}><Pencil className="h-3.5 w-3.5" /> {t('review')}</Link> : null}
            {data.canShare ? <WhatsAppSendButton invoice={invoice} t={t} onSent={() => setSentKey((k) => k + 1)} /> : null}
            <button type="button" onClick={() => window.print()} className={PILL_PRIMARY_BUTTON_CLASS}>
              <Printer className="h-3.5 w-3.5" /> {t('print')}
            </button>
          </div>
        </div>
      )}
    >
      <WhatsAppSends invoiceId={invoice.id} t={t} canShare={data.canShare} refreshKey={sentKey} onChange={() => setSentKey((k) => k + 1)} />
      <InvoiceHistory key={sentKey} invoiceId={invoice.id} t={t} />
    </InvoiceDocument>
  );
}
