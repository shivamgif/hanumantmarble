// Tally invoices as "To load" dispatches (Phase 4A). Pure; tested by
// lib/tally-drafts.test.mjs. The database side is lib/tally-drafts.js.
//
// Rows are in the dispatch form's shape (itemId, itemCategory, sellUnit,
// loadedWholeQty | qtyBags | qtySqft, loadedBrokenQty, fromBroken, ratePerUnit),
// the same shape shipmentLines (lib/delivery.mjs) gives saved dispatch lines.
import { lineQty } from './gst-invoice.mjs';

const round3 = (n) => Math.round(n * 1000) / 1000;
const paise = (n) => Math.round((Number(n) || 0) * 100);
const PIECES = /^(pcs?|pieces?|nos?)$/i;

export const categoryOf = (unitOfMeasure) => (unitOfMeasure === 'bag' ? 'bag' : unitOfMeasure === 'sqft' ? 'stone' : 'tile');

// A row's quantities by what they take from: whole goods, or broken tiles.
const keyOf = (row, broken) => `${Number(row.itemId)}|${row.sellUnit === 'piece'}|${broken}`;
function parts(row) {
  const out = [];
  const whole = lineQty(row);
  if (whole > 0) out.push({ key: keyOf(row, false), qty: whole });
  const broken = row.itemCategory === 'tile' ? Number(row.loadedBrokenQty) || 0 : 0;
  if (broken > 0) out.push({ key: keyOf(row, true), qty: broken });
  return out;
}

function withQty(row, qty, broken) {
  if (row.itemCategory === 'stone') return { ...row, qtySqft: qty };
  if (row.itemCategory === 'bag') return { ...row, qtyBags: qty };
  return broken ? { ...row, loadedWholeQty: 0, loadedBrokenQty: qty, fromBroken: true } : { ...row, loadedWholeQty: qty, loadedBrokenQty: 0 };
}

/** One Tally line of a linked item as a dispatch row; null when the app can't hold that quantity. */
export function loadRow({ itemId, unitOfMeasure, unit, qty, rate }, { broken = false } = {}) {
  const category = categoryOf(unitOfMeasure);
  const n = round3(Number(qty) || 0);
  if (!(n > 0)) return null;
  // Boxes, pieces and bags are counted whole; only stone takes a fraction.
  if (category !== 'stone' && !Number.isInteger(n)) return null;
  const sellUnit = category === 'bag' ? 'bag' : category === 'stone' ? 'sqft' : PIECES.test(String(unit || '').trim()) ? 'piece' : 'box';
  const row = { itemId: Number(itemId), itemCategory: category, sellUnit, loadedWholeQty: 0, loadedBrokenQty: 0, qtyBags: 0, qtySqft: 0, fromBroken: false, ratePerUnit: paise(rate) / 100 };
  // Only tiles have a broken stock in the app; broken bags or stone leave as they are.
  return withQty(row, n, broken && category === 'tile');
}

/**
 * A Tally sale's lines as To load rows, per godown that loads in the app.
 *
 * lines: [{ tallyItem, qty, unit, rate, locationId, role, itemId, unitOfMeasure }]
 *   role is the godown link's ('stock' | 'broken' | 'display'), itemId null when
 *   the Tally item has no app product yet.
 * loading: Set of location ids whose trucks load in the app.
 *
 * Breakage lines are broken tiles from the godown the invoice's other lines
 * load at. Returns Map(locationId → { rows, waiting: [Tally item names] }); a
 * godown with waiting items gets no To load item until they are linked.
 */
export function tallyLoadLines(lines, loading) {
  const at = (line) => (line.role === 'stock' && loading.has(Number(line.locationId)) ? Number(line.locationId) : null);
  // ponytail: Breakage goes with the first loading godown on the invoice; an invoice loading at two is rare.
  const brokenHome = lines.map(at).find((id) => id != null) ?? null;
  const out = new Map();
  for (const line of lines) {
    const broken = line.role === 'broken';
    const loc = broken ? brokenHome : at(line);
    if (loc == null) continue;
    if (!out.has(loc)) out.set(loc, { rows: [], waiting: [] });
    const group = out.get(loc);
    const row = line.itemId ? loadRow(line, { broken }) : null;
    if (!row) { group.waiting.push(line.tallyItem); continue; }
    const same = group.rows.find((r) => parts(r)[0].key === parts(row)[0].key && paise(r.ratePerUnit) === paise(row.ratePerUnit));
    if (same) Object.assign(same, withQty(same, round3(parts(same)[0].qty + parts(row)[0].qty), broken && row.itemCategory === 'tile'));
    else group.rows.push(row);
  }
  return out;
}

