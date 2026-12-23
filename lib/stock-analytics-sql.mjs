// Shared SQL fragments for the stock analytics routes.
//
// Every revenue, quantity and cost number on the analytics pages is built from
// here so the admin dashboard, a salesperson's own page and the CSV exports
// cannot drift apart again.
//
// The billable-quantity rule mirrors what the invoice actually charges (see
// components/shipment-preview-sheet.js):
//   - stone (unit_of_measure = 'sqft') carries its quantity in qty_sqft and
//     leaves loaded_whole_qty at 0, so it must be read from the sqft columns,
//   - everything else (box / piece / bag) bills whole units only,
//   - broken pieces move stock but are never billed, so they stay out of
//     revenue entirely.
//
// Callers pass the capability object from getStockSchemaCapabilities() so a
// database that predates the stone migration still answers.

// Statuses that never represent a real sale. Drafts matter because
// dispatch_date is NOT NULL DEFAULT NOW(), so an untouched draft would
// otherwise book revenue into the current month.
export function shippedFilter(alias = 's') {
  return `(${alias}.status NOT IN ('draft', 'cancelled') AND ${alias}.approval_status <> 'rejected')`;
}

// Net billable units on one outbound line.
//
// ponytail: stone contributes square feet and tile contributes boxes, so
// summing this across mixed items is only meaningful as "billable units".
// Revenue is the comparable number; sort and rank on that.
export function netUnitsExpr(caps, osi = 'osi', item = 'i') {
  const whole = `GREATEST(COALESCE(${osi}.loaded_whole_qty, 0) - COALESCE(${osi}.returned_whole_qty, 0), 0)`;
  if (!caps.hasStoneSqft) return whole;
  return `(CASE
            WHEN ${item}.unit_of_measure = 'sqft'
              THEN GREATEST(COALESCE(${osi}.qty_sqft, 0) - COALESCE(${osi}.returned_qty_sqft, 0), 0)
            ELSE ${whole}
          END)`;
}

export function netRevenueExpr(caps, osi = 'osi', item = 'i') {
  return `(${netUnitsExpr(caps, osi, item)} * COALESCE(${osi}.rate_per_unit, 0))`;
}

/** A dispatch's quantities and value (GST not added), over its lines `soi` and items `i`: what an approver checks. */
export const dispatchTotals = (caps) => `
  COALESCE(SUM(CASE WHEN i.unit_of_measure != 'bag' THEN soi.loaded_whole_qty ELSE 0 END), 0) AS total_whole_qty,
  COALESCE(SUM(CASE WHEN i.unit_of_measure != 'bag' THEN soi.loaded_broken_qty ELSE 0 END), 0) AS total_broken_qty,
  COALESCE(SUM(CASE WHEN i.unit_of_measure = 'bag' THEN soi.loaded_whole_qty ELSE 0 END), 0) AS total_bag_qty,
  COALESCE(SUM(soi.qty_sqft), 0) AS total_sqft_qty,
  COALESCE(SUM(${netRevenueExpr(caps, 'soi', 'i')}), 0) AS total_selling_price_excl`;

/** The godown approving will move stock at: the one on the document, else the company default. */
export const godownNameExpr = (col) => `(SELECT g.name FROM stock_locations g
  WHERE g.id = COALESCE(${col}, (SELECT d.id FROM stock_locations d WHERE d.is_stock_default LIMIT 1)))`;

// The IST day of a dispatch. dispatch_date holds either a date picked on the
// form (midnight, already the right day) or NOW() as UTC wall-clock time, which
// needs shifting or evening dispatches land on the wrong day.
export function dispatchDayExpr(col = 'o.dispatch_date') {
  return `(CASE WHEN ${col}::time = '00:00' THEN ${col}::date ELSE (${col} AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date END)`;
}

// The day a dispatch was billed, for lists: dispatches are often logged days
// after the bill, so created_at is the wrong day. Linked Tally invoice, else the
// app invoice, else the invoice date typed on the dispatch form (dispatch_date).
export function invoiceDayExpr(o = 'sos') {
  return `COALESCE(
    (SELECT v.voucher_date FROM tally_vouchers v WHERE v.id = ${o}.tally_voucher_id),
    (SELECT s.invoice_date FROM stock_sales_invoices s WHERE s.id = ${o}.sales_invoice_id),
    ${dispatchDayExpr(`${o}.dispatch_date`)})`;
}

/** The same day when the query already joins the Tally voucher (tv) and app invoice (si): cheaper to sort every row by. */
export function invoiceDayJoinedExpr(o = 'sos', tv = 'tv', si = 'si') {
  return `COALESCE(${tv}.voucher_date, ${si}.invoice_date, ${dispatchDayExpr(`${o}.dispatch_date`)})`;
}

