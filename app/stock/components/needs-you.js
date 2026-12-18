import Link from 'next/link';

const CHIP = 'inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-sm transition-colors hover:bg-muted focus-ring';

/** Approvers only: what is waiting, each a press away. Nothing waiting, nothing shown. */
export function NeedsYou({ waiting, outOfStock, onOutOfStock, toLoad, onToLoad, t }) {
  if (!waiting) return null;
  const links = [
    [waiting.invoices, t('toApproveEstimates'), '/stock/invoices?tab=pending'],
    [waiting.shipments, t('toApproveStock'), '/stock/admin'],
    [waiting.requests, t('toFix'), '/stock/admin?focus=change-requests'],
    [toLoad?.changed, t('toLoadChangedChip'), '/stock/settings?tab=tally&tally=review'],
  ].filter(([count]) => count > 0);
  const toLoadCount = onToLoad ? (toLoad?.items?.length || 0) : 0; // no onToLoad: this role cannot dispatch
  if (!links.length && !outOfStock && !toLoadCount) return null;
  return (
    <section aria-label={t('needsYou')} className="flex flex-wrap gap-2">
      {links.map(([count, label, href]) => (
        <Link key={href} href={href} className={CHIP}>{label} <b className="tabular-nums text-amber-700 dark:text-amber-400">{count}</b></Link>
      ))}
      {toLoadCount ? (
        <button type="button" onClick={onToLoad} className={CHIP}>{t('toLoadTitle')} <b className="tabular-nums text-amber-700 dark:text-amber-400">{toLoadCount}</b></button>
      ) : null}
      {outOfStock ? (
        <button type="button" onClick={onOutOfStock} className={CHIP}>{t('outOfStock')} <b className="tabular-nums">{outOfStock}</b></button>
      ) : null}
    </section>
  );
}
