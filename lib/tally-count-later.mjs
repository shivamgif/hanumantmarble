// Tally's negative balances, kept to be counted later (Settings → Tally →
// Count later). Pure. Tally lets a godown go below zero when a product was
// renamed by the company (the old name goes negative), sold from the showroom
// display, or invoiced from another godown than the one it left.

/**
 * lines: [{ item, godown, qty, unit }] from one stock read (Tally's names).
 * godowns: Map(Tally godown → { locationId, role }); items: Map(Tally item → app item id).
 * → the negative lines, each with its app item and godown, and a hint at why:
 *   'renamed'      another Tally name of the same app product is positive at that godown;
 *   'display'      the showroom display holds it;
 *   'other_godown' another godown holds it;
 *   null           none of these.
 */
export function countLaterRows(lines, { godowns, items }) {
  const role = (g) => godowns.get(g)?.role || null;
  const positive = lines.filter((l) => l.qty > 0);
  return lines.filter((l) => l.qty < 0).map((l) => {
    const itemId = items.get(l.item) ?? null;
    const renamed = itemId != null && positive.some((p) => p.godown === l.godown && p.item !== l.item && items.get(p.item) === itemId);
    const display = !renamed && positive.some((p) => p.item === l.item && role(p.godown) === 'display');
    const other = !renamed && !display && positive.some((p) => p.item === l.item && p.godown !== l.godown);
    return {
      item: l.item, godown: l.godown, qty: l.qty, unit: l.unit || null,
      itemId, locationId: godowns.get(l.godown)?.locationId ?? null,
      hint: renamed ? 'renamed' : display ? 'display' : other ? 'other_godown' : null,
    };
  });
}
