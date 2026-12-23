'use client';

import Link from 'next/link';
import { BellRing, CheckCheck, ChevronRight } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { formatDay, formatDayTime } from '@/lib/dates.mjs';
import { groupNotices } from '@/lib/notice-groups.mjs';

const KIND_BY_SOURCE = {
  stock_outbound_shipments: 'kindDispatch',
  stock_sales_invoices: 'kindEstimate',
  stock_inbound_shipments: 'kindPurchase',
  stock_leave_requests: 'kindLeave',
  stock_change_requests: 'kindChange',
};

function relativeTime(value, language) {
  const seconds = (new Date(value).getTime() - Date.now()) / 1000;
  const format = new Intl.RelativeTimeFormat(language === 'hi' ? 'hi' : 'en', { numeric: 'auto' });
  for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return format.format(0, 'minute');
}

const Dot = () => <span aria-hidden="true" className="absolute left-3 top-[1.15rem] h-2 w-2 rounded-full bg-primary" />;

function When({ value, language }) {
  return (
    <time dateTime={value} title={formatDayTime(value)} className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
      {relativeTime(value, language)}
    </time>
  );
}

export default function StockNotificationsSheet({
  t,
  language,
  notificationOpen,
  setNotificationOpen,
  unreadCount,
  notifications,
  notificationLoading,
  notificationError,
  notificationUpdating,
  markAllNotificationsRead,
  handleNotificationNavigate,
  pushPermission,
  enablePush,
}) {
  const today = formatDay(new Date());
  const days = groupNotices(notifications);

  return (
    <Sheet open={notificationOpen} onOpenChange={setNotificationOpen}>
      <SheetContent side="right" className="w-full max-w-none overflow-y-auto md:w-[460px] p-0 border-l">
        <div className="p-6 space-y-6">
          <SheetHeader className="text-left space-y-1">
            <SheetTitle className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">{t('notifications')}</SheetTitle>
            <SheetDescription className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              {t('notificationsSubtitle')}
            </SheetDescription>
          </SheetHeader>

          {pushPermission === 'default' ? (
            <button
              type="button"
              onClick={enablePush}
              className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-card text-sm font-medium text-slate-700 dark:text-slate-200 transition-colors hover:bg-muted"
            >
              <BellRing className="h-4 w-4" />
              {t('phoneAlertsOn')}
            </button>
          ) : pushPermission === 'denied' ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">{t('phoneAlertsBlocked')}</p>
          ) : null}

          <div className="flex items-center justify-between gap-4 border-y border-border py-4">
            <div className="text-sm text-slate-600 dark:text-slate-300">
              <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{unreadCount}</span> {t('unread')}
            </div>
            <button
              type="button"
              onClick={markAllNotificationsRead}
              disabled={notificationUpdating || unreadCount === 0}
              className="h-8 px-4 inline-flex items-center gap-2 rounded-lg border border-border bg-card text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors hover:bg-muted disabled:opacity-50"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {t('markAllRead')}
            </button>
          </div>

          {notificationError ? (
            <div className="rounded-lg border border-border bg-muted px-4 py-4 text-sm text-rose-700 dark:text-rose-300">
              {notificationError}
            </div>
          ) : null}

          {notificationLoading ? (
            <div className="space-y-2" role="status" aria-label={t('loadingNotifications')}>
              {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-14 rounded-lg" />)}
            </div>
          ) : notifications.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('noNotifications')}</p>
          ) : (
            days.map(({ day, rows }) => (
              <section key={day} className="space-y-2">
                <h3 className="text-xs font-medium text-muted-foreground">{day === today ? t('today') : day}</h3>
                <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                  {rows.map(({ task, notices }) => {
                    const [first] = notices;
                    const link = (notice, className, children) => (
                      <Link key={notice.id} href={notice.actionHref || '/stock'} onClick={() => handleNotificationNavigate(notice)}
                        className={`relative flex items-baseline justify-between gap-3 pl-7 pr-4 transition-colors hover:bg-muted/60 focus-ring ${className}`}>
                        {notice.is_read ? null : <Dot />}
                        {children}
                        <When value={notice.created_at} language={language} />
                      </Link>
                    );
                    if (notices.length === 1) {
                      return link(first, 'py-3', (
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-foreground">{t(task || KIND_BY_SOURCE[first.source_table] || 'kindUpdate')}</span>
                          <span className="block text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{first.ref || first.message_text}</span>
                        </span>
                      ));
                    }
                    return (
                      <details key={task} className="group">
                        <summary className="relative flex min-h-11 cursor-pointer list-none items-center gap-2 py-3 pl-7 pr-4 text-sm font-medium text-foreground transition-colors hover:bg-muted/60 focus-ring [&::-webkit-details-marker]:hidden">
                          {notices.some((n) => !n.is_read) ? <Dot /> : null}
                          <span className="min-w-0 flex-1">{t(task)}</span>
                          <span className="rounded-full bg-muted px-2 text-xs font-semibold leading-5 tabular-nums">{notices.length}</span>
                          <When value={first.created_at} language={language} />
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
                        </summary>
                        <div className="divide-y divide-border border-t border-border bg-muted/40">
                          {notices.map((notice) => link(notice, 'min-h-11 items-center py-2 text-[13px]', <span className="min-w-0 [overflow-wrap:anywhere]">{notice.ref}</span>))}
                        </div>
                      </details>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
