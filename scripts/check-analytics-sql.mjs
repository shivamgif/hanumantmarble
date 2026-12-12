// Asserts the shared analytics SQL fragments. Run: node scripts/check-analytics-sql.mjs
//
// These fragments decide every revenue number on the analytics pages, and the
// bugs they fix were all invisible in the rendered output: stone sales silently
// summing to zero, drafts booking revenue, broken pieces billed at the box
// rate. Each one gets an assertion so it cannot come back quietly.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  availableQtyExpr,
  freightRepeatFlagExpr,
  freightRepeatedAmountExpr,
  dispatchDayExpr,
  goalProgressSql,
  monthProgress,
  rankAmong,
  sellFirstSql,
  netRevenueExpr,
  netUnitsExpr,
  ownershipFilter,
  sellerFilter,
  shippedFilter,
  unitCostCte,
  idleSinceExpr,
  idleStockWhere,
  IDLE_STOCK_DAYS,
  QUIET_DAYS,
  quietCustomersSql,
  salesDocsCte,
  salesFilterFromParams,
  salesFilterWhere,
  sqlText,
  salesLinesCte,
  salesMarginAggregates,
  salesStillLoadingSql,
} from '../lib/stock-analytics-sql.mjs';

const modern = { hasStoneSqft: true, hasOutboundSalespersonUserId: true };
const legacy = { hasStoneSqft: false, hasOutboundSalespersonUserId: false };

// --- billable quantity -------------------------------------------------------
const units = netUnitsExpr(modern);
// Stone keeps its quantity in qty_sqft and leaves loaded_whole_qty at 0, so a
// formula that never reads the sqft columns reports every stone sale as zero.
assert.match(units, /qty_sqft/, 'stone quantity must come from qty_sqft');
assert.match(units, /returned_qty_sqft/, 'stone returns must be deducted');
assert.match(units, /unit_of_measure = 'sqft'/, 'stone must be selected on unit_of_measure');
// Broken pieces are stock movements, not billable units. The invoice never
// charges them, so revenue must not either.
assert.doesNotMatch(units, /loaded_broken_qty/, 'broken pieces are not billable');

// A database that predates the stone migration has no sqft columns to read, so
// the expression must degrade rather than reference them.
const legacyUnits = netUnitsExpr(legacy);
assert.doesNotMatch(legacyUnits, /sqft/, 'legacy schema must not reference stone columns');
assert.match(legacyUnits, /loaded_whole_qty/);

