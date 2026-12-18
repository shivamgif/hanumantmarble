import { addDays, istToday } from './analytics-range.mjs';
import { salesLinesCte, sellerFilter } from './stock-analytics-sql.mjs';

// Always the current business week, independent of a dashboard report filter.
export function competitionPeriod(today = istToday()) {
  const weekday = new Date(today).getUTCDay();
  const monday = addDays(today, -((weekday + 6) % 7));
  const monthStart = today.slice(0, 7) + '-01';
  const awardsStart = addDays(monthStart, -1).slice(0, 7) + '-01';
  const baselineStart = addDays(awardsStart, -1).slice(0, 7) + '-01';
  // A week crossing a month boundary uses the day rate for each month.
  let fraction = 0;
  for (let i = 0; i < 7; i++) {
    const [year, month] = addDays(monday, i).split('-').map(Number);
    fraction += 1 / new Date(Date.UTC(year, month, 0)).getUTCDate();
  }
  return { today, monday, sunday: addDays(monday, 6), monthStart, awardsStart, baselineStart, fraction };
}

// Collapse to the fields used here before doing any windowing. Look back far
// enough to distinguish a returning customer or revived item from a first sale.
// Only the seller's own best week is calculated. No customer key leaves SQL.
export function competitionQuery(caps, period, userId) {
  return {
    params: [period.today, period.monday, period.monthStart, period.awardsStart, period.baselineStart, userId],
    text: `WITH ${salesLinesCte(caps, { from: '$4::date - 180', to: '$1' })},
    lines AS MATERIALIZED (
      SELECT day::date AS day, seller_user_id AS uid, revenue, is_return,
             item_id, CASE WHEN customer <> '—' AND customer_key ~ '[|][6-9][0-9]{9}$' THEN customer_key END AS buyer
      FROM sales_lines
    ), periods AS (
      SELECT uid,
        COALESCE(SUM(revenue) FILTER (WHERE day >= $2::date), 0) AS week_sales,
        COALESCE(SUM(revenue) FILTER (WHERE day >= $4::date AND day < $3::date), 0) AS month_sales,
        COALESCE(SUM(revenue) FILTER (WHERE day >= $5::date AND day < $4::date), 0) AS baseline,
        COUNT(DISTINCT day) FILTER (WHERE day >= $4::date AND day < $3::date AND NOT is_return AND revenue > 0) AS selling_days
      FROM lines WHERE day >= LEAST($5::date, $2::date)
      GROUP BY uid
    ), prior AS (
      SELECT uid, day, item_id, buyer,
        MAX(day) OVER (PARTITION BY item_id ORDER BY day RANGE BETWEEN UNBOUNDED PRECEDING AND INTERVAL '1 day' PRECEDING) AS item_prev,
        MAX(day) OVER (PARTITION BY buyer ORDER BY day RANGE BETWEEN UNBOUNDED PRECEDING AND INTERVAL '1 day' PRECEDING) AS buyer_prev
      FROM lines WHERE day < $3::date AND NOT is_return AND revenue > 0
    ), recovered AS (
      SELECT uid,
        COUNT(DISTINCT item_id) FILTER (WHERE day - item_prev BETWEEN 90 AND 180) AS revived,
        COUNT(DISTINCT buyer) FILTER (WHERE day - buyer_prev BETWEEN 45 AND 180) AS returning_buyers
      FROM prior WHERE day >= $4::date GROUP BY uid
    ), history AS (
      SELECT DATE_TRUNC('week', day)::date AS start_day, SUM(revenue) AS sales
      FROM lines WHERE uid = $6 AND day >= $2::date - 56 AND day < $2::date
      GROUP BY 1 ORDER BY sales DESC, start_day DESC LIMIT 1
    )
    SELECT u.id, u.monthly_sales_goal AS goal,
           u.ui_prefs -> 'salesRecognition' = 'true'::jsonb AS shared,
           CASE WHEN u.ui_prefs -> 'salesRecognition' = 'true'::jsonb OR u.id = $6 THEN u.name END AS name,
           p.week_sales, p.month_sales, p.baseline, p.selling_days, r.revived, r.returning_buyers,
           h.sales AS best_sales, TO_CHAR(h.start_day, 'YYYY-MM-DD') AS best_week
    FROM stock_app_users u
    LEFT JOIN periods p ON p.uid = u.id
    LEFT JOIN recovered r ON r.uid = u.id
    LEFT JOIN history h ON u.id = $6
    WHERE ${sellerFilter(caps, 'u')} AND u.status = 'active' AND u.can_view_dashboard
    ORDER BY u.id`,
  };
}