// Tally's upper-case text, spaces collapsed, as a chart label. NULL when blank.
const tallyLabel = (col) => `NULLIF(INITCAP(TRIM(REGEXP_REPLACE(${col}, '\\s+', ' ', 'g'))), '')`;
// Customer identity across both sources: name + mobile (see lib/stock-customer-match.mjs).
// Tally vouchers carry the same key as a stored column (migration 0028); keep the two in step.
const customerKey = (name, phone) => `(UPPER(TRIM(REGEXP_REPLACE(COALESCE(${name}, ''), '\\s+', ' ', 'g'))) || '|' || ${phone})`;
const mobile = (col) => `RIGHT(REGEXP_REPLACE(COALESCE(${col}, ''), '\\D', '', 'g'), 10)`;

/**
 * Every sale, one row per sold line: each Tally sale and credit note, plus each
 * app dispatch line whose sale Tally does not hold yet (not linked to a Tally
 * invoice, or linked to one whose lines have not loaded). A linked sale is the
 * Tally invoice, so nothing counts twice: the same rule as the invoice list
 * (lib/tally-invoices.js).
 *
 * revenue is before GST, goods only (no cartage), negative on credit notes.
 * units are in the line's own unit (`unit`); cost_units are the same quantity
 * in the unit the item's purchase cost is kept in (unitCostCte), NULL when the
 * two can't be matched, so the line counts as uncosted instead of guessed.
 * app_stock: the line left a godown the app holds stock for.
 *
 * `from` / `to` are SQL date expressions; the range is applied inside, so a
 * query that reads the CTE twice still scans only its own days.
 */
