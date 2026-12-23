'use client';

import { toast } from '@/app/stock/components/stock-toast';
import { useEffect, useState } from 'react';
import { Link2Off, Phone } from 'lucide-react';
import { WhatsAppGlyph } from '@/components/ui/whatsapp-button';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import { SwipeAction } from '@/components/ui/swipe-row';
import { useLanguage } from '@/contexts/LanguageContext';
import { invoiceTemplate, showPhone, waPhone } from '@/lib/whatsapp.mjs';
import { PILL_BASE, PILL_BUTTON_CLASS } from '../lib/stock-utils';
import { useInvoiceText } from './invoice-document';
import { formatDayTime } from '@/lib/dates.mjs';

const when = (value, language) => formatDayTime(value, { locale: language === 'hi' ? 'hi-IN' : 'en-IN' });

/**
 * The send dialog: confirm or change the customer's number, then WhatsApp opens
 * with the message and a 30-day link filled in; the sender presses send.
 * `api`: the invoice's …/whatsapp route (app or Tally invoice).
 */
function useWhatsAppSend({ api, t, title, onSent }) {
  const { language } = useLanguage();
  const [request, setRequest] = useState(null);

  const send = async (phone) => {
    // Opened now, inside the tap, or the browser blocks it as a popup; pointed at WhatsApp once the link exists.
    const win = window.open('', '_blank');
    try {
      const res = await fetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, language }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || t('whatsappFailed'));
      if (win) {
        win.opener = null;
        win.location.href = json.waUrl;
      } else {
        window.location.href = json.waUrl;
      }
      onSent?.();
    } catch (err) {
      win?.close();
      toast.error(err.message);
    }
  };

  const open = (phone) => setRequest({
    title: title ? `${t('whatsappSendTitle')} · ${title}` : t('whatsappSendTitle'),
    description: t('whatsappSendHint'),
    inputType: 'tel',
    placeholder: t('whatsappNumber'),
    initialValue: waPhone(phone) ? String(phone) : '',
    isValid: (value) => Boolean(waPhone(value)),
    confirmText: t('whatsappOpen'),
    dismissText: t('goBack'),
    onSubmit: send,
  });

  return { open, dialog: <ReasonDialog request={request} onClose={() => setRequest(null)} /> };
}

/** "WhatsApp" on an invoice page. Only for an issued tax invoice or a live proforma. */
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

/** Every send of this invoice: to whom, by whom, how often opened; a live link can be turned off. */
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
                {send.link_live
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
