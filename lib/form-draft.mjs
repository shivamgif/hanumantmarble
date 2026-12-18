// Unsaved form entries kept on this device, so a closed form, a reload or a
// phone killing the app loses nothing. Pure: hooks/useFormDraft.js reads and
// writes them. Tested by lib/form-draft.test.mjs.

export const DRAFT_PREFIX = 'stock-draft:';
const MAX_AGE = 24 * 60 * 60 * 1000;

// Never written to the device: an ID number, and the truck trip a purchase was
// matched to (it can change before the form is reopened, and is asked again).
const NOT_KEPT = ['advanceIdProof', 'tripId', 'tripChoice'];

export function packDraft(values, now = Date.now()) {
  const kept = Object.fromEntries(Object.entries(values || {}).filter(([key]) => !NOT_KEPT.includes(key)));
  return JSON.stringify({ at: now, values: kept });
}

/** The saved values, or null when there are none, they are over a day old, or unreadable. */
export function unpackDraft(text, now = Date.now()) {
  try {
    const { at, values } = JSON.parse(text);
    return now - at < MAX_AGE && values && typeof values === 'object' ? values : null;
  } catch {
    return null;
  }
}

/** Signing out: the next person on a shared phone finds nothing. */
export function forgetDrafts() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(DRAFT_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: nothing was kept either.
  }
}

/** Keep an existing quote intact, including negotiated prices and partially filled rows. */
export function addEstimateLine(items, line, blank) {
  if (items.some((row) => String(row.itemId) === line.itemId)) return items;
  const last = items.at(-1);
  const empty = last && Object.entries(last).every(([key, value]) => value === blank[key] || value === '');
  return [...(empty ? items.slice(0, -1) : items), line];
}