/** What is still to load: the billed rows less what live dispatches carried. */
export function tallyLeft(billed, sent = []) {
  const gone = new Map();
  for (const row of sent) for (const p of parts(row)) gone.set(p.key, round3((gone.get(p.key) || 0) + p.qty));
  const left = [];
  for (const row of billed) {
    const [p] = parts(row);
    if (!p) continue;
    const taken = Math.min(p.qty, gone.get(p.key) || 0);
    gone.set(p.key, round3((gone.get(p.key) || 0) - taken));
    const qty = round3(p.qty - taken);
    if (qty > 0) left.push(withQty(row, qty, p.key.endsWith('|true')));
  }
  return left;
}

/** A truck may take part of what is left: the same goods, no more of them, at the billed rates. */
export function fitsTally(left, items) {
  if (!items?.length) return false;
  const room = new Map();
  const rates = new Map();
  for (const row of left) {
    for (const p of parts(row)) {
      room.set(p.key, round3((room.get(p.key) || 0) + p.qty));
      rates.set(p.key, new Set([...(rates.get(p.key) || []), paise(row.ratePerUnit)]));
    }
  }
  return items.every((row) => {
    const ps = parts(row);
    return ps.length > 0 && ps.every((p) => {
      const after = round3((room.get(p.key) ?? -1) - p.qty);
      room.set(p.key, after);
      return after >= 0 && rates.get(p.key).has(paise(row.ratePerUnit));
    });
  });
}

const signature = (rows) => rows.flatMap((r) => parts(r).map((p) => `${p.key}|${p.qty}|${paise(r.ratePerUnit)}`)).sort().join(';');
export const sameRows = (a, b) => signature(a) === signature(b);

/**
 * What to do with one Tally sale's To load items.
 *
 * eligible: the sale is to load (switched on, dated on or after the start day,
 *   not held, deleted or cancelled in Tally, its lines in).
 * byLocation: tallyLoadLines' result.
 * dispatches: [{ id, locationId, approvalStatus, status, rows }] linked to the sale.
 * typedByHand: an unlinked dispatch already carries this Tally number: no new item.
 *
 * Per godown the open item always holds exactly what is left: made when
 * missing, rebuilt when Tally or a dispatch changed it, removed when nothing
 * is left. One a manager closed stays closed.
 * Returns [{ action: 'create' | 'rebuild' | 'remove', locationId, draftId?, rows? }].
 */
export function draftPlan({ eligible, byLocation, dispatches = [], typedByHand = false }) {
  const plan = [];
  const locations = new Set([...byLocation.keys(), ...dispatches.filter((d) => d.approvalStatus === 'draft' && d.status === 'draft').map((d) => d.locationId)]);
  for (const loc of locations) {
    const here = dispatches.filter((d) => d.locationId === loc);
    const open = here.find((d) => d.approvalStatus === 'draft' && d.status === 'draft');
    const closed = here.some((d) => d.approvalStatus === 'draft' && d.status !== 'draft');
    const live = here.filter((d) => !['draft', 'rejected'].includes(d.approvalStatus) && d.status !== 'cancelled');
    const group = byLocation.get(loc);
    const want = eligible && !closed && group && !group.waiting.length && !(typedByHand && !open && !live.length)
      ? tallyLeft(group.rows, live.flatMap((d) => d.rows))
      : [];
    if (!want.length) { if (open) plan.push({ action: 'remove', locationId: loc, draftId: open.id }); continue; }
    if (!open) plan.push({ action: 'create', locationId: loc, rows: want });
    else if (!sameRows(open.rows, want)) plan.push({ action: 'rebuild', locationId: loc, draftId: open.id, rows: want });
  }
  return plan;
}

/** Totals by unit for a summary line ("30 box + 10 bag"): box, piece, bag, sqft, broken. */
export function unitTotals(rows) {
  const totals = { box: 0, piece: 0, bag: 0, sqft: 0, broken: 0 };
  for (const row of rows) {
    for (const p of parts(row)) {
      const unit = p.key.endsWith('|true') ? 'broken'
        : row.itemCategory === 'bag' ? 'bag' : row.itemCategory === 'stone' ? 'sqft' : row.sellUnit === 'piece' ? 'piece' : 'box';
      totals[unit] = round3(totals[unit] + p.qty);
    }
  }
  return totals;
}