export function salesLinesCte(caps, { from = '$1', to = '$2', name = 'sales_lines', filter = {} } = {}) {
  const where = salesFilterWhere(filter);
  if (where) {
    // The page's filter bar: the same lines, narrowed to one branch / division / salesperson.
    return `${salesLinesCte(caps, { from, to, name: `${name}_all` })},
    ${name} AS (SELECT * FROM ${name}_all WHERE ${where})`;
  }
  const units = netUnitsExpr(caps, 'osi', 'i');
  const day = dispatchDayExpr('o.dispatch_date');
  const userJoin = caps.hasOutboundSalespersonUserId;
  const owner = userJoin ? 'COALESCE(o.salesperson_user_id, o.submitted_by_user_id)' : 'o.submitted_by_user_id';
  const sign = `(CASE WHEN v.kind = 'credit_note' THEN -1 ELSE 1 END)`;
  // A Tally line in the item's own costed unit: boxes, bags or sq ft as they are, pieces as part-boxes.
  const tallyCostUnits = `(CASE
      WHEN i.id IS NULL THEN NULL
      WHEN LOWER(l.unit) IN ('box', 'bag') AND LOWER(l.unit) = i.unit_of_measure THEN l.qty
      WHEN LOWER(l.unit) IN ('sqf', 'sqft') AND i.unit_of_measure = 'sqft' THEN l.qty
      WHEN LOWER(l.unit) IN ('pcs', 'pc', 'nos') AND i.unit_of_measure = 'box' AND i.pieces_per_box > 0 THEN l.qty / i.pieces_per_box
    END)`;
  return `${name} AS (
    SELECT
      'tally'::text AS src, v.id AS doc_id, v.voucher_number AS doc_no, v.voucher_date AS day, v.is_return,
      i.id AS item_id, COALESCE(i.id::text, 't:' || l.tally_item) AS item_key,
      COALESCE(i.name, ${tallyLabel('l.tally_item')}) AS item_name, i.sku,
      COALESCE(d.name, CASE WHEN i.id IS NULL THEN 'Not linked yet' ELSE 'Uncategorized' END) AS division,
      b.name AS brand, sz.label AS size_label,
      v.seller_user_id, v.seller, NULL::bigint AS customer_id, v.customer, v.customer_key, v.area, v.branch,
      COALESCE(gk.meta->>'role' = 'stock' AND gk.target_id IS NOT NULL, FALSE) AS app_stock,
      v.sign * l.qty AS units, LOWER(l.unit) AS unit,
      v.sign * ${tallyCostUnits} AS cost_units,
      v.sign * ABS(COALESCE(l.amount, 0)) AS revenue,
      l.rate, v.pincode, v.is_b2b, v.self_pickup
    FROM (
      -- Everything about the invoice as a whole, worked out once per invoice
      -- rather than once per line (OFFSET 0 keeps Postgres from merging this
      -- into the outer query). The party's name, area, key and PIN are stored
      -- columns (migration 0028), parsed once when the voucher arrives.
      SELECT
        v.id, v.voucher_number, v.voucher_date, v.kind = 'credit_note' AS is_return, ${sign} AS sign,
        COALESCE(sk.target_id, lo.owner_id) AS seller_user_id,
        COALESCE(su.name, lu.name, ${tallyLabel(`SPLIT_PART(v.salesman_raw, '(', 1)`)}, 'Unassigned') AS seller,
        COALESCE(v.party_name, '—') AS customer, v.customer_key, v.party_area AS area,
        COALESCE(bl.name, ${tallyLabel(`REGEXP_REPLACE(COALESCE(st.name, v.voucher_type), '\\m(GST|SALES?|CREDIT|NOTE)\\M', '', 'gi')`)}, st.name, v.voucher_type) AS branch,
        v.party_pincode AS pincode,
        v.party_gstin IS NOT NULL AS is_b2b,
        (COALESCE(TRIM(v.vehicle), '') = '' OR v.vehicle ~* '^\\s*self') AS self_pickup
      FROM tally_vouchers v
      LEFT JOIN tally_voucher_types t ON t.company_id = v.company_id AND t.name = v.voucher_type
      -- A credit-note series stands for the branch of the sale series with its number prefix.
      LEFT JOIN (
        SELECT DISTINCT ON (company_id, number_prefix) company_id, number_prefix, name
          FROM tally_voucher_types WHERE COALESCE(kind, proposed_kind) = 'sale'
         ORDER BY company_id, number_prefix, id
      ) st ON st.company_id = t.company_id AND st.number_prefix = t.number_prefix
      LEFT JOIN tally_links bk ON bk.kind = 'series' AND bk.tally_name = v.voucher_type
      LEFT JOIN tally_links bk2 ON bk2.kind = 'series' AND bk2.tally_name = st.name
      LEFT JOIN stock_locations bl ON bl.id = COALESCE(bk.target_id, bk2.target_id)
      LEFT JOIN tally_links sk ON sk.kind = 'salesman' AND sk.tally_name = v.salesman_raw
      LEFT JOIN stock_app_users su ON su.id = sk.target_id
      -- Until a salesman tag is linked, the seller of the dispatch linked to this invoice.
      LEFT JOIN (
        SELECT DISTINCT ON (o.tally_voucher_id) o.tally_voucher_id, ${owner} AS owner_id
          FROM stock_outbound_shipments o WHERE o.tally_voucher_id IS NOT NULL AND o.approval_status <> 'draft'
         ORDER BY o.tally_voucher_id, o.id
      ) lo ON lo.tally_voucher_id = v.id
      LEFT JOIN stock_app_users lu ON lu.id = lo.owner_id
      WHERE v.kind IN ('sale', 'credit_note') AND NOT v.is_cancelled AND v.deleted_in_tally_at IS NULL
        AND v.state <> 'ignored' AND v.voucher_date BETWEEN (${from})::date AND (${to})::date
      OFFSET 0
    ) v
    JOIN tally_voucher_lines l ON l.voucher_id = v.id
    LEFT JOIN tally_links ik ON ik.kind = 'item' AND ik.tally_name = l.tally_item
    LEFT JOIN stock_items i ON i.id = ik.target_id
    LEFT JOIN stock_divisions d ON d.id = i.division_id
    LEFT JOIN stock_brands b ON b.id = i.brand_id
    LEFT JOIN stock_sizes sz ON sz.id = i.size_id
    LEFT JOIN tally_links gk ON gk.kind = 'godown' AND gk.tally_name = l.godown
    UNION ALL
    SELECT
      'app', o.id, o.shipment_number, ${day}, FALSE,
      i.id, i.id::text, i.name, i.sku,
      COALESCE(d.name, 'Uncategorized'), b.name, sz.label,
      ${owner},
      ${userJoin ? `COALESCE(spu.name, sp.name, 'Unassigned')` : `COALESCE(sp.name, 'Unassigned')`},
      o.customer_id,
      COALESCE(c.name, '—'),
      ${customerKey('c.name', mobile('c.phone'))},
      NULL,
      COALESCE(sl.name, 'App'),
      TRUE,
      ${units}, COALESCE(osi.sell_unit, i.unit_of_measure),
      CASE WHEN osi.sell_unit = 'piece' AND i.pieces_per_box > 0 THEN ${units}::numeric / i.pieces_per_box ELSE ${units} END,
      ${netRevenueExpr(caps, 'osi', 'i')},
      osi.rate_per_unit,
      CASE WHEN COALESCE(si.ship_to_pincode, si.bill_to_pincode) ~ '^\\d{6}$' THEN COALESCE(si.ship_to_pincode, si.bill_to_pincode) END,
      COALESCE(si.bill_to_gstin, '') <> '',
      FALSE
    FROM stock_outbound_shipments o
    JOIN stock_outbound_shipment_items osi ON osi.outbound_shipment_id = o.id
    JOIN stock_items i ON i.id = osi.item_id
    LEFT JOIN stock_divisions d ON d.id = i.division_id
    LEFT JOIN stock_brands b ON b.id = i.brand_id
    LEFT JOIN stock_sizes sz ON sz.id = i.size_id
    LEFT JOIN stock_customers c ON c.id = o.customer_id
    LEFT JOIN stock_sales_people sp ON sp.id = o.salesperson_id
    ${userJoin ? 'LEFT JOIN stock_app_users spu ON spu.id = o.salesperson_user_id' : ''}
    LEFT JOIN stock_locations sl ON sl.id = o.source_location_id
    LEFT JOIN stock_sales_invoices si ON si.id = o.sales_invoice_id
    LEFT JOIN tally_vouchers tv ON tv.id = o.tally_voucher_id
    WHERE ${shippedFilter('o')}
      AND (o.tally_voucher_id IS NULL OR NOT tv.lines_loaded)
      AND o.dispatch_date >= (${from})::date - 1 AND o.dispatch_date < (${to})::date + 2
      AND ${day} BETWEEN (${from})::date AND (${to})::date
  )`;
}

