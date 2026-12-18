'use client';

import { useEffect, useState } from 'react';
import { Award, ChevronDown, LockKeyhole, RefreshCw, Users } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation } from '@/lib/translations';
import { Odometer } from '@/components/ui/motion';
import { ErrorBox } from '../../components/error-box';
import { toast } from '../../components/stock-toast';

const endpoint = '/api/stock/salesperson-analytics/competition';
const card = 'overflow-hidden rounded-lg border border-border bg-card';
const quiet = 'text-xs leading-relaxed text-muted-foreground';
const money = (n) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const percent = (n) => `${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;

function Meter({ value }) {
  return (
    <div aria-hidden="true" className="my-2 h-1.5 overflow-hidden rounded-full bg-muted">
      <div className={`h-full origin-left rounded-full transition-transform duration-200 ease-out motion-reduce:transition-none ${value >= 100 ? 'bg-emerald-600' : 'bg-primary'}`}
        style={{ transform: `scaleX(${Math.min(1, Math.max(0, value / 100))})` }} />
    </div>
  );
}

function WeeklyProgress({ data, t, date }) {
  const { personal: me, team, total } = data;
  const record = me.best && me.sales > me.best.sales;
  return (
    <div className="grid divide-y divide-border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
      <section className="min-w-0 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-1">
          <h3 className="text-sm font-medium">{t('personal')}</h3>
          {me.rank != null && <span className="text-xs font-semibold tabular-nums">{t('position', { rank: me.rank, total })}</span>}
        </div>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 tabular-nums">
          <span className="text-xl font-semibold tracking-tight"><Odometer value={money(me.sales)} /></span>
          {me.target != null && <span className="text-sm text-muted-foreground">/ {money(me.target)}</span>}
          {me.percent != null && <span className="ml-auto text-sm font-semibold">{percent(me.percent)}</span>}
        </div>
        {me.percent != null && <Meter value={me.percent} />}
        <p className="text-sm font-medium">
          {me.target == null ? t('noGoal')
            : me.gap != null ? t('moveUp', { amount: money(me.gap) })
              : me.sales >= me.target ? t('goalMet')
                : t('toGo', { amount: money(me.target - me.sales) })}
        </p>
        <p className={`mt-1 ${quiet}`}>
          {me.best ? t(record ? 'newBest' : 'best', { amount: money(me.best.sales), date: date(me.best.week) }) : t('noBest')}
        </p>
      </section>
      <section className="min-w-0 p-4">
        <h3 className="flex items-center gap-2 text-sm font-medium"><Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />{t('challenge')}</h3>
        {team ? (
          <>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="text-xl font-semibold tracking-tight"><Odometer value={percent(team.percent)} /></span>
              <span className={quiet}>{t('ofTarget')}</span>
            </div>
            <Meter value={team.percent} />
            <p className="text-sm font-medium">{team.percent >= 100 ? t('teamMet') : t('teamRemaining', { pct: percent(100 - team.percent) })}</p>
            <p className={`mt-1 ${quiet}`}>{t('participation', { n: team.reached, total })}</p>
          </>
        ) : <p className={`mt-2 ${quiet}`}>{t('smallTeam')}</p>}
      </section>
    </div>
  );
}

function Standings({ data, t, saving, disabled, onShare }) {
  const [expanded, setExpanded] = useState(false);
  const { board, shared } = data;
  const rows = expanded ? board : board.filter((row, i) => i < 5 || row.self);
  return (
    <section className={card}>
      <div className="px-4 py-3">
        <h3 className="text-base font-semibold tracking-tight">{t('standings')}</h3>
        <p className={quiet}>{t('rankingHint')}</p>
      </div>
      {board.length ? (
        <table className="w-full table-fixed text-left text-sm tabular-nums">
          <thead className="border-y border-border bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="w-16 py-2 pl-4 font-medium">{t('rank')}</th>
              <th scope="col" className="py-2 font-medium">{t('seller')}</th>
              <th scope="col" className="w-24 py-2 pr-4 text-right font-medium">{t('targetPct')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row, i) => (
              <tr key={i} className={row.self ? 'bg-primary/10 font-semibold' : undefined}>
                <td className="py-3 pl-4">#{row.rank}</td>
                <th scope="row" className="break-words py-3 pr-1 font-medium">
                  {row.self ? <span className="font-semibold">{t('you')}</span> : row.name}
                  {row.self && !shared && <LockKeyhole className="ml-2 inline h-3.5 w-3.5 text-muted-foreground" aria-label={t('private')} />}
                </th>
                <td className="py-3 pr-4 text-right">{percent(row.percent)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">{t(data.total < 2 ? 'noContest' : data.hasRankings ? 'noNames' : 'noSales')}</p>}
      {board.length > 5 && (expanded || rows.length < board.length) && (
        <button type="button" className="min-h-11 w-full text-sm font-medium text-brand-primary hover:bg-muted focus-ring" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {t(expanded ? 'fewer' : 'all', { n: board.length })}
        </button>
      )}
      <div className="flex items-start gap-3 border-t border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <p id="recognition-label" className="text-sm font-medium">{t('shareName')}</p>
          <p id="recognition-hint" className={`mt-1 break-words ${quiet}`}>{t('shareHint', { name: data.profileName })}</p>
        </div>
        <button type="button" role="switch" aria-checked={shared} aria-labelledby="recognition-label" aria-describedby="recognition-hint"
          disabled={disabled} aria-busy={saving} onClick={() => onShare(!shared)}
          className="flex h-11 w-11 shrink-0 items-center rounded-full disabled:opacity-60 focus-ring">
          <span className={`flex h-6 w-11 items-center rounded-full p-0.5 transition-colors ${shared ? 'bg-emerald-600' : 'bg-muted-foreground/60'}`}>
            <span className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-out motion-reduce:transition-none ${shared ? 'translate-x-5' : ''}`} />
          </span>
        </button>
      </div>
    </section>
  );
}

