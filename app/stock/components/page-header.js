import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { PhoneNew } from '@/components/stock/layout/StockTopbar';

/**
 * The one page header in the stock app: optional breadcrumb, title, subtitle and actions.
 * crumbs: [{ label, href? }] — the last one is the current page.
 */
export function PageHeader({ crumbs, title, subtitle, actions }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 flex-auto space-y-1 max-lg:basis-full">
        {crumbs?.length ? (
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
            {crumbs.map(({ label, href }, index) => (
              <span key={label} className="flex items-center gap-2">
                {index ? <ChevronRight className="h-3 w-3 text-slate-300 dark:text-slate-600" aria-hidden="true" /> : null}
                {href ? (
                  <Link href={href} className="transition-colors hover:text-foreground">{label}</Link>
                ) : (
                  <span className={index === crumbs.length - 1 ? 'text-foreground' : ''}>{label}</span>
                )}
              </span>
            ))}
          </nav>
        ) : null}
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight [overflow-wrap:anywhere]">{title}</h1>
          <PhoneNew />
        </div>
        {subtitle ? <p className="max-w-3xl text-sm text-muted-foreground">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
