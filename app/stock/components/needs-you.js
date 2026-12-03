import Link from 'next/link';

const CHIP = 'inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-sm transition-colors hover:bg-muted focus-ring';

/** Approvers only: what is waiting, each a press away. Nothing waiting, nothing shown. */
export function NeedsYou({ waiting, outOfStock, onOutOfStock, t }) {
  if (!waiting) return null;
  const links = [
    [waiting.invoices, t('toApproveEstimates'), '/stock/invoices'],
    [waiting.shipments, t('toApproveStock'), '/stock/admin'],
    [waiting.requests, t('toFix'), '/stock/admin?focus=change-requests'],
  ].filter(([count]) => count > 0);
  if (!links.length && !outOfStock) return null;
  return (
    <section aria-label={t('needsYou')} className="flex flex-wrap gap-2">
      {links.map(([count, label, href]) => (
        <Link key={href} href={href} className={CHIP}>{label} <b className="tabular-nums text-amber-700 dark:text-amber-400">{count}</b></Link>
      ))}
      {outOfStock ? (
        <button type="button" onClick={onOutOfStock} className={CHIP}>{t('outOfStock')} <b className="tabular-nums">{outOfStock}</b></button>
      ) : null}
    </section>
  );
}
