/**
 * Splits rows into batches of about `size`, one request each. Rows with the
 * same key are never split across two batches (a product made twice in one
 * batch is made once), so a batch can run over `size` by the length of a run.
 */
export function batchesOf(rows, size, keyOf = null) {
  const out = [];
  let current = [];
  rows.forEach((r, i) => {
    current.push(r);
    const next = rows[i + 1];
    if (current.length >= size && (!next || !keyOf || keyOf(next) !== keyOf(r))) { out.push(current); current = []; }
  });
  if (current.length) out.push(current);
  return out;
}