// The analytics filter bar: ?branch=&division=&salesperson= (names, as the
// charts show them). Applied to sales figures only; stock figures stay whole.
export const SALES_FILTERS = ['branch', 'division', 'salesperson'];
export function salesFilterFromParams(searchParams) {
  const filter = {};
  for (const key of SALES_FILTERS) {
    const value = (searchParams.get(key) || '').trim().slice(0, 200);
    if (value) filter[key] = value;
  }
  return filter;
}

// A text value as a SQL literal. The sales queries' $n slots are fixed, so the
// filter is inlined; doubling quotes is all a standard-conforming string needs.
export function sqlText(value) {
  return `'${String(value).replace(/\0/g, '').replace(/'/g, "''")}'`;
}

const FILTER_COLUMN = { branch: 'branch', division: 'division', salesperson: 'seller' };
export function salesFilterWhere(filter = {}) {
  return SALES_FILTERS.filter((k) => filter[k]).map((k) => `${FILTER_COLUMN[k]} = ${sqlText(filter[k])}`).join(' AND ');
}

// Tally sales and credit notes in the range whose lines have not loaded yet
// (the year's import brought headers only; the sync fills them in a few at a
// time) and that no app dispatch stands in for. Shown, so a low total reads
// as "still loading" rather than a bad month.
export function salesStillLoadingSql(from = '$1', to = '$2') {
  return `SELECT COUNT(*)::int AS vouchers
    FROM tally_vouchers v
    WHERE v.kind IN ('sale', 'credit_note') AND NOT v.lines_loaded AND NOT v.is_cancelled
      AND v.deleted_in_tally_at IS NULL AND v.state <> 'ignored'
      AND v.voucher_date BETWEEN ${from}::date AND ${to}::date
      AND NOT EXISTS (SELECT 1 FROM stock_outbound_shipments o WHERE o.tally_voucher_id = v.id AND ${shippedFilter('o')})`;
}

// Every sale document up to ${to}, one row each, headers only: Tally sales and
// credit notes (history ones too, whose lines have not loaded) and app
// dispatches not linked to a Tally invoice. For "when did this customer first
// buy" and "who has gone quiet", which need all history, not one range.
// customer_key is the same expression as salesLinesCte's. A history voucher
// carries no phone yet, so its key is "NAME|" until its lines load.
export function salesDocsCte(to = '$2', name = 'sales_docs') {
  return `${name} AS (
    SELECT v.voucher_date AS day, v.kind = 'credit_note' AS is_return,
      COALESCE(v.party_name, '—') AS customer, v.customer_key, v.party_area AS area
    FROM tally_vouchers v
    WHERE v.kind IN ('sale', 'credit_note') AND NOT v.is_cancelled AND v.deleted_in_tally_at IS NULL
      AND v.state <> 'ignored' AND v.voucher_date <= (${to})::date
    UNION ALL
    SELECT ${dispatchDayExpr('o.dispatch_date')}, FALSE, COALESCE(c.name, '—'), ${customerKey('c.name', mobile('c.phone'))}, NULL
    FROM stock_outbound_shipments o
    LEFT JOIN stock_customers c ON c.id = o.customer_id
    WHERE ${shippedFilter('o')} AND o.tally_voucher_id IS NULL AND o.dispatch_date < (${to})::date + 2
  )`;
}

// Regular customers gone quiet: bought 2+ times in the last two years, nothing
// in the last QUIET_DAYS. Not cut by the page's range: it is about today.
// A history voucher's "NAME|" and a later "NAME|phone" are taken as one
// customer, so someone who simply gained a phone is not listed.
// Lifetime value: net sales (returns taken off) across all history, the same
// line revenue as every other sales figure; a phone-bearing customer also takes
// their name-only history. Listed most valuable first.
export const QUIET_DAYS = 90;
export function quietCustomersSql(caps, limit = 100) {
  const today = `(${IST_NOW})::date`;
  return `WITH ${salesDocsCte(today)}, ${salesLinesCte(caps, { from: "'2000-01-01'", to: today, name: 'all_lines' })},
    lifetime AS (SELECT customer_key, SUM(revenue) AS revenue FROM all_lines WHERE customer <> '—' GROUP BY customer_key),
    g AS (
      SELECT customer_key, SPLIT_PART(customer_key, '|', 1) AS name_key, MAX(customer) AS customer, MAX(area) AS area,
             COUNT(*) FILTER (WHERE NOT is_return)::int AS invoices, MAX(day) AS last_day, MIN(day) AS first_day
        FROM sales_docs WHERE customer <> '—' GROUP BY customer_key
    )
    SELECT g.customer_key AS key, g.customer, g.area, NULLIF(SPLIT_PART(g.customer_key, '|', 2), '') AS phone,
           g.invoices, g.last_day::text, g.first_day::text, COUNT(*) OVER ()::int AS all_quiet,
           (COALESCE(l1.revenue, 0) + COALESCE(l2.revenue, 0))::numeric(14,2) AS lifetime_value
      FROM g
      LEFT JOIN lifetime l1 ON l1.customer_key = g.customer_key
      LEFT JOIN lifetime l2 ON l2.customer_key = g.name_key || '|' AND g.customer_key <> g.name_key || '|'
     WHERE g.invoices >= 2 AND g.last_day < ${today} - ${QUIET_DAYS} AND g.last_day >= ${today} - 730
       AND NOT EXISTS (
         SELECT 1 FROM g g2
          WHERE g2.name_key = g.name_key AND g2.last_day >= ${today} - ${QUIET_DAYS}
            AND (g2.customer_key = g.name_key || '|' OR g.customer_key = g.name_key || '|')
       )
     ORDER BY lifetime_value DESC, g.invoices DESC, g.last_day DESC
     LIMIT ${Number(limit)}`;
}