const amount = (n) => Math.round(Number(n || 0) * 100) / 100;
const percent = (ratio) => Math.floor(ratio * 1000 + 1e-9) / 10;
const weeklyTarget = (goal, fraction) => Math.max(0.01, amount(goal * fraction));
const visible = (person) => person.self || person.shared;
const identity = (person) => ({ self: person.self, name: person.self ? null : person.name });

// Rank the full eligible group before applying visibility. An opted-out winner
// stays private. The runner-up never inherits a title by default.
export function competitionView(rows, viewerId, period) {
  const people = rows.map((row) => {
    const goal = amount(row.goal);
    const sales = amount(row.week_sales);
    const target = goal > 0 ? weeklyTarget(goal, period.fraction) : null;
    const monthly = amount(row.month_sales);
    const baseline = amount(row.baseline);
    return {
      self: String(row.id) === String(viewerId),
      shared: row.shared === true,
      name: row.name,
      sales,
      target,
      ratio: target ? sales / target : null,
      best: Number(row.best_sales) > 0 ? { sales: amount(row.best_sales), week: row.best_week } : null,
      scores: {
        target: goal > 0 ? monthly / goal : 0,
        growth: baseline > 0 ? (monthly - baseline) / baseline : 0,
        consistency: Number(row.selling_days || 0),
        stock: Number(row.revived || 0),
        customers: Number(row.returning_buyers || 0),
      },
    };
  });
  const me = people.find((person) => person.self);
  if (!me) return null;
  const ranked = people.filter((p) => p.target !== null).sort((a, b) => b.ratio - a.ratio);
  const hasRankings = ranked.length > 1 && ranked[0].sales > 0;
  const teamGoal = ranked.reduce((sum, p) => sum + p.target, 0);
  const teamSales = ranked.reduce((sum, p) => sum + p.sales, 0);
  let rank = 0;
  let gap = null;
  const board = [];
  if (hasRankings) ranked.forEach((person, i) => {
    if (!i || ranked[i - 1].ratio !== person.ratio) rank = i + 1;
    if (person.self && rank > 1) {
      const next = ranked[rank - 2];
      gap = Math.max(1, Math.ceil(next.ratio * me.target - me.sales - 1e-8));
    }
    if (visible(person)) board.push({ ...identity(person), rank, percent: percent(person.ratio) });
  });
  const awards = [];
  if (people.length > 1) {
    for (const category of Object.keys(me.scores)) {
      const score = Math.max(...people.map((p) => p.scores[category]));
      if (score <= 0) continue;
      const winners = people.filter((p) => p.scores[category] === score && visible(p)).map(identity);
      if (winners.length) awards.push({ category, winners });
    }
  }
  return {
    week: { from: period.monday, to: period.sunday },
    awardsMonth: period.awardsStart,
    shared: me.shared,
    profileName: me.name,
    personal: {
      sales: me.sales,
      target: me.target,
      percent: me.target ? percent(me.ratio) : null,
      rank: board.find((p) => p.self)?.rank ?? null,
      gap,
      best: me.best,
    },
    // Small groups could otherwise reveal a colleague's contribution by subtraction.
    team: ranked.length >= 3 ? {
      percent: percent(teamSales / teamGoal),
      reached: ranked.filter((p) => p.ratio >= 1).length,
    } : null,
    total: ranked.length,
    board,
    hasRankings,
    awards,
  };
}