// ---- Phase 4B: godowns that follow Tally ----

const liveDispatch = (d) => !['draft', 'rejected'].includes(d.approvalStatus) && d.status !== 'cancelled';

/**
 * What one Tally sale takes out of each godown that follows Tally.
 *
 * eligible: the sale counts (not held, deleted or cancelled; its lines in).
 * byLocation: tallyLoadLines over every handled godown (loading ∪ following on its date).
 * following: Set of location ids following Tally on the sale's date.
 * dispatches: [{ id, locationId, approvalStatus, status, createdBy, rows }] linked to the sale.
 *
 * Per following godown, once: nothing when already issued (a later Tally edit
 * is a person's call: "Changed in Tally after loading"); wait while a line has
 * no app product; else what Tally billed there, less what dispatches typed by
 * hand already carried of it (one at this godown, or a truck elsewhere that
 * took more than its own godown's part).
 * → [{ action: 'issue', locationId, rows } | { action: 'wait', locationId, waiting }]
 */
export function issuePlan({ eligible, byLocation, following, dispatches = [] }) {
  if (!eligible) return [];
  const plan = [];
  for (const [loc, group] of byLocation) {
    if (!following.has(loc)) continue;
    if (dispatches.some((d) => d.locationId === loc && d.createdBy === 'tally-issue' && d.status !== 'cancelled')) continue;
    if (group.waiting.length) { plan.push({ action: 'wait', locationId: loc, waiting: group.waiting }); continue; }
    const carried = dispatches.filter((d) => liveDispatch(d) && d.createdBy !== 'tally-issue').flatMap((d) => (d.locationId === loc
      ? d.rows
      : tallyLeft(d.rows, byLocation.get(d.locationId)?.rows ?? [])));
    const rows = tallyLeft(group.rows, carried);
    if (rows.length) plan.push({ action: 'issue', locationId: loc, rows });
  }
  return plan;
}

/**
 * A Tally-entered arrival's saved lines (stock_inbound_shipment_items with the
 * product's unit_of_measure) as rows of one part each, to set against Tally now.
 * Pieces bought singly are saved as "N pieces" in the line's notes.
 */
export function arrivalRows(lines) {
  const rows = [];
  for (const l of lines) {
    const base = { itemId: Number(l.item_id), itemCategory: categoryOf(l.unit_of_measure), sellUnit: 'box', loadedWholeQty: 0, loadedBrokenQty: 0, qtyBags: 0, qtySqft: 0, fromBroken: false, ratePerUnit: paise(l.unit_cost) / 100 };
    const pieces = Number(/^(\d+) pieces$/.exec(l.notes || '')?.[1]);
    if (base.itemCategory === 'stone') rows.push({ ...base, sellUnit: 'sqft', qtySqft: Number(l.received_qty_sqft) || 0 });
    else if (base.itemCategory === 'bag') rows.push({ ...base, sellUnit: 'bag', qtyBags: Number(l.received_whole_qty) || 0 });
    else if (pieces > 0) rows.push({ ...base, sellUnit: 'piece', loadedWholeQty: pieces });
    else {
      rows.push({ ...base, loadedWholeQty: Number(l.received_whole_qty) || 0 });
      rows.push(withQty(base, Number(l.received_broken_qty) || 0, true));
    }
  }
  return rows.filter((r) => parts(r).length);
}

/**
 * Does a Tally bill move stock at a godown that follows Tally?
 * godown: { start: 'YYYY-MM-DD', openingAt } (openingAt: when the Tally read
 * behind its opening started, or null for a counted opening).
 * From a read: when the app stored the bill after the read, whatever its date
 * (a bill stored before is already in Tally's figure; a late entry is not).
 * From a count: when the bill is dated from the start day.
 * ponytail: an edit after the read to a bill stored before it is not applied; Count later and counts catch it.
 */
export function followsBill({ start, openingAt }, { voucherDate, receivedAt }) {
  return openingAt ? new Date(receivedAt) > new Date(openingAt) : voucherDate >= start;
}

/** A Tally edit after issue: what more leaves the godown (out) and what comes back (back). */
export function changeMoves(tallyNow, issued) {
  return { out: tallyLeft(tallyNow, issued), back: tallyLeft(issued, tallyNow) };
}