// Cost and margin over sales_lines rows (sl) joined to unitCostCte (uc).
// Same rule as marginAggregates(): a line that can't be costed is uncosted revenue, never pure profit.
export function salesMarginAggregates(sl = 'sl', uc = 'uc') {
  const costed = `(${uc}.cost_per_unit IS NOT NULL AND ${sl}.cost_units IS NOT NULL)`;
  return `COALESCE(SUM(${sl}.revenue) FILTER (WHERE NOT ${costed}), 0)::numeric(14,2) AS uncosted_revenue,
          COALESCE(SUM(${sl}.cost_units * ${uc}.cost_per_unit) FILTER (WHERE ${costed}), 0)::numeric(14,2) AS cost`;
}

// On-hand quantity for one stock item, in the same unit the item sells in.
export function availableQtyExpr(caps, item = 'i') {
  const whole = `(COALESCE(${item}.current_whole_qty, 0) + COALESCE(${item}.current_broken_qty, 0))`;
  if (!caps.hasStoneSqft) return whole;
  return `(CASE
            WHEN ${item}.unit_of_measure = 'sqft' THEN COALESCE(${item}.current_sqft, 0)
            ELSE ${whole}
          END)`;
}

// Moving-average purchase cost per billable unit, from what was actually
// received and priced.
//
// stock_items.landed_cost is not usable for this: it is written per square
// metre for tile lines (ordered_qty_sqm basis) but multiplied against box
// counts downstream, and it is simply absent for items never repriced. Deriving
// the cost from receipts keeps the numerator and denominator in the same unit.
// Items with no priced receipt get no row here at all, which is deliberate -
// the caller reports their revenue as uncosted rather than assuming zero cost.
export function unitCostCte(caps, name = 'unit_cost') {
  const receivedUnits = caps.hasStoneSqft
    ? `CASE
         WHEN i.unit_of_measure = 'sqft' THEN COALESCE(isi.received_qty_sqft, 0)
         ELSE COALESCE(isi.received_whole_qty, 0) + COALESCE(isi.received_broken_qty, 0)
       END`
    : `COALESCE(isi.received_whole_qty, 0) + COALESCE(isi.received_broken_qty, 0)`;

  return `${name} AS (
    SELECT
      isi.item_id,
      SUM(COALESCE(isi.total_cost, 0)) / NULLIF(SUM(${receivedUnits}), 0) AS cost_per_unit
    FROM stock_inbound_shipment_items isi
    JOIN stock_inbound_shipments ins ON ins.id = isi.inbound_shipment_id
    JOIN stock_items i ON i.id = isi.item_id
    WHERE ins.approval_status = 'approved'
      AND COALESCE(isi.total_cost, 0) > 0
    GROUP BY isi.item_id
    HAVING SUM(${receivedUnits}) > 0
  )`;
}

// A salesperson owns a dispatch when they are named on it, or when nobody is
// named and they filed it. Both the admin goal tracker and the salesperson's
// own page must use this or the two pages disagree about the same person.
export function ownershipFilter(caps, alias = 's', param = '$1') {
  return caps.hasOutboundSalespersonUserId
    ? `(${alias}.salesperson_user_id = ${param} OR (${alias}.salesperson_user_id IS NULL AND ${alias}.submitted_by_user_id = ${param}))`
    : `${alias}.submitted_by_user_id = ${param}`;
}

// Who may be attributed a sale — the SQL half of canSell() in lib/stock-roles.mjs.
//
// The dropdown queries, the dispatch validator and the goal tracker must agree
// on this set, or a name offered in the dropdown 400s on submit, or sells and
// then never shows up on the leaderboard.
export function sellerFilter(caps, alias = 'u') {
  return caps.hasUserCanSell
    ? `(${alias}.role = 'salesperson' OR ${alias}.can_sell = TRUE)`
    : `${alias}.role = 'salesperson'`;
}

const IST_NOW = `(NOW() AT TIME ZONE 'Asia/Kolkata')`;

