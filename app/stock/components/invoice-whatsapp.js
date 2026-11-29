'use client';

import { useEffect, useState } from 'react';
import { Link2Off } from 'lucide-react';
import { WhatsAppGlyph } from '@/components/ui/whatsapp-button';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import { useLanguage } from '@/contexts/LanguageContext';
import { invoiceTemplate, showPhone, waPhone } from '@/lib/whatsapp.mjs';
import { ERROR_BOX_CLASS, PILL_BASE, PILL_BUTTON_CLASS } from '../lib/stock-utils';

const when = (value, language) =>
  new Date(value).toLocaleString(language === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' });

/**
 * "WhatsApp": confirm or change the customer's number, then WhatsApp opens with
 * the message and a 30-day link filled in; the sender presses send. Only for
 * an issued tax invoice or a live proforma.
 */
export function WhatsAppSendButton({ invoice, t, onSent }) {
  const { language } = useLanguage();
  const [request, setRequest] = useState(null);
  const [error, setError] = useState('');
  if (!invoiceTemplate(invoice, '')) return null;

  const send = async (phone) => {
    setError('');
    // Opened now, inside the tap, or the browser blocks it as a popup; pointed at WhatsApp once the link exists.
    const win = window.open('', '_blank');
    try {
      const res = await fetch(`/api/stock/sales-invoices/${invoice.id}/whatsapp`, {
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
      onSent();
    } catch (err) {
      win?.close();
      setError(err.message);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setRequest({
          title: t('whatsappSendTitle'),
          description: t('whatsappSendHint'),
          inputType: 'tel',
          placeholder: t('whatsappNumber'),
          initialValue: waPhone(invoice.bill_to_phone) ? String(invoice.bill_to_phone) : '',
          isValid: (value) => Boolean(waPhone(value)),
          confirmText: t('whatsappOpen'),
          dismissText: t('goBack'),
          onSubmit: send,
        })}
        // WhatsApp's own green, as the storefront's chat button uses it.
        className={`${PILL_BASE} bg-[#25D366] text-white hover:bg-[#20BD5A]`}
      >
        <WhatsAppGlyph className="h-3.5 w-3.5" /> {t('whatsapp')}
      </button>
      {error ? <p role="alert" className="self-center text-xs text-rose-600">{error}</p> : null}
      <ReasonDialog request={request} onClose={() => setRequest(null)} />
    </>
  );
}

/** Every send of this invoice: to whom, by whom, how often opened; a live link can be turned off. */
export function WhatsAppSends({ invoiceId, t, canShare, refreshKey, onChange }) {
  const { language } = useLanguage();
  const [sends, setSends] = useState([]);
  const [error, setError] = useState('');
  const [request, setRequest] = useState(null);

  useEffect(() => {
    fetch(`/api/stock/sales-invoices/${invoiceId}/whatsapp`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { sends: [] }))
      .then((json) => setSends(json.sends || []))
      .catch(() => setSends([]));
  }, [invoiceId, refreshKey]);

  if (!sends.length) return null;

  const turnOff = async (linkId) => {
    setError('');
    const res = await fetch(`/api/stock/sales-invoices/${invoiceId}/whatsapp?link=${linkId}`, { method: 'DELETE' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) setError(json.error || t('whatsappFailed'));
    onChange();
  };

  return (
    <section className="glass-panel mx-auto w-full max-w-[210mm] space-y-3 rounded-lg p-4 print:hidden">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
        <WhatsAppGlyph className="h-4 w-4 text-[#25D366]" /> {t('whatsappSends')}
      </h2>
      {error ? <p role="alert" className={ERROR_BOX_CLASS}>{error}</p> : null}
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
