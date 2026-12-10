import { NextResponse } from 'next/server';
import { canSell, ensureDatabaseAvailable, getStockContext, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import {
  goalProgressSql,
  netRevenueExpr,
  ownershipFilter,
  rankAmong,
  salesLinesCte,
  sellFirstItem,
  sellFirstSql,
  shippedFilter,
} from '@/lib/stock-analytics-sql.mjs';
import { normalizeSettings } from '@/lib/attendance.mjs';
import { istToday, parseAnalyticsRange } from '@/lib/analytics-range.mjs';

export const GET = stockRoute(async function GET(request) {
  const { session, appUser } = await getStockContext(request);

  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Own numbers only — every query below is bound to appUser.id, there is no
  // ?userId= to widen it. Anyone a dispatch can be attributed to may read this,
  // which now includes an admin flagged to also sell.
  if (!appUser?.id || !canSell(appUser)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 503 });
  }

  try {
    const schemaCaps = await getStockSchemaCapabilities();
    // Shared with the admin dashboard so both pages report the same number for
    // the same person.
    const owned = ownershipFilter(schemaCaps, 's', '$1');
    const netRevenue = netRevenueExpr(schemaCaps, 'soi', 'i');
    const shipped = shippedFilter('s');
    // The trend follows the analytics page's window (six months when opened
    // without one). Always in months, whatever the window's length: each row
    // is held against a monthly goal, and a day held against one means nothing.
    const range = parseAnalyticsRange(new URL(request.url).searchParams);
    const currentMonthKey = istToday().slice(0, 7);
    // This seller's sales: Tally invoices whose salesman tag is linked to them
    // (or whose dispatch is theirs), and their app dispatches Tally does not hold yet.
    const istNow = `(NOW() AT TIME ZONE 'Asia/Kolkata')`;
    const mine = (from, to) => `${salesLinesCte(schemaCaps, { from, to })}, mine AS (SELECT * FROM sales_lines WHERE seller_user_id = $1)`;

    const [monthlyRows, currentMonthRows, recentRows, activeDayRows] = await Promise.all([
      // Every calendar month the window touches. generate_series keeps a month
      // with no dispatches as a zero bar instead of dropping it.
      sql(
        `WITH months AS (
           SELECT generate_series(
             DATE_TRUNC('month', $2::date),
             DATE_TRUNC('month', $3::date),
             INTERVAL '1 month'
           ) AS month_start
         ),
         ${mine('$2', '$3')},
         agg AS (
           SELECT
             DATE_TRUNC('month', m.day) AS month_start,
             COUNT(DISTINCT m.src || m.doc_id) FILTER (WHERE NOT m.is_return) AS dispatch_count,
             COALESCE(SUM(m.revenue), 0) AS total_value
           FROM mine m
           GROUP BY 1
         )
         SELECT
           TO_CHAR(m.month_start, 'YYYY-MM') AS month_key,
           COALESCE(a.dispatch_count, 0) AS dispatch_count,
           COALESCE(a.total_value, 0) AS total_value
         FROM months m
         LEFT JOIN agg a ON a.month_start = m.month_start
         ORDER BY m.month_start ASC`,
        [appUser.id, range.from, range.to]
      ),
      sql(
        `WITH ${mine(`DATE_TRUNC('month', ${istNow})`, istNow)}
         SELECT
           TO_CHAR(${istNow}::date, 'YYYY-MM-DD') AS today,
           COUNT(DISTINCT m.src || m.doc_id) FILTER (WHERE NOT m.is_return) AS this_month_count,
           COALESCE(SUM(m.revenue), 0) AS this_month_value
         FROM mine m`,
        [appUser.id]
      ),
      sql(
        `SELECT
           s.id,
           s.shipment_number,
           s.dispatch_date,
           c.name AS customer_name,
           s.status,
           s.approval_status,
           COALESCE(SUM(${netRevenue}), 0) AS total_value
         FROM stock_outbound_shipments s
         JOIN stock_outbound_shipment_items soi ON soi.outbound_shipment_id = s.id
       JOIN stock_items i ON i.id = soi.item_id
         LEFT JOIN stock_customers c ON c.id = s.customer_id
         WHERE ${owned}
           AND ${shipped}
           AND s.dispatch_date::date BETWEEN $2::date AND $3::date
         GROUP BY s.id, s.shipment_number, s.dispatch_date, c.name, s.status, s.approval_status
         ORDER BY s.dispatch_date DESC
         LIMIT 10`,
        [appUser.id, range.from, range.to]
      ),
      // Days with at least one sale, for the sales streak (IST days).
      sql(
        `WITH ${mine(`${istNow}::date - 120`, istNow)}
         SELECT DISTINCT TO_CHAR(m.day, 'YYYY-MM-DD') AS day
         FROM mine m
         WHERE NOT m.is_return
         ORDER BY day ASC`,
        [appUser.id]
      ),
    ]);

    // Days off for the streak: the same weekly off day and holidays attendance
    // uses, so a quiet Wednesday is not a broken streak.
    const [settingsRows, holidayRows] = await Promise.all([
      sql('SELECT weekly_off_dow FROM stock_attendance_settings ORDER BY id LIMIT 1', []),
      sql(
        `SELECT TO_CHAR(holiday_date, 'YYYY-MM-DD') AS day
           FROM stock_holidays
          WHERE holiday_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - INTERVAL '120 days'
            AND holiday_date <= (NOW() AT TIME ZONE 'Asia/Kolkata')::date`,
        []
      ),
    ]);

    // Full last month for reference, plus the same days of it (1st..today's
    // day-of-month): the month-so-far is only ever compared with the latter.
    const lastMtd = `EXTRACT(DAY FROM m.day) <= EXTRACT(DAY FROM ${istNow})`;
    const lastMonthRows = await sql(
      `WITH ${mine(`DATE_TRUNC('month', ${istNow} - INTERVAL '1 month')`, `(DATE_TRUNC('month', ${istNow})::date - 1)`)}
       SELECT COALESCE(SUM(m.revenue), 0) AS last_month_value,
              COUNT(DISTINCT m.src || m.doc_id) FILTER (WHERE NOT m.is_return) AS last_month_count,
              COALESCE(SUM(m.revenue) FILTER (WHERE ${lastMtd}), 0) AS last_mtd_value,
              COUNT(DISTINCT m.src || m.doc_id) FILTER (WHERE ${lastMtd} AND NOT m.is_return) AS last_mtd_count
       FROM mine m`,
      [appUser.id]
    );

    // The "close the gap" lists and the anonymous rank.
    const isSalesperson = appUser.role === 'salesperson';
    const [sellFirstRows, followUpRows, goalRows] = await Promise.all([
      // Same list the /stock home strip shows, from the same query. Only the
      // salesperson role has divisions to draw it from.
      isSalesperson
        ? sql(sellFirstSql(schemaCaps), [appUser.division_ids?.length ? appUser.division_ids : [-1]])
        : Promise.resolve([]),
      // Customers who bought from this person before but have gone quiet for
      // 45-180 days: the cheapest money to win back. Past 180 days they are
      // probably gone, and a list of those only discourages.
      // ponytail: "quiet" means quiet with this salesperson; a customer who
      // moved to a colleague still shows. Fine for a nudge list.
      // ponytail: "lifetime" is the last 400 days; the Tally year starts in April anyway.
      sql(
        `WITH ${mine(`${istNow}::date - 400`, istNow)}
         SELECT
           m.customer_key AS id,
           MAX(m.customer) AS name,
           TO_CHAR(MAX(m.day), 'YYYY-MM-DD') AS last_order_on,
           COALESCE(SUM(m.revenue), 0) AS lifetime_value
         FROM mine m
         WHERE m.customer <> '—'
         GROUP BY m.customer_key
         HAVING MAX(m.day) < ${istNow}::date - 45
            AND MAX(m.day) >= ${istNow}::date - 180
         ORDER BY lifetime_value DESC
         LIMIT 5`,
        [appUser.id]
      ),
      sql(goalProgressSql(schemaCaps), []),
    ]);

    return NextResponse.json({
      activeDays: activeDayRows.map((r) => r.day),
      daysOff: {
        weeklyOffDow: settingsRows[0] ? normalizeSettings(settingsRows[0]).weekly_off_dow : null,
        holidays: holidayRows.map((r) => r.day),
      },
      today: currentMonthRows[0]?.today ?? null,
      monthlyTrend: monthlyRows.map((r) => ({
        monthKey: r.month_key,
        dispatchCount: Number(r.dispatch_count),
        totalValue: Number(r.total_value),
        isCurrent: r.month_key === currentMonthKey,
      })),
      thisMonth: {
        count: Number(currentMonthRows[0]?.this_month_count ?? 0),
        value: Number(currentMonthRows[0]?.this_month_value ?? 0),
      },
      lastMonth: {
        count: Number(lastMonthRows[0]?.last_month_count ?? 0),
        value: Number(lastMonthRows[0]?.last_month_value ?? 0),
        mtdCount: Number(lastMonthRows[0]?.last_mtd_count ?? 0),
        mtdValue: Number(lastMonthRows[0]?.last_mtd_value ?? 0),
      },
      // Never anyone else's name, id or figure - see rankAmong().
      rank: rankAmong(goalRows, appUser.id),
      sellFirst: sellFirstRows.map(sellFirstItem),
      followUps: followUpRows.map((r) => ({
        id: r.id,
        name: r.name,
        lastOrderOn: r.last_order_on,
        lifetimeValue: Number(r.lifetime_value),
      })),
      recentDispatches: recentRows.map((r) => ({
        id: r.id,
        shipmentNumber: r.shipment_number,
        dispatchDate: r.dispatch_date,
        customerName: r.customer_name,
        status: r.status,
        approvalStatus: r.approval_status,
        totalValue: Number(r.total_value),
      })),
    });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to load analytics', detail: error.message }, { status: 500 });
  }
});
