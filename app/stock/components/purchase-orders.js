'use client';

import { toast } from '@/app/stock/components/stock-toast';
import { useCallback, useEffect, useState } from 'react';
import { MessageCircle, PackageCheck, Plus, X } from 'lucide-react';
import { ListSkeleton } from '@/components/ui/skeleton';
import { ReasonDialog } from '@/components/ui/reason-dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { addMissing, itemKind, KIND_UNIT, lineUnit, leftToReceive, orderMessage } from '@/lib/purchase-orders.mjs';
import { phoneKey } from '@/lib/stock-customer-match.mjs';
import { waMeUrl } from '@/lib/whatsapp.mjs';
import { ItemSuggestCombobox } from './stock-form-fields';
import { ERROR_BOX_CLASS, fillText, FORM_INPUT_CLASS, FORM_LABEL_CLASS, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../lib/stock-utils';

const onHand = (item) => Number(item.unit_of_measure === 'sqft' ? item.current_sqft : item.current_whole_qty) || 0;
const STATE_TONE = { ordered: 'text-amber-700 dark:text-amber-400', part: 'text-sky-700 dark:text-sky-400', received: 'text-emerald-700 dark:text-emerald-400', cancelled: 'text-slate-500' };

async function request(method, body) {
  const res = await fetch('/api/stock/purchase-orders', {
    method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Request failed');
  return json;
}

function NewOrder({ activeItems, suppliers, onSaved, onCancel, t }) {
  const [kind, setKind] = useState('tile');
  const [supplierName, setSupplierName] = useState('');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState([{ itemId: '', qty: '' }]);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const items = (activeItems || []).filter((item) => itemKind(item) === kind);
  const low = items.filter((item) => Number(item.reorder_level) > 0 && onHand(item) <= Number(item.reorder_level));
  const setRow = (index, change) => setRows((all) => all.map((row, i) => (i === index ? { ...row, ...change } : row)));

  const pickKind = (next) => {
    if (next === kind) return;
    const change = () => { setKind(next); setRows([{ itemId: '', qty: '' }]); };
    if (!rows.some((row) => row.itemId || row.qty)) { change(); return; }
    setConfirm({ title: fillText(t('changeKindTitle'), { kind: t(`kind_${next}`) }), description: t('changeKindDesc'), inputType: 'none', confirmText: t(`kind_${next}`), tone: 'rose', onSubmit: change });
  };
  const unitOfRow = (row) => lineUnit({ kind, unit: items.find((item) => String(item.id) === String(row.itemId))?.unit_label });

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await request('POST', { supplierName, notes, items: rows.filter((row) => row.itemId) });
      onSaved();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-lg border border-border p-4">
      <div role="tablist" className="flex gap-1 rounded-lg bg-muted p-1">
        {Object.keys(KIND_UNIT).map((key) => (
          <button key={key} type="button" role="tab" aria-selected={kind === key} onClick={() => pickKind(key)}
            className={`h-8 flex-1 rounded-md px-2 text-sm ${kind === key ? 'glass-chip font-semibold text-foreground' : 'text-muted-foreground'}`}>
            {t(`kind_${key}`)}
          </button>
        ))}
      </div>
      <label className="block">
        <span className={FORM_LABEL_CLASS}>{t('supplier')}</span>
        <input list="po-suppliers" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} required className={FORM_INPUT_CLASS} />
        <datalist id="po-suppliers">{(suppliers || []).map((name) => <option key={name} value={name} />)}</datalist>
      </label>
      {low.length ? (
        // A purchase sets the reorder level to half its order, so twice that is "the same again".
        <button type="button" className={PILL_BUTTON_CLASS}
          onClick={() => setRows((all) => addMissing(all, low.map((item) => ({ itemId: String(item.id), qty: String(Number(item.reorder_level) * 2) }))))}>
          <Plus className="h-3.5 w-3.5" /> {t('addLowStock')} ({low.length})
        </button>
      ) : null}
      <ul className="space-y-2">
        {rows.map((row, index) => (
          <li key={index} className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <ItemSuggestCombobox value={row.itemId} onChange={(itemId) => setRow(index, { itemId })} items={items} placeholder={t('selectItem')} />
            </div>
            <div className="w-24 shrink-0"><input type="number" min="0" step={kind === 'stone' ? '0.01' : '1'} inputMode="decimal" value={row.qty} onChange={(e) => setRow(index, { qty: e.target.value })}
              placeholder={unitOfRow(row)} aria-label={unitOfRow(row)} className={FORM_INPUT_CLASS} /></div>
            <button type="button" aria-label={t('removeRow')} onClick={() => setRows((all) => (all.length > 1 ? all.filter((_, i) => i !== index) : all))}
              className="rounded-lg p-2 text-muted-foreground hover:text-rose-600"><X className="h-4 w-4" /></button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => setRows((all) => [...all, { itemId: '', qty: '' }])} className={PILL_BUTTON_CLASS}><Plus className="h-3.5 w-3.5" /> {t('addItem')}</button>
      <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('notes')} aria-label={t('notes')} className={FORM_INPUT_CLASS} />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={PILL_BUTTON_CLASS}>{t('cancel')}</button>
        <button type="submit" disabled={saving} className={PILL_PRIMARY_BUTTON_CLASS}>{t('saveOrder')}</button>
      </div>
      <ReasonDialog request={confirm} onClose={() => setConfirm(null)} />
    </form>
  );
}

/** Orders to suppliers: write one, send it on WhatsApp, and receive it into the purchase form. */
export function PurchaseOrdersSheet({ open, onOpenChange, startNew, canOrder, canReceive, activeItems, suppliers, companyName, onReceive, t }) {
  const [orders, setOrders] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(null);

  const load = useCallback(() => {
    setError('');
    request('GET').then((json) => setOrders(json.orders)).catch((err) => setError(err.message));
  }, []);
  useEffect(() => {
    if (!open) return;
    load();
    setAdding(Boolean(startNew && canOrder));
  }, [open, startNew, canOrder, load]);

  // Orders store the kind, not the unit: counted goods take theirs from the product.
  const units = new Map((activeItems || []).map((item) => [Number(item.id), item.unit_label]));
  const withUnits = (items) => items.map((item) => ({ ...item, unit: units.get(Number(item.itemId)) }));
  const finish = (order, action, title) => setConfirm({
    title: `${title} · ${order.po_number}`, description: order.supplier_name, inputType: 'none', confirmText: title, tone: 'rose',
    onSubmit: () => request('PATCH', { id: order.id, action }).then(load).catch((err) => toast.error(err.message)),
  });
  const send = (order) => {
    const key = phoneKey(order.supplier_phone);
    window.open(waMeUrl(key.length === 10 ? `91${key}` : '', orderMessage({ ...order, items: withUnits(order.items) }, companyName || '')), '_blank', 'noreferrer');
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto bg-white dark:bg-slate-950 sm:max-w-xl">
        <SheetHeader className="border-b border-border pb-4">
          <SheetTitle className="text-base">{t('orders')}</SheetTitle>
          <SheetDescription className="text-xs">{t('ordersDesc')}</SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-4">
          {error ? <p role="alert" className={ERROR_BOX_CLASS}>{error}</p> : null}
          {adding ? (
            <NewOrder activeItems={activeItems} suppliers={suppliers} onSaved={() => { setAdding(false); load(); }} onCancel={() => setAdding(false)} t={t} />
          ) : canOrder ? (
            <button type="button" onClick={() => setAdding(true)} className={PILL_PRIMARY_BUTTON_CLASS}><Plus className="h-3.5 w-3.5" /> {t('newOrder')}</button>
          ) : null}
          {!orders ? (error ? null : <ListSkeleton rows={3} />) : !orders.length && !adding ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('noOrders')}</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border empty:hidden">
              {orders.map((order) => {
                const open = ['ordered', 'part'].includes(order.state);
                const left = leftToReceive(order.items, order.received);
                return (
                  <li key={order.id} className="space-y-2 p-4">
                    <p className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span className="font-semibold text-foreground">{order.supplier_name}</span>
                      <span className={`text-xs font-medium ${STATE_TONE[order.state]}`}>{t(`order_${order.state}`)}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">{order.po_number} · {order.order_date?.split('-').reverse().join('-')}</p>
                    <ul className="text-xs text-muted-foreground">
                      {withUnits((open ? left : order.items).slice(0, 6)).map((item) => (
                        <li key={item.itemId} className="flex justify-between gap-2"><span className="truncate">{item.name}</span><span className="shrink-0 tabular-nums">{item.qty} {lineUnit(item)}</span></li>
                      ))}
                      {(open ? left : order.items).length > 6 ? <li>+{(open ? left : order.items).length - 6}</li> : null}
                    </ul>
                    {open ? (
                      <div className="flex flex-wrap gap-2">
                        {canReceive ? (
                          <button type="button" onClick={() => onReceive({ ...order, items: left })} className={PILL_PRIMARY_BUTTON_CLASS}><PackageCheck className="h-3.5 w-3.5" /> {t('receiveOrder')}</button>
                        ) : null}
                        {canOrder ? (
                          <>
                            <button type="button" onClick={() => send(order)} className={PILL_BUTTON_CLASS}><MessageCircle className="h-3.5 w-3.5" /> WhatsApp</button>
                            {order.state === 'part'
                              ? <button type="button" onClick={() => finish(order, 'close', t('closeOrder'))} className={PILL_BUTTON_CLASS}>{t('closeOrder')}</button>
                              : <button type="button" onClick={() => finish(order, 'cancel', t('cancelOrder'))} className={PILL_BUTTON_CLASS}>{t('cancelOrder')}</button>}
                          </>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <ReasonDialog request={confirm} onClose={() => setConfirm(null)} />
      </SheetContent>
    </Sheet>
  );
}
