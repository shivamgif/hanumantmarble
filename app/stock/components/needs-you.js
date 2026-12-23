import Link from 'next/link';

const CHIP = 'flex shrink-0 items-center gap-1.5 rounded-xl px-2 py-1 text-left text-[13px] text-muted-foreground transition-colors hover:bg-muted focus-ring aria-pressed:bg-muted aria-pressed:text-foreground';

/** Approvers only: what is waiting, each a press away. Nothing waiting, nothing shown. */
export function NeedsYou({ expected, hi, filtered, waiting, outOfStock, onOutOfStock, toLoad, onToLoad, t }) {
  // Holds the row's place while the counts load, so the buttons under it don't move.
  if (!waiting) return expected ? <div aria-hidden="true" className="h-[52px] rounded-2xl bg-card/80 sm:h-10" /> : null;
  const links = [
    [waiting.invoices, (hi ? 'एस्टिमेट' : 'Estimates'), '/stock/invoices?tab=review'],
    [waiting.shipments, (hi ? 'स्टॉक मंज़ूरी' : 'Stock approvals'), '/stock/admin'],
    [waiting.requests, (hi ? 'बदलाव' : 'Changes'), '/stock/admin?focus=change-requests'],
    [waiting.tally, (hi ? 'टैली निर्णय' : 'Tally decisions'), '/stock/tally?tally=review'],
  ].filter(([count]) => count > 0);
  const toLoadCount = onToLoad ? (toLoad?.items?.length || 0) : 0; // no onToLoad: this role cannot dispatch
  if (!links.length && !outOfStock && !toLoadCount) return null;
  return (
    <section aria-label={t('needsYou')} className="work-queues flex gap-x-1 overflow-x-auto scrollbar-none rounded-2xl bg-card/80 p-1 sm:flex-wrap">
      {links.map(([count, label, href]) => (
        <Link key={href} href={href} className={CHIP}>{label} <b className="tabular-nums text-amber-700 dark:text-amber-400">{count}</b></Link>
      ))}
      {toLoadCount ? (
        <button type="button" onClick={onToLoad} className={CHIP}>{t('toLoadTitle')} <b className="tabular-nums text-amber-700 dark:text-amber-400">{toLoadCount}</b></button>
      ) : null}
      {outOfStock || filtered ? (
        <button type="button" aria-pressed={Boolean(filtered)} disabled={!onOutOfStock} onClick={onOutOfStock} className={CHIP}>{(hi ? 'स्टॉक ख़त्म' : 'Out of stock')} <b className="tabular-nums">{outOfStock}</b></button>
      ) : null}
    </section>
  );
}
