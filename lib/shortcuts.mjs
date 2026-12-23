// Tally's "go back a screen": /stock/invoices/42 → /stock/invoices, ?view=x → its page.
export function parentPath(pathname, search) {
  // Detail screens can have a virtual parent with no page of its own.
  if (/^\/stock\/invoices\/(?:\w+\/)?[^/]+$/.test(pathname)) {
    const from = new URLSearchParams(search).get('from');
    return /^\/stock\/customers\/\d+$/.test(from || '') ? from : '/stock/invoices?back=1';
  }
  if (pathname.startsWith('/stock/accounts/ledger/')) return '/stock/accounts?back=1';
  if (pathname.startsWith('/stock/challan/')) return '/stock?view=dispatches';
  if (pathname.startsWith('/stock/customers/')) return '/stock';
  if (search && search !== '?') return pathname;
  if (pathname === '/stock') return null;
  return pathname.slice(0, pathname.lastIndexOf('/')) || '/stock';
}

// 'F8' / 'Alt+F8' as written on a command, against a keydown.
export function matchesKey(spec, event) {
  if (!spec) return false;
  const alt = spec.startsWith('Alt+');
  return event.key === (alt ? spec.slice(4) : spec) && event.altKey === alt && !event.ctrlKey && !event.metaKey;
}

// A key pressed on its own: no Ctrl, ⌘ or Alt. Shift is allowed, since on some
// layouts '/' and '?' need it.
export function isBareKey(event) {
  return !event.ctrlKey && !event.metaKey && !event.altKey;
}

// 1-9 pick the page's first nine tabs. Returns the tab's index, or -1.
export function tabIndexFor(event) {
  if (!isBareKey(event) || event.shiftKey) return -1;
  return /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1;
}

// N: the voucher the page you are on is about, as a COMMANDS id, or null where
// there is no obvious one (then N opens the New menu).
export function newCommandFor(pathname, search) {
  if (/^\/stock\/invoices(\/|$)/.test(pathname)) return 'new-estimate';
  if (pathname !== '/stock') return null;
  const view = new URLSearchParams(search).get('view') || 'dispatches';
  return { dispatches: 'new-dispatch', purchases: 'new-purchase' }[view] || null;
}

// Open a "new" form. On its own page only the query changes, which Next picks up
// from the history at once; router.push would first go back to the server.
export function openNew(router, href) {
  if (href.split('?')[0] === window.location.pathname) window.history.pushState(null, '', href);
  else router.push(href);
}
