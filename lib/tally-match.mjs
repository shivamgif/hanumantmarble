// Proposes which Tally sale each existing app dispatch belongs to (Phase 1,
// back-links). Nothing is linked here: a person confirms every proposal.
import { normaliseBillNo } from './gst-returns.mjs';
import { nameDistance } from './stock-duplicate-items.mjs';

const WINDOW_DAYS = 7;
const LATE_DAYS = 31;
const day = (iso) => Date.parse(`${iso}T00:00:00Z`) / 864e5;
const fyOf = (iso) => {
  const [y, m] = String(iso).split('-').map(Number);
  return m >= 4 ? y : y - 1;
};

/**
 * dispatches: [{ id, invoiceNumber, date }]  — app dispatches with no Tally link yet
 * vouchers:   [{ id, kind, number, date }]   — stored Tally vouchers; only sales are used
 *
 * The Tally number typed at dispatch is compared after normaliseBillNo, which
 * keeps the series prefix (BHM/12 → BHM12, plain 12 → 12), so series never mix.
 * The dates must be within 7 days and in the same financial year (numbering
 * restarts each year). Returns { exact: [{dispatchId, voucherId}],
 * choose: [{dispatchId, voucherIds}], suggest: [{dispatchId, voucherIds, why}],
 * none: [dispatchId] }.
 *
 * suggest is only for dispatches with no exact fit, from the slips found on
 * prod (12-09): the branch prefix left off or wrong ('297' for BHM/297,
 * why 'prefix'), or the right number loaded 8-31 days after the invoice
 * (why 'late'). A person confirms each; nothing links on its own.
 */
export function matchDispatches(dispatches, vouchers) {
  const byNumber = new Map();
  const byDigits = new Map();
  const add = (map, key, v) => { if (!map.has(key)) map.set(key, []); map.get(key).push(v); };
  for (const v of vouchers) {
    if (v.kind !== 'sale' || !v.number || !v.date) continue;
    const key = normaliseBillNo(v.number);
    add(byNumber, key, v);
    add(byDigits, key.replace(/\D/g, ''), v);
  }
  const out = { exact: [], choose: [], suggest: [], none: [] };
  for (const d of dispatches) {
    const key = normaliseBillNo(d.invoiceNumber);
    if (!key || !d.date) { out.none.push(d.id); continue; }
    const sameYear = (v) => fyOf(v.date) === fyOf(d.date);
    const gap = (v) => day(d.date) - day(v.date); // days from invoice to dispatch
    const found = (byNumber.get(key) || []).filter((v) => sameYear(v) && Math.abs(gap(v)) <= WINDOW_DAYS);
    if (found.length === 1) { out.exact.push({ dispatchId: d.id, voucherId: found[0].id }); continue; }
    if (found.length) { out.choose.push({ dispatchId: d.id, voucherIds: found.map((v) => v.id) }); continue; }
    const digits = key.replace(/\D/g, '');
    const prefix = (digits ? byDigits.get(digits) || [] : [])
      .filter((v) => normaliseBillNo(v.number) !== key && sameYear(v) && Math.abs(gap(v)) <= WINDOW_DAYS);
    const late = (byNumber.get(key) || []).filter((v) => sameYear(v) && gap(v) > WINDOW_DAYS && gap(v) <= LATE_DAYS);
    if (prefix.length) out.suggest.push({ dispatchId: d.id, voucherIds: prefix.map((v) => v.id), why: 'prefix' });
    else if (late.length) out.suggest.push({ dispatchId: d.id, voucherIds: late.map((v) => v.id), why: 'late' });
    else out.none.push(d.id);
  }
  return out;
}

// Words too common to tell two buyers apart.
const COMMON = new Set(('AND THE JI SHRI SRI MR MRS SMT DR MS KUMAR KUMARI SINGH DEVI LAL PRASAD CHAND NATH '
  + 'PVT PRIVATE LTD LIMITED CO COMPANY LLP ENTERPRISE ENTERPRISES TRADER TRADERS TRADING CONSTRUCTION CONSTRUCTIONS '
  + 'INFRA INFRATECH BUILDER BUILDERS DEVELOPER DEVELOPERS ASSOCIATES SONS GROUP SERVICES SOLUTIONS INDUSTRIES '
  + 'AGENCY AGENCIES STORE STORES HOUSE CENTRE CENTER PROJECTS').split(' '));
const letters = (value) => String(value || '').toUpperCase().replace(/&/g, ' AND ').replace(/\bM\s*\/\s*S\b/g, ' ')
  .replace(/[^A-Z0-9]+/g, ' ').trim();
const LEGAL = new Set(['THE', 'PVT', 'PRIVATE', 'LTD', 'LIMITED', 'LLP']);
// Consonant skeleton: spelling variants of one name share it (-EE-/-I-, -OU-/-AU-).
const skeleton = (w) => (w[0] + w.slice(1).replace(/[AEIOUY]/g, '')).replace(/(.)\1+/g, '$1');
const sameWord = (a, b) => a === b
  || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)))
  || (skeleton(a).length >= 3 && skeleton(a) === skeleton(b))
  || (a[0] === b[0] && Math.min(a.length, b.length) >= 7 && nameDistance(a, b) <= 1);

/**
 * Does the app dispatch's customer look like the Tally sale's party (the whole
 * ledger, locality included)? True when a distinctive word agrees (spelling
 * variants allowed), or the whole name does with spaces and dots dropped
 * (initials: "P Q R" = "P.Q.R.", "A N Verma" = "A.N.VERMA  SECTOR 5").
 * A hint for which links need a look, never a link.
 * ponytail: word overlap, not a real name matcher; a shared surname passes.
 */
export function namesAgree(appName, tallyParty) {
  const app = letters(appName);
  const tally = letters(tallyParty);
  if (!app || !tally) return false;
  const appWords = app.split(' ').filter((w) => w.length >= 3 && !COMMON.has(w));
  const tallyWords = tally.split(' ').filter((w) => w.length >= 3 && !COMMON.has(w));
  if (appWords.some((a) => tallyWords.some((t) => sameWord(a, t)))) return true;
  // Whole name, spaces and legal suffixes dropped: initials, and slips inside a name.
  const compact = (v) => v.split(' ').filter((w) => !LEGAL.has(w)).join('');
  const a = compact(app);
  const t = compact(tally);
  if (a.length >= 3 && (a.length >= 5 ? t.includes(a) : t.startsWith(a))) return true;
  const slips = a.length >= 10 ? 2 : a.length >= 6 ? 1 : 0;
  return slips > 0 && [-1, 0, 1].some((d) => nameDistance(a, t.slice(0, a.length + d)) <= slips);
}
