'use client';

import { PageLoading } from '@/components/ui/flower';
import { backFrom } from '@/lib/list-return';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { ArrowLeft, Pencil, Printer, RefreshCw } from 'lucide-react';
import { InvoiceDocument, useInvoiceText } from '../../components/invoice-document';
import { InvoiceHistory } from '../../components/invoice-history';
import { WhatsAppSendButton, WhatsAppSends } from '../../components/invoice-whatsapp';
import { ESTIMATE_APPROVAL } from '@/lib/gst-invoice.mjs';
import { CLASSES, PILL_BUTTON_CLASS, DOC_ACTIONS_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../../lib/stock-utils';

/** An invoice as staff see it: the printable document, WhatsApp sends and its history. */
export default function InvoicePrintPage() {
  const { id } = useParams();
  const searchParams = useSearchParams();
  const t = useInvoiceText();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [checking, setChecking] = useState(false);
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
    const controller = new AbortController();
    const { signal } = controller;
    setChecking(true);
    fetch(`/api/stock/sales-invoices/${id}`, { cache: 'no-store', signal })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load invoice');
        if (signal.aborted) return;
        setData(json);
        setError('');
        if (revision) setSentKey((k) => k + 1);
      })
      .catch((err) => { if (!signal.aborted) setError(err.message); })
      .finally(() => { if (!signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [id, revision]);

  // The document may have been issued, or the customer billed, while the seller
  // was in another app. Recheck on return, without polling or creating a WhatsApp link.
  const pending = data?.invoice?.status === 'pending';
  useEffect(() => {
    if (!pending) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') setRevision((n) => n + 1);
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [pending]);

  const checkStatus = (
    <button type="button" disabled={checking} onClick={() => setRevision((n) => n + 1)}
      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-foreground disabled:opacity-60 hover:bg-muted focus-ring">
      <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
      {t(checking ? 'checkingStatus' : 'checkStatus')}
    </button>
  );
  if (error) return <div className={CLASSES.contentWrap}><p role="alert" className="text-sm text-rose-500">{error}</p>{checkStatus}</div>;
  if (!data?.invoice || Number(data.invoice.id) !== Number(id)) return <PageLoading />;
  const { invoice } = data;

  return (
    <InvoiceDocument
      invoice={invoice}
      seller={data.seller}
      company={company}
      statusAction={checkStatus}
      toolbar={(
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <Link href={backFrom(searchParams, '/stock/invoices')} className={PILL_BUTTON_CLASS}>
            <ArrowLeft className="h-3.5 w-3.5" /> {t('back')}
          </Link>
          {/* From a notification: straight to the review, not back through the list. */}
          {data.canEdit ? <Link href={`/stock/invoices?review=${invoice.id}`} className={`${PILL_BUTTON_CLASS} ml-auto`}><Pencil className="h-3.5 w-3.5" /> {t(ESTIMATE_APPROVAL ? 'review' : 'edit')}</Link> : null}
          <div className={DOC_ACTIONS_CLASS}>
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