function Recognition({ data, t, month }) {
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <h3 className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <Award className="h-4 w-4 text-muted-foreground" aria-hidden="true" />{t('awards')}
        </h3>
        <span className={quiet}>{month}</span>
      </div>
      {data.awards.length ? (
        <dl className="divide-y divide-border border-t border-border">
          {data.awards.map(({ category, winners }) => (
            <div key={category} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
              <dt>{t(category)}</dt>
              <dd className="min-w-0 break-words font-semibold">{winners.map((w) => w.self ? t('you') : w.name).join(', ')}</dd>
            </div>
          ))}
        </dl>
      ) : <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">{t('noAwards')}</p>}
      <details className="group border-t border-border px-4">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium focus-ring [&::-webkit-details-marker]:hidden">
          {t('rules')}<ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
        </summary>
        <div className={`space-y-2 pb-4 ${quiet}`}>
          {['weekRules', 'rankRules', 'bestRules', 'awardRules', 'returnRules'].map((key) => <p key={key}>{t(key)}</p>)}
        </div>
      </details>
    </section>
  );
}

export default function Competition() {
  const { language } = useLanguage();
  const labels = getTranslation('stock.analytics.competition', language);
  const t = (key, vars) => labels[key].replace(/\{(\w+)\}/g, (_, slot) => vars?.[slot] ?? '');
  const date = (iso, month = false) => new Date(iso).toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN',
    { timeZone: 'UTC', ...(month ? { month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short' }) });
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const reload = () => setRefresh((n) => n + 1);

  // Team visibility can change while the app is in the background. Keep this
  // response out of the shared analytics cache and recheck when returning.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const result = await res.json();
        if (!controller.signal.aborted) { setData(result); setError(false); }
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    const onReturn = () => {
      if (!saving && document.visibilityState === 'visible') reload();
    };
    document.addEventListener('visibilitychange', onReturn);
    return () => document.removeEventListener('visibilitychange', onReturn);
  }, [saving]);

  const share = async (shared) => {
    setSaving(true);
    try {
      const res = await fetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shared }) });
      if (!res.ok) throw new Error();
      const result = await res.json();
      setData((previous) => ({ ...previous, shared: result.shared }));
      toast.success(t(result.shared ? 'visibleSaved' : 'privateSaved'));
    } catch {
      toast.error(t('saveFailed'));
      reload();
    } finally {
      setSaving(false);
    }
  };

  if (error && !loading) return <ErrorBox error={t('loadFailed')} onRetry={reload} />;
  if (error || !data) return <p role="status" className="py-6 text-center text-sm text-muted-foreground">{t('loading')}</p>;
  return (
    <div className="space-y-4" aria-busy={loading}>
      <section className={card}>
        <div className="flex items-center justify-between gap-2 border-b border-border pl-4 pr-1">
          <h2 className="flex flex-wrap items-baseline gap-x-2 py-2 font-semibold">
            {t('week')}<span className="text-xs font-normal text-muted-foreground">{date(data.week.from)} – {date(data.week.to)} · IST</span>
          </h2>
          <button type="button" aria-label={t('refresh')} title={t('refresh')} onClick={reload} disabled={loading || saving}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-ring">
            <RefreshCw aria-hidden="true" className={`h-4 w-4 ${loading ? 'motion-safe:animate-spin' : ''}`} />
          </button>
        </div>
        <WeeklyProgress data={data} t={t} date={date} />
      </section>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Standings data={data} t={t} saving={saving} disabled={loading || saving} onShare={share} />
        <Recognition data={data} t={t} month={date(data.awardsMonth, true)} />
      </div>
    </div>
  );
}
