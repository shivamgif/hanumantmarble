import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { PhoneNew } from '@/components/stock/layout/StockTopbar';

// Two rows from lg up; below it both rows dissolve into the header, which orders the pieces.
const ROW = 'flex w-full flex-wrap items-center gap-2 max-lg:contents';

/**
 * The one page header in the stock app: optional breadcrumb, title, subtitle and actions.
 * crumbs: [{ label, href? }] — the last one is the current page.
 * tabs: the page's <TabTrack>. On a wide screen it takes the right end of the
 * title's row, and the actions the right end of the subtitle's. Otherwise the
 * order is title, subtitle, actions, tabs.
 */
export function PageHeader({ crumbs, title, subtitle, actions, tabs }) {
  const buttons = actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-lg:order-1 lg:ml-auto">{actions}</div> : null;
  return (
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div className={ROW}>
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
        </div>
        {tabs ? <div className="min-w-0 max-w-full max-lg:order-2 max-lg:w-full lg:ml-auto">{tabs}</div> : buttons}
      </div>
      {subtitle || (tabs && buttons) ? (
        <div className={ROW}>
          {subtitle ? <p className={`max-w-3xl text-sm text-muted-foreground max-lg:-mt-1 max-lg:basis-full lg:min-w-64 lg:flex-1 ${tabs && buttons ? '' : 'lg:-mt-1'}`}>{subtitle}</p> : null}
          {tabs ? buttons : null}
        </div>
      ) : null}
    </header>
  );
}
