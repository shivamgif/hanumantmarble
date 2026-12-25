// What a Tally godown, series or salesman tag most likely is in the app.
// Proposals only: Tally → Names shows them and a person confirms
// (tally_links). Pure; tested by lib/tally-links.test.mjs, its SQL by scripts/check-stock-queries.mjs.

import { nameDistance } from './stock-duplicate-items.mjs';
import { phoneKey } from './stock-customer-match.mjs';
import { namesAgree } from './tally-match.mjs';
import { parseSalesman } from './tally-names.mjs';
import { tidyName } from './tally-display.mjs';

/** For tally_links l: linked by the app itself (lib/tally-auto.js), and by no person since. */
export const AUTO_LINK = "(l.meta ? 'auto' AND l.confirmed_by_user_id IS NULL)";

const unlinked = (column, table, kind) => `(SELECT COUNT(*)::int FROM (
    SELECT ${column} FROM ${table} WHERE ${column} IS NOT NULL
    EXCEPT SELECT tally_name FROM tally_links WHERE kind = '${kind}') x)`;
/** SELECT list: how many names in Tally nobody has linked yet. */
export const UNLINKED_NAMES_SQL = `
  ${unlinked('tally_item', 'tally_voucher_lines', 'item')} AS items,
  ${unlinked('godown', 'tally_voucher_lines', 'godown')} AS godowns,
  ${unlinked('salesman_raw', 'tally_vouchers', 'salesman')} AS salesmen`;

/**
 * Salespeople whose Tally sales this year include products of a division they don't have:
 * dispatches for them would be refused on the division rule (Phase 4 drafts too).
 * Lines are counted per name before the links are joined, or Postgres picks a slow plan.
 */
export const DIVISION_GAPS_SQL = `WITH sold AS MATERIALIZED (
    SELECT v.salesman_raw, l.tally_item, COUNT(*) AS n
      FROM tally_voucher_lines l
      JOIN tally_vouchers v ON v.id = l.voucher_id
     WHERE v.kind = 'sale' AND v.voucher_date >= CURRENT_DATE - 365
     GROUP BY v.salesman_raw, l.tally_item)
  SELECT u.id AS user_id, u.name, d.id AS division_id, d.name AS division, SUM(sold.n)::int AS lines
    FROM sold
    JOIN tally_links s ON s.kind = 'salesman' AND s.tally_name = sold.salesman_raw
    JOIN tally_links k ON k.kind = 'item' AND k.tally_name = sold.tally_item
    JOIN stock_items i ON i.id = k.target_id
    JOIN stock_divisions d ON d.id = i.division_id
    JOIN stock_app_users u ON u.id = s.target_id
   WHERE NOT EXISTS (SELECT 1 FROM stock_user_divisions ud WHERE ud.user_id = u.id AND ud.division_id = d.id)
   GROUP BY u.id, u.name, d.id, d.name ORDER BY lines DESC`;

const key = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// One slip in a long word (Tally "BRINDAVAN" is the godown "VRINDAVAN").
const near = (a, b) => a === b || (Math.min(a.length, b.length) >= 5 && nameDistance(a, b) <= 1);
const STOCK_TYPES = new Set(['warehouse', 'yard']);
const SERIES_WORDS = new Set(['gst', 'sale', 'sales', 'credit', 'note', 'notes', 'debit', 'purchase', 'tax', 'invoice']);
const onlyShowroom = (locations) => {
  const showrooms = locations.filter((l) => l.type === 'showroom');
  return showrooms.length === 1 ? showrooms[0] : null;
};

/**
 * @param name       Tally's godown name, exactly
 * @param locations  [{id, name, type}] active app locations
 * @returns { role: 'stock'|'display'|'broken', targetId?, create? } — create is the
 *          name of a new warehouse to make on confirm.
 */
export function proposeGodown(name, locations) {
  const k = key(name);
  if (/\bbr[ea]*kage\b|\bbroken\b/.test(k)) return { role: 'broken' };
  if (/\bdisplay\b/.test(k)) {
    const showroom = onlyShowroom(locations);
    return showroom ? { role: 'display', targetId: showroom.id } : { role: 'display' };
  }
  const same = locations.find((l) => STOCK_TYPES.has(l.type) && near(key(l.name), k));
  if (same) return { role: 'stock', targetId: same.id };
  // Tally's default godown is the main premises' back store.
  // ponytail: names the store after the only showroom; with several, the person names it.
  if (k === 'main location') {
    const showroom = onlyShowroom(locations);
    return { role: 'stock', create: showroom ? `${showroom.name} Store` : 'Main Store' };
  }
  return { role: 'stock', create: tidyName(name) };
}

/** "GST SALE BRINDAVAN" → ['brindavan']; "Sales" → []. */
const branchWords = (name) => key(name).split(' ').filter((w) => w && !SERIES_WORDS.has(w));

/**
 * The branch a sale or credit-note series bills from.
 * @param type       { name, prefix } — prefix: its vouchers' number prefix ("BHM/")
 * @param types      every series, for "BHM CREDIT NOTE" → the series numbered BHM/…
 * @param locations  [{id, name, type}]
 * @returns a location id, or null when nothing fits
 */
export function proposeSeries(type, types, locations) {
  let words = branchWords(type.name);
  if (!words.length) return onlyShowroom(locations)?.id ?? null;
  const numbered = types.find((t) => t.name !== type.name && t.prefix && words.includes(key(t.prefix)) && branchWords(t.name).length);
  if (numbered) words = branchWords(numbered.name);
  const found = locations.find((l) => key(l.name).split(' ').some((w) => w.length >= 5 && words.some((b) => near(w, b))));
  return found?.id ?? null;
}

/**
 * The app user behind a Tally tag "NAME (PHONE)": the one user with that
 * phone, or failing that the one whose name agrees.
 * @param users [{id, name, phone}] active app users who can sell
 * @returns { targetId, why: 'phone'|'name' } or { targetId: null }
 */
export function proposeSalesman(raw, users) {
  const { name, phone } = parseSalesman(raw);
  const byPhone = phone ? users.filter((u) => phoneKey(u.phone) === phone) : [];
  if (byPhone.length === 1) return { targetId: byPhone[0].id, why: 'phone' };
  const pool = byPhone.length ? byPhone : users;
  const why = byPhone.length ? 'phone' : 'name';
  // The same name first: namesAgree passes on one shared word ("Tarun").
  for (const agree of [(u) => key(u.name) === key(name), (u) => namesAgree(u.name, name)]) {
    const found = pool.filter(agree);
    if (found.length === 1) return { targetId: found[0].id, why };
    if (found.length > 1) break;
  }
  return { targetId: null };
}
