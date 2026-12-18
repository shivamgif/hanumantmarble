// A list that comes back as it was left: its filters, page and scroll are kept
// for the tab (sessionStorage), and a Back link asks for them with ?back=1. The
// sidebar's plain link still opens the list fresh.
const keyOf = (path) => `list:${path}`;

export const backTo = (path) => `${path}?back=1`;

/** Back to the page that opened this one (?from=/stock/customers/5), else the list as it was left. */
export function backFrom(searchParams, path) {
  const from = searchParams.get('from') || '';
  return from.startsWith('/stock/') ? from : backTo(path);
}

/** What was saved, when this visit is a return; else {}. */
export function savedList(path, searchParams) {
  if (!searchParams.get('back')) return {};
  try { return JSON.parse(sessionStorage.getItem(keyOf(path))) || {}; } catch { return {}; }
}

export function saveList(path, state) {
  try { sessionStorage.setItem(keyOf(path), JSON.stringify({ ...state, scroll: window.scrollY })); } catch { /* storage blocked: Back opens the plain list */ }
}

/** Call before opening a row, so the browser's own Back returns the same way as the link. */
export const markReturn = (path) => window.history.replaceState(null, '', backTo(path));
