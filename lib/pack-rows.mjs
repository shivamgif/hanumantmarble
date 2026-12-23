// Thousands of rows with the same ~35 field names are mostly field names: the
// Stock page's product list goes to the browser as one list of names and the
// bare values, about a third of the size.

/** [{ a: 1, b: null }, …] → { keys: ['a', 'b'], rows: [[1, null], …] }. Every row must have the first row's fields. */
export function packRows(list) {
  const keys = Object.keys(list[0] || {});
  return { keys, rows: list.map((row) => keys.map((key) => row[key] ?? null)) };
}

/** Back to a list of objects. A plain list is returned as it is. */
export function unpackRows(packed) {
  if (!packed || Array.isArray(packed)) return packed;
  return packed.rows.map((row) => Object.fromEntries(packed.keys.map((key, i) => [key, row[i]])));
}
