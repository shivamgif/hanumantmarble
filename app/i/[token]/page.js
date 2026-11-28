'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Download } from 'lucide-react';
import { PageSkeleton } from '@/components/ui/skeleton';
import { InvoiceDocument, useInvoiceText } from '@/app/stock/components/invoice-document';
import { PILL_PRIMARY_BUTTON_CLASS } from '@/app/stock/lib/stock-utils';

/**
 * What a customer sees from a WhatsApp link: the invoice, read-only, and a
 * Download PDF button (the browser's print → Save as PDF, named after the
 * invoice). No sign-in; the link's secret is the only key, and it stops
 * working after 30 days or when the sender turns it off.
 */
export default function SharedInvoicePage() {
  const { token } = useParams();
  const t = useInvoiceText();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`/api/invoice-link/${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || t('linkGone'));
        setData(json);
      })
      .catch((err) => setError(err.message));
  }, [token, t]);

  const number = data?.invoice?.invoice_number || data?.invoice?.proforma_number;
  // The saved PDF takes the page title as its file name.
  useEffect(() => {
    if (number) document.title = number.replace(/[\\/]/g, '-');
  }, [number]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <p className="max-w-sm text-center text-sm text-slate-600 dark:text-slate-300">{error}</p>
      </div>
    );
  }
  if (!data) return <PageSkeleton />;

  return (
    <InvoiceDocument
      publicView
      invoice={data.invoice}
      seller={data.seller}
      company={data.company}
      toolbar={(
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <p className="text-xs text-slate-500">
            {t('linkWorksUntil', { date: new Date(data.expiresAt).toLocaleDateString('en-IN', { dateStyle: 'medium' }) })}
          </p>
          <button type="button" onClick={() => window.print()} className={PILL_PRIMARY_BUTTON_CLASS}>
            <Download className="h-3.5 w-3.5" /> {t('downloadPdf')}
          </button>
        </div>
      )}
    />
  );
}