// Every seller with a goal: this month's sales so far (IST), and the same
// slice of last month. The admin goal tracker and a salesperson's own rank
// both read this, so the tracker and the rank card cannot disagree about anyone.
// A sale is theirs when its Tally salesman tag is linked to them or its
// dispatch is theirs (salesLinesCte's seller_user_id).
export function goalProgressSql(caps) {
  const thisMonth = `sl.day >= DATE_TRUNC('month', ${IST_NOW})::date`;
  const lastMtd = `(sl.day < DATE_TRUNC('month', ${IST_NOW})::date
    AND EXTRACT(DAY FROM sl.day) <= EXTRACT(DAY FROM ${IST_NOW}))`;
  return `WITH ${salesLinesCte(caps, { from: `DATE_TRUNC('month', ${IST_NOW} - INTERVAL '1 month')`, to: `${IST_NOW}` })}, actual AS (
      SELECT
        sl.seller_user_id AS uid,
        COALESCE(SUM(sl.revenue) FILTER (WHERE ${thisMonth}), 0) AS rev,
        COUNT(DISTINCT sl.src || sl.doc_id) FILTER (WHERE ${thisMonth} AND NOT sl.is_return) AS shipments,
        COALESCE(SUM(sl.revenue) FILTER (WHERE ${lastMtd}), 0) AS last_mtd_rev
      FROM sales_lines sl
      WHERE sl.seller_user_id IS NOT NULL
      GROUP BY sl.seller_user_id
    )
    SELECT
      u.id,
      u.name,
      u.monthly_sales_goal::numeric(14,2) AS goal,
      COALESCE(a.rev, 0)::numeric(14,2) AS actual,
      COALESCE(a.shipments, 0)::int AS shipments,
      COALESCE(a.last_mtd_rev, 0)::numeric(14,2) AS last_mtd_rev
    FROM stock_app_users u
    LEFT JOIN actual a ON a.uid = u.id
    WHERE ${sellerFilter(caps, 'u')} AND u.monthly_sales_goal IS NOT NULL AND u.monthly_sales_goal > 0
    ORDER BY (COALESCE(a.rev, 0) / u.monthly_sales_goal) DESC`;
}

// One seller's standing among goalProgressSql() rows, ranked by % of goal so a
// smaller territory can still take #1. Only the caller's own figures leave
// here: gaps are converted into the caller's rupees, never anyone else's.
// Ties share a position. null when the caller has no goal (not ranked).
export function rankAmong(rows, userId) {
  const people = rows.map((r) => ({
    id: Number(r.id),
    goal: Number(r.goal),
    pct: Number(r.actual) / Number(r.goal),
    growth: Number(r.last_mtd_rev) > 0 ? (Number(r.actual) - Number(r.last_mtd_rev)) / Number(r.last_mtd_rev) : null,
  }));
  const me = people.find((p) => p.id === Number(userId));
  if (!me) return null;
  const others = people.filter((p) => p !== me);
  const above = others.filter((p) => p.pct > me.pct);
  const below = others.filter((p) => p.pct <= me.pct);
  const nextUp = above.length ? Math.min(...above.map((p) => p.pct)) : null;
  const nextDown = below.length ? Math.max(...below.map((p) => p.pct)) : null;
  // Round the amount needed to move up to a whole rupee. A tie at the top
  // is different from a narrow lead, even if the latter is under one rupee.
  const gap = nextUp === null ? null : (nextUp - me.pct) * me.goal;
  const lead = nextDown === null ? null : (me.pct - nextDown) * me.goal;
  const bestGrowth = Math.max(...others.map((p) => p.growth ?? -Infinity), -Infinity);
  return {
    position: above.length + 1,
    total: people.length,
    gapToNext: gap === null ? null : Math.max(1, Math.ceil(gap - 1e-8)),
    leadOverNext: nextUp === null && lead !== null ? (lead === 0 ? 0 : Math.max(0.01, Math.round(lead * 100) / 100)) : null,
    mostImproved: people.length > 1 && me.growth !== null && me.growth > 0 && me.growth > bestGrowth,
  };
}

// A salesperson's five dead items most worth a sales call, biggest money first.
// Of the dead stock, only what is idle for `staleDays`, or still holding more
// than its reorder level, makes the cut (a couple of boxes left over is not
// worth pushing). $1 is the division id array. Ranked by what it cost to buy,
// but cost is never selected: a salesperson who can read purchase prices can
// read the margin on every quote.
export function sellFirstSql(caps, { limit = 5, staleDays = 90 } = {}) {
  const available = availableQtyExpr(caps, 'i');
  return `WITH ${unitCostCte(caps)}, ${lastTallySaleCte()}
    SELECT
      i.id,
      i.name,
      i.unit_of_measure,
      b.name AS brand_name,
      d.name AS division_name,
      sz.label AS size_label,
      ${available}::numeric(14,3) AS available_qty,
      TO_CHAR(GREATEST((SELECT MAX(o.dispatch_date)
         FROM stock_outbound_shipment_items osi
         JOIN stock_outbound_shipments o ON o.id = osi.outbound_shipment_id
        WHERE osi.item_id = i.id AND ${shippedFilter('o')}), lts.last_day), 'YYYY-MM-DD') AS last_sold_on,
      (CURRENT_DATE - (${idleSinceExpr(caps, 'i', 'lts')})::date)::int AS days_idle
    FROM stock_items i
    LEFT JOIN last_tally_sale lts ON lts.item_id = i.id
    LEFT JOIN stock_brands b ON b.id = i.brand_id
    LEFT JOIN stock_divisions d ON d.id = i.division_id
    LEFT JOIN stock_sizes sz ON sz.id = i.size_id
    LEFT JOIN unit_cost uc ON uc.item_id = i.id
    WHERE ${idleStockWhere(caps, 'i', null, 'lts')}
      AND i.division_id = ANY($1::bigint[])
      AND (
        (${idleSinceExpr(caps, 'i', 'lts')}) < NOW() - INTERVAL '${Number(staleDays)} days'
        OR ${available} > COALESCE(i.reorder_level, 0)
      )
    ORDER BY (${available} * uc.cost_per_unit) DESC NULLS LAST, days_idle DESC
    LIMIT ${Number(limit)}`;
}

