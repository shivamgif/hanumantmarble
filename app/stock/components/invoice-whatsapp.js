'use client';

import { toast } from '@/app/stock/components/stock-toast';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link2Off, Phone } from 'lucide-react';
import { WhatsAppGlyph } from '@/components/ui/whatsapp-button';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import { SwipeAction } from '@/components/ui/swipe-row';
import { useLanguage } from '@/contexts/LanguageContext';
import { paperPdf } from '@/lib/invoice-pdf.mjs';
import { invoiceTemplate, renderTemplate, showPhone, waMeUrl, waPhone } from '@/lib/whatsapp.mjs';
import { PILL_BASE, PILL_BUTTON_CLASS } from '../lib/stock-utils';
import { InvoiceDocument, useInvoiceText } from './invoice-document';
import { formatDayTime } from '@/lib/dates.mjs';

const when = (value, language) => formatDayTime(value, { locale: language === 'hi' ? 'hi-IN' : 'en-IN' });

const shares = (file) => Boolean(navigator.canShare?.({ files: [file] }));
/** A phone or tablet whose share list takes a PDF. A computer's share list rarely has WhatsApp, so it saves the file instead. */
const canSharePdf = () => window.matchMedia('(pointer: coarse)').matches && shares(new File([''], 'a.pdf', { type: 'application/pdf' }));

