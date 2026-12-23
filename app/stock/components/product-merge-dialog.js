'use client';

import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { toast } from '@/app/stock/components/stock-toast';
import { tr } from '@/lib/translations';

const USES = [['dispatch_lines', 'dispatch lines'], ['purchase_lines', 'purchase lines'], ['movements', 'stock movements'], ['tally_links', 'Tally links']];

/** One product as the merge sees it: stock per godown and what it has been used for. */
export function MergeSide({ product, tone = null }) {
  return (
    <div className={`rounded-lg border p-3 text-xs ${tone === 'keep' ? 'border-emerald-500/60 bg-emerald-500/5' : tone === 'drop' ? 'border-rose-500/40 bg-rose-500/5' : 'border-border'}`}>
      <p className="font-semibold text-sm break-words">{product.name} <span className="font-normal text-muted-foreground">#{product.id}</span></p>
      <p className="text-muted-foreground break-all">{product.sku}{product.grade ? ` · ${product.grade}` : ''}{product.finish ? ` · ${product.finish}` : ''}</p>
      <p className="mt-2">
        {product.stock.length ? product.stock.map((row) => <span key={row.location} className="block">{row.location}: <b>{row.qty}</b></span>) : <span className="text-muted-foreground">{tr('No stock')}</span>}
      </p>
      <p className="mt-2 text-muted-foreground">{USES.map(([field, label]) => `${product[field] || 0} ${tr(label)}`).join(' · ')}</p>
    </div>
  );
}

/** Ask to merge one of two products into the other. pair: [{ id, name }, { id, name }] or null to close. */
export function ProductMergeDialog({ pair, onClose, onDone }) {
  const [data, setData] = useState(null);
  const [keepId, setKeepId] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pair) return;
    setData(null); setKeepId(null); setReason('');
    fetch(`/api/stock/product-merge?ids=${pair.map((p) => p.id).join(',')}`, { cache: 'no-store' })
      .then(async (res) => { const json = await res.json(); if (!res.ok) throw new Error(json.error || tr('Could not load the products.')); setData(json); })
      .catch((error) => { toast.error(error.message); onClose(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once per pair; onClose may be a new function each render
  }, [pair]);

  if (!pair) return null;
  const products = data?.products || [];
  const keep = products.find((p) => p.id === keepId);
  const drop = products.find((p) => p.id !== keepId);

  async function submit(event) {
    event.preventDefault();
    if (!keep || busy) return;
    setBusy(true);
    try {
      const res = await fetch('/api/stock/product-merge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keepId: keep.id, dropId: drop.id, reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Could not ask for the merge.'));
      toast({ type: 'success', message: tr`${json.request.request_number}: another admin or manager approves the merge, then the stock and history move.` });
      onClose();
      onDone?.();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[9998] bg-black/50 animate-fade-in" />
        <Dialog.Content className="fixed inset-x-0 top-[8vh] z-[9999] mx-auto max-h-[84vh] w-[min(40rem,calc(100vw-2rem))] overflow-y-auto rounded-3xl border border-border bg-card p-6 text-card-foreground shadow-float animate-scale-in">
          <Dialog.Title className="text-base font-bold tracking-tight">{tr('Merge duplicate products')}</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-muted-foreground">
            {tr("Pick the product to keep. The other one's stock at every godown, its dispatches, purchases, stock history and Tally links move to it, and it is made inactive. Another admin or manager approves before anything moves.")}
          </Dialog.Description>
          {!data ? <div className="skeleton mt-4 h-40 rounded-lg" /> : (
            <form onSubmit={submit}>
              <fieldset className="mt-4 grid gap-3 sm:grid-cols-2" disabled={Boolean(data.problem)}>
                <legend className="sr-only">{tr('Product to keep')}</legend>
                {products.map((product) => (
                  <label key={product.id} className="block cursor-pointer">
                    <span className="mb-1 flex items-center gap-2 text-xs font-semibold">
                      <input type="radio" name="keep" checked={keepId === product.id} onChange={() => setKeepId(product.id)} className="h-4 w-4" />
                      {keepId == null ? tr('Keep this one') : keepId === product.id ? tr('Keep') : tr('Merge into the other, then make inactive')}
                    </span>
                    <MergeSide product={product} tone={keepId == null ? null : keepId === product.id ? 'keep' : 'drop'} />
                  </label>
                ))}
              </fieldset>
              {data.problem ? <p className="mt-4 text-sm font-semibold text-rose-600">{data.problem}</p> : (
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder={tr('Why these are the same product (optional)')} aria-label={tr('Reason')}
                  className="mt-4 w-full resize-none rounded-lg border border-border/60 bg-background px-4 py-2 text-sm outline-none transition placeholder:text-muted-foreground focus:border-brand-primary/50 focus:ring-4 focus:ring-brand-primary/10" />
              )}
              <div className="mt-6 flex justify-end gap-2">
                <Dialog.Close asChild>
                  <button type="button" className="h-9 rounded-lg border border-border px-4 text-[13px] font-semibold transition-colors hover:bg-muted focus-ring">{tr('Go back')}</button>
                </Dialog.Close>
                <button type="submit" disabled={!keep || busy || Boolean(data.problem)}
                  className="h-9 rounded-lg bg-primary px-4 text-[13px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-ring disabled:cursor-not-allowed disabled:opacity-50">
                  {keep ? tr`Ask to merge into #${keep.id}` : tr('Pick the one to keep')}
                </button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