export function sellFirstItem(row) {
  return {
    id: Number(row.id),
    name: row.name,
    unitOfMeasure: row.unit_of_measure,
    brandName: row.brand_name,
    divisionName: row.division_name,
    sizeLabel: row.size_label,
    availableQty: Number(row.available_qty),
    lastSoldOn: row.last_sold_on,
    daysIdle: Number(row.days_idle),
  };
}

// How much of the range's final month has actually happened.
//
// The last bucket of every range is the month the viewer is standing in, so it
// holds a few days of data. Anything that compares it against a full prior
// month has to either drop it or prorate the comparison, or a healthy month
// reads as a collapse on the 3rd. `now` is injectable so this is testable.
export function monthProgress(endDate, now = new Date()) {
  const isCurrentMonth =
    endDate.getUTCFullYear() === now.getUTCFullYear() && endDate.getUTCMonth() === now.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();

  return {
    partialLastMonth: isCurrentMonth,
    // 1 for a month that is over, otherwise the fraction elapsed.
    elapsedFraction: isCurrentMonth ? now.getUTCDate() / daysInMonth : 1,
  };
}

// Cost and margin for any revenue query that groups rows and LEFT JOINs the
// unitCostCte() output. Kept here because the leaderboard, the customer table
// and the CSV export must all answer the same way about the same person.
//
// A line whose item has no priced receipt cannot be costed. Its revenue is
// summed separately and dropped from the margin denominator, rather than
// counted as pure profit - the same rule the monthly profit chart uses.
export function marginAggregates(caps, osi = 'osi', item = 'i', uc = 'uc') {
  const revenue = netRevenueExpr(caps, osi, item);
  const units = netUnitsExpr(caps, osi, item);
  return `COALESCE(SUM(${revenue}) FILTER (WHERE ${uc}.cost_per_unit IS NULL), 0)::numeric(14,2) AS uncosted_revenue,
          COALESCE(SUM(${units} * ${uc}.cost_per_unit) FILTER (WHERE ${uc}.cost_per_unit IS NOT NULL), 0)::numeric(14,2) AS cost`;
}

// Gross profit and margin % from the columns marginAggregates() produced.
// Postgres cannot see an alias from the same SELECT, so this only goes in an
// outer query that reads them as plain columns.
//
// margin_pct is NULL, not 0, when nothing costable sold: no denominator means
// no answer, and a zero would rank an unknown below a genuine loss.
export function marginColumns(revenue = 'revenue', uncosted = 'uncosted_revenue', cost = 'cost') {
  const costed = `(${revenue} - ${uncosted})`;
  const profit = `(${revenue} - ${uncosted} - ${cost})`;
  return `${profit}::numeric(14,2) AS gross_profit,
          (CASE WHEN ${costed} > 0 THEN ROUND((${profit} / ${costed}) * 100, 1) ELSE NULL END)::numeric(6,1) AS margin_pct`;
}

// How long an item may sit in stock without a dispatch before it counts as dead.
export const IDLE_STOCK_DAYS = 60;

// When an item last did anything: its last real dispatch, or if it has never
// sold, the day it first arrived. Measuring from arrival is the point. "No
// dispatch in 60 days" alone counts last week's delivery as dead stock, and a
// salesperson told to push stock that landed ten days ago stops trusting the list.
//
// `lts`: the alias of a lastTallySaleCte() row joined on the item, so a sale
// billed only in Tally out of the app's own godowns (a self-pickup) counts too.
export function idleSinceExpr(caps, item = 'i', lts = null) {
  const lastDispatch = `(SELECT MAX(idle_s.dispatch_date)
       FROM stock_outbound_shipment_items idle_osi
       JOIN stock_outbound_shipments idle_s ON idle_s.id = idle_osi.outbound_shipment_id
      WHERE idle_osi.item_id = ${item}.id
        AND ${shippedFilter('idle_s')})`;
  return `COALESCE(
    ${lts ? `GREATEST(${lastDispatch}, ${lts}.last_day)` : lastDispatch},
    (SELECT MIN(idle_in.arrival_date)
       FROM stock_inbound_shipment_items idle_isi
       JOIN stock_inbound_shipments idle_in ON idle_in.id = idle_isi.inbound_shipment_id
      WHERE idle_isi.item_id = ${item}.id
        AND idle_in.approval_status = 'approved'),
    ${item}.created_at
  )`;
}