function saveFile(file) {
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Draws the customer's copy off screen and hands back { copy, file }. Mounted only while the dialog is open. */
function CustomerPdf({ api, onReady, onError }) {
  const [copy, setCopy] = useState(null);
  const box = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${api}?copy=1`, { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error);
        setCopy(json);
      })
      .catch((err) => { if (!controller.signal.aborted) onError(err); });
    return () => controller.abort();
  }, [api, onError]);

  const drawn = useCallback(() => {
    const paper = box.current?.querySelector('.paper');
    if (!paper) return;
    paperPdf(paper, copy.invoice.invoice_number || copy.invoice.proforma_number || `Estimate-${copy.invoice.id}`)
      // Closed meanwhile: nobody is waiting for it.
      .then((file) => { if (box.current) onReady({ copy, file }); })
      .catch((err) => { if (box.current) onError(err); });
  }, [copy, onReady, onError]);

  if (!copy) return null;
  // Wider than A4 plus the wrapper's padding, so the sheet is drawn at full size, never zoomed.
  return createPortal(
    <div ref={box} inert aria-hidden="true" className="pointer-events-none fixed left-[-10000px] top-0 w-[250mm] print:hidden">
      <InvoiceDocument publicView {...copy} onReady={drawn} />
    </div>,
    document.body
  );
}

/**
 * The send dialog: the PDF is made while the sender checks the customer's
 * number. On a phone the button opens the share list with the PDF (a browser
 * cannot choose the chat; the link under it starts one with a customer who is
 * not in the sender's WhatsApp list yet). On a computer it saves the PDF and opens the chat.
 * `api`: the invoice's …/whatsapp route (app or Tally invoice).
 */
function useWhatsAppSend({ api, t, title, onSent }) {
  const { language } = useLanguage();
  const [request, setRequest] = useState(null);
  const [ready, setReady] = useState(false);
  // What `request`, built when the dialog opened, reads once the PDF exists.
  const made = useRef(null);

  const chatUrl = (phone) => {
    const { invoice, seller } = made.current.copy;
    const { name, params } = invoiceTemplate(invoice, seller.business.legalName);
    return waMeUrl(waPhone(phone), renderTemplate(name, language, params));
  };

  const send = async (phone, share) => {
    const { file } = made.current;
    try {
      // First thing in the tap, with nothing awaited before it, or the browser refuses.
      if (share) await navigator.share({ files: [file] });
      else {
        saveFile(file);
        window.open(chatUrl(phone), '_blank', 'noopener');
        toast.success(t('whatsappAttach', { file: file.name }));
      }
    } catch (err) {
      if (err.name !== 'AbortError') toast.error(t('whatsappFailed')); // AbortError: they closed the share list
      return;
    }
    const res = await fetch(api, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, language }),
    }).catch(() => null);
    if (res?.ok) onSent?.();
    else toast.error(t('whatsappNotLogged'));
  };

  const open = (phone) => {
    const share = canSharePdf();
    made.current = null;
    setReady(false);
    setRequest({
      title: title ? `${t('whatsappSendTitle')} · ${title}` : t('whatsappSendTitle'),
      description: t(share ? 'whatsappShareHint' : 'whatsappSaveHint'),
      inputType: 'tel',
      placeholder: t('whatsappNumber'),
      initialValue: waPhone(phone) ? String(phone) : '',
      isValid: (value) => Boolean(waPhone(value)),
      extra: (value) => (share && made.current && waPhone(value) ? (
        <a href={chatUrl(value)} target="_blank" rel="noreferrer" className="mt-2 flex min-h-11 items-center justify-center rounded-lg text-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground focus-ring">
          {t('whatsappOpenChat')}
        </a>
      ) : null),
      confirmText: t(share ? 'whatsappSharePdf' : 'whatsappSavePdf'),
      dismissText: t('goBack'),
      onSubmit: (value) => send(value, share),
    });
  };

  const onReady = useCallback((result) => { made.current = result; setReady(true); }, []);
  const onError = useCallback((err) => { setRequest(null); toast.error(err.message || t('whatsappFailed')); }, [t]);

  return {
    open,
    dialog: (
      <>
        <ReasonDialog request={request} onClose={() => setRequest(null)} busyText={ready ? null : t('whatsappPreparing')} />
        {request ? <CustomerPdf api={api} onReady={onReady} onError={onError} /> : null}
      </>
    ),
  };
}

/** "WhatsApp" on an invoice page, for what may be sent (invoiceTemplate). */
export function WhatsAppSendButton({ invoice, t, onSent, api = `/api/stock/sales-invoices/${invoice.id}/whatsapp` }) {
  const { open, dialog } = useWhatsAppSend({ api, t, onSent });
  if (!invoiceTemplate(invoice, '')) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => open(invoice.bill_to_phone)}
        // WhatsApp's own green, as the storefront's chat button uses it.
        className={`${PILL_BASE} bg-[#25D366] text-slate-900 hover:bg-[#20BD5A]`}
      >
        <WhatsAppGlyph className="h-3.5 w-3.5" /> {t('whatsapp')}
      </button>
      {dialog}
    </>
  );
}

/**
 * A customer's number in a list. Tapping the number sends `api`'s invoice on
 * WhatsApp (the dialog above); with no invoice to send it opens a WhatsApp
 * chat. The phone icon calls. Clicks stay here: the row around it opens
 * something else.
 */
export function PhoneLinks({ phone, api = null, label = '', className = '' }) {
  const t = useInvoiceText();
  const { open, dialog } = useWhatsAppSend({ api, t, title: label });
  const wa = waPhone(phone);
  if (!phone) return null;
  const link = 'tabular-nums hover:underline underline-offset-2';
  return (
    <span
      className={`inline-flex items-center gap-1 ${className}`}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {api && wa ? (
        <button type="button" onClick={() => open(phone)} title={t('whatsappSendTitle')} className={`${link} inline-flex items-center gap-1`}>
          <WhatsAppGlyph className="h-3 w-3 text-[#25D366]" aria-hidden="true" />{phone}
        </button>
      ) : wa ? (
        <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" title={t('whatsapp')} className={link}>{phone}</a>
      ) : <span className="tabular-nums">{phone}</span>}
      {wa ? (
        <a href={`tel:+${wa}`} aria-label={t('call')} title={t('call')} className="relative rounded p-0.5 text-slate-500 after:absolute after:-inset-y-3.5 after:-left-1 after:-right-4 after:content-[''] hover:bg-muted hover:text-foreground">
          <Phone className="h-3 w-3" />
        </a>
      ) : null}
      {dialog}
    </span>
  );
}

/** The same two, WhatsApp and call, behind a swiped list row. Render it only for a number `waPhone` accepts. */
export function PhoneSwipeActions({ phone, api = null, label = '' }) {
  const t = useInvoiceText();
  const { open, dialog } = useWhatsAppSend({ api, t, title: label });
  const wa = waPhone(phone);
  return (
    <>
      {api
        ? <SwipeAction icon={WhatsAppGlyph} label={t('whatsapp')} name={label} tone="whatsapp" onClick={() => open(phone)} />
        : <SwipeAction icon={WhatsAppGlyph} label={t('whatsapp')} name={label} tone="whatsapp" href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" />}
      <SwipeAction icon={Phone} label={t('call')} name={label} tone="good" href={`tel:+${wa}`} />
      {dialog}
    </>
  );
}

/** Every send of this invoice: to whom and by whom. Sends from before PDFs show their link, which can be turned off while live. */
export function WhatsAppSends({ invoiceId, t, canShare, refreshKey, onChange, api = `/api/stock/sales-invoices/${invoiceId}/whatsapp` }) {
  const { language } = useLanguage();
  const [sends, setSends] = useState([]);
  const [request, setRequest] = useState(null);

  useEffect(() => {
    fetch(api, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { sends: [] }))
      .then((json) => setSends(json.sends || []))
      .catch(() => setSends([]));
  }, [api, refreshKey]);

  if (!sends.length) return null;

  const turnOff = async (linkId) => {
    const res = await fetch(`${api}?link=${linkId}`, { method: 'DELETE' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(json.error || t('whatsappFailed'));
    onChange();
  };

  return (
    <section className="glass-panel mx-auto w-full max-w-[210mm] space-y-3 rounded-lg p-4 print:hidden">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
        <WhatsAppGlyph className="h-4 w-4 text-[#25D366]" /> {t('whatsappSends')}
      </h2>
      <ul className="divide-y divide-border">
        {sends.map((send) => (
          <li key={send.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="text-sm font-medium tabular-nums text-slate-900 dark:text-slate-100">{showPhone(send.to_phone)}</p>
              <p className="text-xs text-slate-500">
                {send.sent_by || '—'} · {when(send.created_at, language)} ·{' '}
                {!send.link_id ? 'PDF' : send.link_live
                  ? t('whatsappLinkLive', { views: send.view_count, date: when(send.expires_at, language) })
                  : send.revoked_at ? t('whatsappLinkOff') : t('whatsappLinkExpired')}
              </p>
            </div>
            {canShare && send.link_live ? (
              <button
                type="button"
                onClick={() => setRequest({
                  title: t('whatsappTurnOffTitle'),
                  description: t('whatsappTurnOffHint'),
                  inputType: 'none',
                  tone: 'rose',
                  confirmText: t('whatsappTurnOff'),
                  dismissText: t('goBack'),
                  onSubmit: () => turnOff(send.link_id),
                })}
                className={PILL_BUTTON_CLASS}
              >
                <Link2Off className="h-3.5 w-3.5" /> {t('whatsappTurnOff')}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <ReasonDialog request={request} onClose={() => setRequest(null)} />
    </section>
  );
}