// Returns can exceed what went out on a line; the deduction must not go
// negative and start adding revenue back.
assert.match(legacyUnits, /GREATEST\(/, 'net units must be floored at zero');

// --- revenue -----------------------------------------------------------------
const revenue = netRevenueExpr(modern);
assert.match(revenue, /rate_per_unit/, 'revenue is quantity times the line rate');
assert.ok(revenue.includes(netUnitsExpr(modern)), 'revenue must reuse the billable-units rule');

// Alias overrides matter: the salesperson route names its item table `soi`.
const aliased = netRevenueExpr(modern, 'soi', 'itm');
assert.match(aliased, /soi\.rate_per_unit/);
assert.match(aliased, /itm\.unit_of_measure/);
assert.doesNotMatch(aliased, /\bosi\./, 'no default alias may leak through');

// --- excluded shipments ------------------------------------------------------
const shipped = shippedFilter('s');
// dispatch_date is NOT NULL DEFAULT NOW(), so an untouched draft lands in the
// current month and would book revenue for a sale that never happened.
assert.match(shipped, /'draft'/, 'drafts are not sales');
assert.match(shipped, /'cancelled'/, 'cancelled shipments are not sales');
assert.match(shipped, /approval_status <> 'rejected'/, 'rejected shipments are not sales');
assert.match(shippedFilter('o'), /^\(o\.status/, 'alias must be applied');
// Parenthesised, so dropping it into a WHERE clause after an OR cannot silently
// widen what the filter matches.
assert.ok(shipped.startsWith('(') && shipped.endsWith(')'), 'filter must be self-contained');

// --- on-hand quantity --------------------------------------------------------
const onHand = availableQtyExpr(modern);
assert.match(onHand, /current_sqft/, 'stone stock lives in current_sqft');
assert.match(onHand, /current_whole_qty/);
assert.doesNotMatch(availableQtyExpr(legacy), /current_sqft/);

// --- purchase cost -----------------------------------------------------------
const costCte = unitCostCte(modern);
assert.match(costCte, /^unit_cost AS \(/, 'CTE must be named for inlining after WITH');
// Cost per unit must be divided by the same unit it will be multiplied back by,
// or stone costs land on square feet and tile costs on boxes.
assert.match(costCte, /received_qty_sqft/, 'stone cost is per square foot');
assert.match(costCte, /approval_status = 'approved'/, 'only received stock has a real cost');
assert.match(costCte, /NULLIF\(SUM\(/, 'must not divide by zero received units');
assert.match(unitCostCte(modern, 'c2'), /^c2 AS \(/, 'CTE name must be overridable');

// --- ownership ---------------------------------------------------------------
// The admin goal tracker and a salesperson's own page must agree on who owns a
// dispatch, or the same person sees two different numbers on two pages.
const owned = ownershipFilter(modern, 's', '$1');
assert.match(owned, /salesperson_user_id = \$1/);
assert.match(owned, /submitted_by_user_id = \$1/, 'unassigned dispatches fall back to the filer');
assert.doesNotMatch(ownershipFilter(legacy, 's', '$1'), /salesperson_user_id/);

// --- who may be attributed a sale -------------------------------------------
// The dropdown, the dispatch validator and the goal tracker share this set. If
// they drift, a name offered in the dropdown 400s on submit, or someone sells
// and never appears on the leaderboard.
const sellers = sellerFilter({ hasUserCanSell: true });
assert.match(sellers, /role = 'salesperson'/, 'the sales team always sells');
assert.match(sellers, /can_sell = TRUE/, 'an explicitly flagged admin also sells');
assert.match(sellers, /OR/, 'the flag widens the set, never narrows it');
assert.match(sellerFilter({ hasUserCanSell: true }, 'x'), /x\.can_sell/, 'alias must be overridable');
// A database that predates the can_sell migration has no column to read, so the
// filter must degrade to today's behaviour rather than reference it.
assert.doesNotMatch(sellerFilter({ hasUserCanSell: false }), /can_sell/, 'legacy schema must not reference can_sell');
assert.match(sellerFilter({ hasUserCanSell: false }), /role = 'salesperson'/);

// --- partial month -----------------------------------------------------------
// Mid-month: the range's last bucket holds part of a month.
const midMonth = monthProgress(new Date(Date.UTC(2026, 8, 10)), new Date(Date.UTC(2026, 8, 10)));
assert.equal(midMonth.partialLastMonth, true);
assert.equal(Number(midMonth.elapsedFraction.toFixed(4)), Number((10 / 30).toFixed(4)), 'September has 30 days');

// A range that ends in a past month is complete, so nothing is prorated.
const pastMonth = monthProgress(new Date(Date.UTC(2026, 6, 31)), new Date(Date.UTC(2026, 8, 10)));
assert.equal(pastMonth.partialLastMonth, false);
assert.equal(pastMonth.elapsedFraction, 1);

// Last day of the month is still "current", but nothing is left to prorate.
const monthEnd = monthProgress(new Date(Date.UTC(2026, 8, 30)), new Date(Date.UTC(2026, 8, 30)));
assert.equal(monthEnd.partialLastMonth, true);
assert.equal(monthEnd.elapsedFraction, 1);

// February in a leap year, to catch a hardcoded 30 or 31.
const leapFeb = monthProgress(new Date(Date.UTC(2028, 1, 14)), new Date(Date.UTC(2028, 1, 14)));
assert.equal(Number(leapFeb.elapsedFraction.toFixed(6)), Number((14 / 29).toFixed(6)), '2028 February has 29 days');

// --- dead stock ---------------------------------------------------------------
// Idle time runs from the last real sale, or from first arrival when an item has
// never sold. "No dispatch in 60 days" alone put last week's delivery on a
// salesperson's "sell these first" list.
const since = idleSinceExpr(modern);
assert.match(since, /MAX\(idle_s\.dispatch_date\)/, 'idle time starts at the last dispatch');
assert.match(since, /MIN\(idle_in\.arrival_date\)/, 'never-sold stock is idle from its first arrival, not forever');
assert.match(since, /approval_status = 'approved'/, 'only approved receipts count as arrival');
assert.match(since, /status NOT IN \('draft', 'cancelled'\)/, 'a draft or cancelled dispatch is not a sale');
const idle = idleStockWhere(modern);
assert.match(idle, new RegExp(`INTERVAL '${IDLE_STOCK_DAYS} days'`));
assert.match(idle, /> 0/, 'out-of-stock items are not dead stock');
assert.match(idle, /is_active = TRUE/);
// The analytics page cuts dead stock to its own window instead of 60 days.
const idleInRange = idleStockWhere(modern, 'i', '$1::date');
assert.match(idleInRange, /< \$1::date\)/, 'a range start replaces the fixed 60 days');
assert.doesNotMatch(idleInRange, /INTERVAL/);

// --- repeated freight ---------------------------------------------------------
// The old rule asked whether the whole truck-day carried one figure
// (COUNT(DISTINCT freight) = 1), so one odd invoice on the lorry silenced the
// row: Rs 38,665 keyed five times next to a Rs 14,275 reported nothing.
// Comparing the two counts is what catches a repeat inside a mixed group.
const repeatFlag = freightRepeatFlagExpr();
assert.match(repeatFlag, /COUNT\(\*\) > COUNT\(DISTINCT freight\)/, 'a repeat is more trips than distinct figures');
assert.doesNotMatch(repeatFlag, /COUNT\(DISTINCT freight\) = 1/, 'a mixed truck-day must not silence its repeats');
assert.match(repeatFlag, /MAX\(freight\) > 0/, 'trips that were never charged are not a repeat');

// Everything booked less one of each distinct figure, so a figure keyed three
// times gives back two of it. MAX() would only ever give back one.
const repeatAmount = freightRepeatedAmountExpr();
assert.match(repeatAmount, /SUM\(DISTINCT freight\)/, 'one of each distinct charge is what the day should cost');
assert.doesNotMatch(repeatAmount, /MAX\(freight\)/, 'three copies of a charge lose two of it, not one');
assert.match(repeatAmount, /^NULLIF\(/, 'no repeat must be NULL, so the row sorts last and reads as "not flagged"');

// Both go into a GROUP BY, so they must aggregate rather than name a column.
assert.match(freightRepeatFlagExpr('f'), /COUNT\(DISTINCT f\)/, 'the freight column is injectable');

// --- goal progress & rank -------------------------------------------------------
// One query feeds the admin goal tracker and a salesperson's rank card.
for (const caps of [{ ...modern, hasUserCanSell: true }, { ...legacy, hasUserCanSell: false }]) {
  const goals = goalProgressSql(caps);
  assert.ok(goals.includes('sales_lines AS ('), 'goals count Tally and app sales, like every other figure');
  assert.match(goals, /GROUP BY sl\.seller_user_id/, 'a sale is the seller\'s by the shared seller rule');
  assert.ok(goals.includes(sellerFilter(caps, 'u')), 'only sellers are ranked');
  assert.ok(goals.includes(shippedFilter('o')), 'drafts and rejections never count');
  assert.match(goals, /last_mtd_rev/);
  // Month-so-far is compared with the same days of last month, not all of it.
  assert.match(goals, /EXTRACT\(DAY FROM sl\.day\) <= EXTRACT\(DAY FROM/);
  assert.doesNotMatch(goals.slice(goals.lastIndexOf('SELECT')), /LIMIT/, 'the admin route adds its own LIMIT; the rank needs everyone');
}

// --- sales lines (Tally first) ---------------------------------------------------
const lines = salesLinesCte(modern);
// A dispatch linked to a Tally invoice is that invoice: counted once, as Tally's.
// Until the invoice's lines load, the dispatch stands in for it.
assert.match(lines, /o\.tally_voucher_id IS NULL OR NOT tv\.lines_loaded/, 'a linked sale counts once');
assert.match(lines, /kind = 'credit_note' THEN -1/, 'credit notes subtract');
assert.match(lines, /NOT v\.is_cancelled AND v\.deleted_in_tally_at IS NULL/, 'cancelled and deleted Tally vouchers never count');
assert.match(lines, /v\.state <> 'ignored'/);
assert.ok(lines.includes(shippedFilter('o')), 'app drafts and rejections never count');
assert.ok(lines.includes(netRevenueExpr(modern, 'osi', 'i')), 'app revenue uses the billable-units rule');
assert.match(lines, /sell_unit = 'piece' AND i\.pieces_per_box > 0 THEN .*\/ i\.pieces_per_box/s, 'pieces are costed as part-boxes');
assert.match(lines, /v\.voucher_date BETWEEN \(\$1\)::date AND \(\$2\)::date/, 'the range is applied inside, to Tally');
assert.ok(lines.includes(`${dispatchDayExpr('o.dispatch_date')} BETWEEN ($1)::date AND ($2)::date`), 'and to the app, on IST days');
assert.match(salesLinesCte(modern, { from: '$3', to: '$4', name: 'prev' }), /^prev AS \(.*BETWEEN \(\$3\)::date AND \(\$4\)::date/s);
// A dispatch_date at midnight is a picked day; anything else is UTC NOW() and shifts to IST.
assert.match(dispatchDayExpr('x'), /x::time = '00:00' THEN x::date ELSE \(x AT TIME ZONE 'UTC' AT TIME ZONE 'Asia\/Kolkata'\)::date/);
const margin = salesMarginAggregates();
assert.match(margin, /cost_per_unit IS NOT NULL AND sl\.cost_units IS NOT NULL/, 'a line is costed only when both sides are known');
assert.match(margin, /FILTER \(WHERE NOT/, 'everything else is uncosted revenue, never pure profit');
assert.match(salesStillLoadingSql(), /NOT v\.lines_loaded/);
assert.match(salesStillLoadingSql(), /NOT EXISTS .*tally_voucher_id = v\.id/s, 'a voucher a dispatch stands in for is not "loading"');

const team = [
  { id: 1, goal: 100000, actual: 80000, last_mtd_rev: 70000 }, // 80%
  { id: 2, goal: 200000, actual: 100000, last_mtd_rev: 20000 }, // 50%, 5x growth
  { id: 3, goal: 100000, actual: 30000, last_mtd_rev: 60000 }, // 30%
  { id: 4, goal: 50000, actual: 25000, last_mtd_rev: 0 }, // 50%, tie with #2
];
const mid = rankAmong(team, 2);
assert.equal(mid.position, 2);
assert.equal(mid.total, 4);
assert.equal(mid.gapToNext, 60000, '30 points short of 80%, in their own 2L goal');
assert.equal(mid.leadOverNext, null);
assert.equal(mid.mostImproved, true);
assert.equal(rankAmong(team, 4).position, 2, 'a tie shares the position');
const top = rankAmong(team, 1);
assert.equal(top.position, 1);
assert.equal(top.gapToNext, null);
assert.equal(top.leadOverNext, 30000, '80% vs 50% of a 1L goal');
assert.equal(rankAmong(team, 3).mostImproved, false, 'shrinking is not improving');
assert.equal(rankAmong(team, 99), null, 'no goal, no rank');
assert.deepEqual(Object.keys(mid).sort(), ['gapToNext', 'leadOverNext', 'mostImproved', 'position', 'total'], 'nothing about other people leaks');
assert.equal(rankAmong([team[0]], 1).mostImproved, false, 'alone is not "most improved"');

// --- sell first ---------------------------------------------------------------
const sellFirst = sellFirstSql(modern);
assert.match(sellFirst, /division_id = ANY\(\$1::bigint\[\]\)/, 'scoped to the caller\'s divisions');
const sellFirstColumns = sellFirst.slice(sellFirst.indexOf('i.id,'), sellFirst.indexOf('FROM stock_items i'));
assert.doesNotMatch(sellFirstColumns, /cost/i, 'purchase cost is ranked on but never selected');
assert.match(sellFirst, /LIMIT 5/);
const tuned = sellFirstSql(legacy, { limit: 3, staleDays: 30 });
assert.match(tuned, /LIMIT 3$/);
assert.match(tuned, /INTERVAL '30 days'/);

// --- customers tab --------------------------------------------------------------
const docs = salesDocsCte('$2');
assert.doesNotMatch(docs, /lines_loaded/, 'first and last purchase see history vouchers, lines loaded or not');
assert.match(docs, /tally_voucher_id IS NULL/, 'a linked dispatch is its Tally invoice, never a second document');
assert.match(docs, /deleted_in_tally_at IS NULL/);
const quiet = quietCustomersSql(modern, 7);
assert.doesNotMatch(quietCustomersSql(modern, 7).split('all_lines AS')[1].split('lifetime AS')[0], /\$1|\$2/, 'lifetime value needs no range parameters');
assert.match(quiet, /ORDER BY lifetime_value DESC/, 'most valuable quiet customers first');
assert.match(quiet, /l2\.customer_key = g\.name_key \|\| '\|'/, 'name-only history counts toward the phone customer');
assert.match(quiet, new RegExp(`- ${QUIET_DAYS}`), 'quiet = nothing in the last QUIET_DAYS');
assert.match(quiet, /g.invoices >= 2/, 'one-off buyers are not regulars');
assert.match(quiet, /LIMIT 7$/);
assert.match(quiet, /Asia\/Kolkata/, 'today is the IST day');
// PIN positions: Uttar Pradesh only, inside the state's box.
const pins = JSON.parse(readFileSync(new URL('../lib/pincodes-up.json', import.meta.url), 'utf8'));
assert.ok(Object.keys(pins).length > 1500, 'the whole state, not a sample');
for (const [pin, [lat, lng]] of Object.entries(pins)) {
  assert.match(pin, /^2[0-8]\d{4}$/, `${pin} is a UP PIN`);
  assert.ok(lat >= 23.5 && lat <= 31 && lng >= 77 && lng <= 85, `${pin} sits in UP`);
}
assert.ok(Math.abs(pins['226001'][0] - 26.85) < 0.05 && Math.abs(pins['226001'][1] - 80.95) < 0.05, 'Lucknow GPO');

// --- filter bar -----------------------------------------------------------------
assert.equal(sqlText("O'Neil"), "'O''Neil'", 'a quote is doubled, never closes the literal');
assert.equal(sqlText("x'; DROP TABLE t; --"), "'x''; DROP TABLE t; --'");
assert.equal(sqlText('a\0b'), "'ab'");
const filter = salesFilterFromParams(new URLSearchParams('branch=Ring%20Road&division=&salesperson=Asha&from=2026-01-01'));
assert.deepEqual(filter, { branch: 'Ring Road', salesperson: 'Asha' }, 'only the three filters, blanks dropped');
assert.equal(salesFilterWhere(filter), "branch = 'Ring Road' AND seller = 'Asha'");
assert.equal(salesFilterWhere({}), '');
const filtered = salesLinesCte(modern, { filter });
assert.match(filtered, /^sales_lines_all AS \(/, 'the unfiltered lines keep their own name');
assert.match(filtered, /sales_lines AS \(SELECT \* FROM sales_lines_all WHERE branch = 'Ring Road' AND seller = 'Asha'\)$/);
assert.equal(salesLinesCte(modern), salesLinesCte(modern, { filter: {} }), 'no filter, no wrapper');
assert.doesNotMatch(salesLinesCte(modern), /party_ledger/, 'party parsing lives in stored columns (0028)');

console.log('check-analytics-sql: all assertions passed');