// Active, in stock, and idle for IDLE_STOCK_DAYS. Shared by the admin dead stock
// total and the salesperson's "sell these first" list, so the list a salesperson
// works through adds up to the figure the owner sees.
//
// `since` (a SQL date expression, e.g. '$1::date') replaces the 60 days with
// "nothing since then": the analytics page passes its range start, so dead
// stock means "did not move in the window on screen".
export function idleStockWhere(caps, item = 'i', since = null, lts = null) {
  const cutoff = since ? `${since}` : `NOW() - INTERVAL '${IDLE_STOCK_DAYS} days'`;
  return `(${item}.is_active = TRUE
    AND ${availableQtyExpr(caps, item)} > 0
    AND ${idleSinceExpr(caps, item, lts)} < ${cutoff})`;
}

// Each app product's last Tally sale out of a godown the app holds stock for
// (join it as \`lts\` ON lts.item_id = i.id, then pass 'lts' to idleSinceExpr).
// Grouped by Tally's own names before the links are joined: Postgres expects the
// godown join to match a handful of lines, not nearly all, and picks a slow plan.
export function lastTallySaleCte(name = 'last_tally_sale') {
  return `${name} AS (
    SELECT k.target_id AS item_id, MAX(s.last_day) AS last_day
      FROM (SELECT l.tally_item, l.godown, MAX(v.voucher_date) AS last_day
              FROM tally_voucher_lines l
              JOIN tally_vouchers v ON v.id = l.voucher_id
             WHERE v.kind = 'sale' AND NOT v.is_cancelled AND v.deleted_in_tally_at IS NULL
             GROUP BY l.tally_item, l.godown) s
      JOIN tally_links k ON k.kind = 'item' AND k.tally_name = s.tally_item
      JOIN tally_links g ON g.kind = 'godown' AND g.tally_name = s.godown AND g.meta->>'role' = 'stock' AND g.target_id IS NOT NULL
     GROUP BY k.target_id
  )`;
}

// For the whole product list at once (one row per item, LEFT JOIN both on item_id):
// `bought`: the latest purchase line that has each detail. purchase_gst is the
//   same rule as PURCHASE_GST_SQL (lib/gst-invoice.mjs), which looks up one item.
// `held`: { godown id: [boxes, loose pieces, broken boxes, broken pieces, sqft] } (atGodown, lib/location-stock.mjs).
export const itemLookupCtes = `bought AS (
    SELECT isi.item_id,
           (ARRAY_AGG(isi.slab_size_label ORDER BY isi.id DESC) FILTER (WHERE isi.slab_size_label IS NOT NULL))[1] AS last_slab_size_label,
           (ARRAY_AGG(isi.hsn_code ORDER BY isi.id DESC) FILTER (WHERE isi.hsn_code IS NOT NULL))[1] AS hsn_code,
           (ARRAY_AGG(isi.cost_per_sqm ORDER BY isi.id DESC) FILTER (WHERE isi.cost_per_sqm IS NOT NULL))[1] AS cost_per_sqm,
           (ARRAY_AGG(s.gst_percent ORDER BY isi.id DESC) FILTER (WHERE s.gst_percent > 0))[1] AS purchase_gst
      FROM stock_inbound_shipment_items isi
      JOIN stock_inbound_shipments s ON s.id = isi.inbound_shipment_id
     GROUP BY isi.item_id
  ), held AS (
    SELECT ls.item_id,
           json_object_agg(ls.location_id, json_build_array(ls.whole_qty, ls.piece_remainder, ls.broken_qty, ls.broken_piece_remainder, ls.sqft)) AS by_location
      FROM stock_location_stock ls
     GROUP BY ls.item_id
  )`;

// Freight keyed more than once for the same truck on the same day.
//
// Both fragments go in a query grouping trips by truck-day, where `freight` is
// one trip's total charge. The earlier rule asked whether every trip in the
// group carried the same figure (COUNT(DISTINCT freight) = 1), which went
// silent the moment one invoice on the lorry had a different charge - so
// UP 83 BT 5196 carrying Rs 38,665 five times over alongside one Rs 14,275
// reported nothing at all. Comparing the counts instead catches a figure
// repeated inside a mixed group, and matches the old answer on a uniform one.
export function freightRepeatFlagExpr(freight = 'freight') {
  return `(COUNT(*) > COUNT(DISTINCT ${freight}) AND MAX(${freight}) > 0)`;
}

// What the repeats cost: everything booked, less one of each distinct figure.
//
// NULL rather than 0 when nothing repeats, so a row with no duplicate sorts
// last and the UI can tell "no repeat" from "a repeat worth nothing".
//
// ponytail: two genuinely separate deliveries by one truck on one day that cost
// exactly the same rupee amount read as a repeat here. Naming that in the tab's
// note is cheaper than a rule that could tell them apart, and erring toward
// flagging is the right direction for money already on the books.
export function freightRepeatedAmountExpr(freight = 'freight') {
  return `NULLIF(SUM(${freight}) - SUM(DISTINCT ${freight}), 0)`;
}
