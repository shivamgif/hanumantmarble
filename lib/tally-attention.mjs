// What in Tally waits for a person, in words. Pure; tested by
// lib/tally-attention.test.mjs. The database side is lib/tally-attention.js.

/**
 * What holds Tally bills up, one entry per thing to fix.
 * bills: stuckBills' rows; parties: [{ name, bills, since }] with no app customer yet.
 * → [{ kind: 'item' | 'qty' | 'party', name, bills, since }], the most bills first.
 */
export function stuckThings(bills, parties = []) {
  const things = new Map();
  const add = (kind, name, since) => {
    const key = `${kind}|${name}`;
    const thing = things.get(key) ?? { kind, name, bills: 0, since };
    thing.bills += 1;
    if (new Date(since) < new Date(thing.since)) thing.since = since;
    things.set(key, thing);
  };
  for (const bill of bills) {
    for (const name of bill.items) add('item', name, bill.since);
    for (const name of bill.part_qty) add('qty', name, bill.since);
  }
  return [...things.values(), ...parties.map((p) => ({ kind: 'party', ...p }))].sort((a, b) => b.bills - a.bills || a.name.localeCompare(b.name));
}

/** Things whose first waiting bill came in after the last alert: each is told once. */
export const newlyStuck = (things, lastAlertAt) => things.filter((t) => !lastAlertAt || new Date(t.since) > new Date(lastAlertAt));

const many = (n, one, more) => (n ? `${n} ${n === 1 ? one : more}` : '');

/** The alert for them, or '' when there is nothing to say. */
export function stuckMessage(things) {
  if (!things.length) return '';
  const n = (kind) => things.filter((t) => t.kind === kind).length;
  const what = [many(n('item'), 'product to link', 'products to link'), many(n('party'), 'customer to link', 'customers to link'), many(n('qty'), 'quantity to fix', 'quantities to fix')].filter(Boolean);
  const names = things.slice(0, 3).map((t) => t.name.replace(/\s+/g, ' ').trim()).join(', ');
  return `Tally bills are waiting: ${what.join(', ')} (${names}${things.length > 3 ? ` and ${things.length - 3} more` : ''}).`;
}
