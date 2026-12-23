'use client';

import { Flower } from '@/components/ui/flower';
import { CompanyMark } from '@/components/ui/brand-mark';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { startTransition, useContext, useEffect, useOptimistic, useRef, useState, useCallback } from 'react';
import { flushSync } from 'react-dom';
import {
  Bell, Languages, MoonStar, SunMedium, LogOut, Search,
  PackageCheck, Truck, Boxes, FileText, Users, BarChart2,
  Home, PlusCircle, ArrowRight, X, Receipt, Clock, CalendarOff,
  Check, CheckCheck, Plug, Plus, MoreHorizontal, BookOpen, Settings,
} from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { canSell, getRoleFlags } from '@/lib/stock-roles.mjs';
import { StockSessionContext } from '@/lib/auth-client';
import { useLanguage } from '@/contexts/LanguageContext';
import { NavBadge } from '@/components/stock/layout/StockSidebar';
import { TENANT_COOKIE } from '@/lib/tenant-cookie';
import { switchTheme } from '@/components/ui/motion';
import { openNew } from '@/lib/shortcuts.mjs';
import { GlassBar, GlassLayer, GlassLens } from '@/components/liquid-glass';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { tr } from '@/lib/translations';

// ─── Command catalogue ────────────────────────────────────────────────────────
// `show` hides a command the viewer's role cannot use; it mirrors the nav
// gating in app/stock/layout.js.
const isApprover = (flags, role) => role === 'admin' || role === 'manager';
const canWrite = (flags) => !flags.isReadOnly;
const canInvoice = (flags, role) => !['read_only_admin', 'stock_maintainer'].includes(role);

// The keys of 'F8' / 'Alt+F8', as shown on <kbd>s.
export function keyLabels(spec, isApple) {
  return spec.split('+').map((k) => (k === 'Alt' && isApple ? '⌥' : k));
}

// `shortcut`: Tally's voucher keys, handled in hooks/useStockShortcuts.js.
export const COMMANDS = [
  { id: 'dashboard', label: 'Stock', description: 'Dispatches, purchases and current stock', icon: Home,
    keywords: ['home', 'dashboard', 'main', 'overview'], href: '/stock' },
  { id: 'new-purchase', label: 'New purchase', description: 'Log a new inbound shipment', icon: PlusCircle,
    keywords: ['new purchase', 'new arrival', 'np', 'purchase', 'buy', 'inbound', 'arrival'],
    href: '/stock?view=purchases&new=purchase', show: canWrite, shortcut: 'F9' },
  { id: 'new-dispatch', label: 'New dispatch', description: 'Create a new outbound dispatch', icon: Truck,
    keywords: ['new dispatch', 'nd', 'dispatch', 'outbound', 'sell', 'send'],
    href: '/stock?view=dispatches&new=dispatch', show: canWrite, shortcut: 'Alt+F8' },
  { id: 'new-estimate', label: 'New estimate', description: 'Raise a sales estimate', icon: Receipt,
    keywords: ['new estimate', 'ne', 'estimate', 'quote', 'quotation', 'bill'],
    href: '/stock/invoices?new=estimate', show: canInvoice, shortcut: 'F8' },
  { id: 'dispatches', label: 'Dispatches', description: 'View all outbound dispatches', icon: Truck,
    keywords: ['dispatches', 'outbound', 'dispatch list'], href: '/stock?view=dispatches' },
  { id: 'purchases', label: 'Purchases', description: 'View all inbound shipments', icon: PackageCheck,
    keywords: ['purchases', 'arrivals', 'inbound', 'purchase list'], href: '/stock?view=purchases' },
  { id: 'inventory', label: 'Inventory', description: 'Browse current stock levels', icon: Boxes,
    keywords: ['inventory', 'items', 'stock', 'catalog', 'tiles'], href: '/stock?view=items' },
  { id: 'invoices', label: 'Invoices', description: 'Estimates, tax invoices and e-invoices', icon: FileText,
    keywords: ['invoices', 'estimates', 'gst', 'tax invoice', 'irn', 'e-invoice', 'eway'],
    href: '/stock/invoices', show: canInvoice },
  { id: 'attendance', label: 'Attendance', description: 'Punch in/out and timesheets', icon: Clock,
    keywords: ['attendance', 'punch', 'timesheet', 'payroll'], href: '/stock/attendance' },
  { id: 'leave', label: 'Leave', description: 'Apply for or review leave', icon: CalendarOff,
    keywords: ['leave', 'holiday', 'off'], href: '/stock/attendance?view=leave' },
  { id: 'accounts', label: 'Accounts', description: 'Day book, ledgers, GST and reports', icon: BookOpen,
    keywords: ['accounts', 'ledger', 'voucher', 'gst'], href: '/stock/accounts', show: (flags) => flags.canViewAllAnalytics },
  { id: 'settings', label: 'Settings', description: 'Company, branches and units', icon: Settings,
    keywords: ['settings', 'company', 'branch', 'units'], href: '/stock/settings', show: isApprover },
  { id: 'approvals', label: 'Approvals', description: 'Review purchases and dispatches', icon: CheckCheck,
    keywords: ['approve', 'pending', 'review'], href: '/stock/admin?focus=approvals', show: isApprover },
  { id: 'changes', label: 'Changes', description: 'Review pending change requests', icon: CheckCheck,
    keywords: ['changes', 'change request', 'pending', 'review'],
    href: '/stock/admin?focus=change-requests', show: isApprover },
  { id: 'admin', label: 'Admin Hub', description: 'Approvals, freight and duplicates', icon: Users,
    keywords: ['admin', 'users', 'management'], href: '/stock/admin', show: isApprover },
  { id: 'tally', label: 'Tally', description: 'Tally connection, links and bills to review', icon: Plug,
    keywords: ['tally', 'sync', 'link', 'connection', 'godown'], href: '/stock/tally', show: isApprover },
  { id: 'analytics', label: 'Analytics', description: 'Sales and stock analytics', icon: BarChart2,
    keywords: ['analytics', 'reports', 'charts', 'data', 'stats'], href: '/stock/analytics',
    show: (flags, role) => flags.canViewAllAnalytics || role === 'salesperson' },
];

const QUICK_ACTION_IDS = ['new-estimate', 'new-dispatch', 'new-purchase'];
const QUICK_ACTIONS_EN = { 'new-estimate': 'Estimate', 'new-dispatch': 'Dispatch', 'new-purchase': 'Purchase' };
const QUICK_ACTIONS_HI = { 'new-estimate': 'एस्टिमेट', 'new-dispatch': 'डिस्पैच', 'new-purchase': 'खरीद' };

const DEFAULT_COMMAND_IDS = ['new-dispatch', 'new-purchase', 'new-estimate', 'dispatches', 'purchases', 'inventory', 'invoices'];

function scoreCommand(cmd, query) {
  const q = query.toLowerCase().trim();
  if (!q) return 1;
  const labelLower = cmd.label.toLowerCase();
  const descLower = cmd.description.toLowerCase();
  if (labelLower.startsWith(q)) return 100;
  if (cmd.keywords.some((k) => k === q)) return 90;
  if (labelLower.includes(q)) return 70;
  if (cmd.keywords.some((k) => k.startsWith(q))) return 60;
  if (cmd.keywords.some((k) => k.includes(q))) return 40;
  if (descLower.includes(q)) return 20;
  return 0;
}

const rupees = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

// Live record lookups. Each endpoint already scopes rows to the viewer (a
// salesperson sees their divisions / own invoices); a 403 just yields [].
// → { found, failed }: failed when a lookup broke, so an empty list never reads as "no such record".
async function searchRecords(q, { signal, withInvoices }) {
  const enc = encodeURIComponent(q);
  let failed = false;
  const get = (url, map) => fetch(url, { signal, cache: 'no-store' })
    .then((res) => {
      if (!res.ok && res.status !== 403) throw new Error(String(res.status));
      return res.ok ? res.json() : {};
    })
    .then(map)
    .catch(() => { failed = true; return []; });

  const groups = await Promise.all([
    // 403 for stock staff: no group.
    get(`/api/stock/customers?search=${enc}`, (json) => (json.customers || []).map((row) => ({
      id: `customer-${row.id}`,
      group: 'Customers',
      icon: Users,
      label: row.name,
      description: row.phone,
      href: `/stock/customers/${row.id}`,
    }))),
    get(`/api/stock/dispatches?search=${enc}&pageSize=5`, (json) => (json.dispatches || []).map((row) => ({
      id: `dispatch-${row.id}`,
      group: 'Dispatches',
      icon: Truck,
      label: row.invoice_number || row.shipment_number || `OUT-${row.id}`,
      description: [row.customer_name, row.truck_license_plate].filter(Boolean).join(' · '),
      href: `/stock?view=dispatches&entityType=outbound_shipment&entityId=${row.id}`,
    }))),
    get(`/api/stock/arrivals?search=${enc}&pageSize=5`, (json) => (json.arrivals || []).map((row) => ({
      id: `purchase-${row.id}`,
      group: 'Purchases',
      icon: PackageCheck,
      label: row.invoice_number || row.shipment_number || `INB-${row.id}`,
      description: [row.supplier_name, row.truck_license_plate].filter(Boolean).join(' · '),
      href: `/stock?view=purchases&entityType=inbound_shipment&entityId=${row.id}`,
    }))),
    withInvoices
      ? get(`/api/stock/invoice-list?search=${enc}&pageSize=5`, (json) => (json.invoices || []).map((row) => ({
        // The Invoices page's own list, so a bill that is only in Tally is found too.
        id: `invoice-${row.source}-${row.id}`,
        group: 'Invoices',
        icon: Receipt,
        label: row.invoice_number || row.proforma_number || `Estimate #${row.id}`,
        description: [row.bill_to_name, rupees(row.grand_total), row.source === 'tally' ? 'Tally' : row.status].filter(Boolean).join(' · '),
        href: row.source === 'tally' ? `/stock/invoices/tally/${row.id}` : `/stock/invoices/${row.id}`,
      })))
      : [],
  ]);
  return { found: groups.flat(), failed };
}

// ─── SearchBox ────────────────────────────────────────────────────────────────
// `idSuffix` keeps ids unique when the phone header renders a second box.
function SearchBox({ dashboardSearchRef, placeholder, accessRole, primaryModifierLabel, idSuffix = '', onPick }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [records, setRecords] = useState([]);
  const [searching, setSearching] = useState(false);
  const [incomplete, setIncomplete] = useState(false);
  const containerRef = useRef(null);

  const flags = getRoleFlags(accessRole);
  const commands = COMMANDS.filter((c) => !c.show || c.show(flags, accessRole));
  const withInvoices = canInvoice(flags, accessRole);
  const trimmed = query.trim();

  const commandResults = trimmed
    ? commands.map((c) => ({ ...c, score: scoreCommand(c, trimmed) }))
        .filter((c) => c.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 6)
    : DEFAULT_COMMAND_IDS.map((id) => commands.find((c) => c.id === id)).filter(Boolean);
  const results = [...commandResults.map((c) => ({ ...c, group: trimmed ? 'Commands' : 'Quick actions' })), ...records];

  useEffect(() => {
    if (trimmed.length < 2) {
      setRecords([]);
      setIncomplete(false);
      setSearching(false);
      return undefined;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(async () => {
      const { found, failed } = await searchRecords(trimmed, { signal: controller.signal, withInvoices });
      if (controller.signal.aborted) return;
      setRecords(found);
      setIncomplete(failed);
      setSearching(false);
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [trimmed, withInvoices]);

  const close = useCallback(() => {
    setQuery('');
    setOpen(false);
    setActiveIndex(0);
  }, []);

  const handleSelect = useCallback((item) => {
    router.push(item.href);
    close();
    dashboardSearchRef?.current?.blur();
    onPick?.();
  }, [router, close, dashboardSearchRef, onPick]);

  const handleKeyDown = useCallback((e) => {
    if (e.key === 'Escape') {
      close();
      dashboardSearchRef?.current?.blur();
      return;
    }
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true);
      return;
    }
    if (!results.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (e.key === 'Enter' && results[activeIndex]) {
      e.preventDefault();
      handleSelect(results[activeIndex]);
    }
  }, [open, results, activeIndex, close, dashboardSearchRef, handleSelect]);

  // Close on outside click
  useEffect(() => {
    function onOutside(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  // Keep the highlight on the first row as results change under it.
  useEffect(() => {
    setActiveIndex(0);
  }, [query, records]);

  return (
    <div ref={containerRef} className="relative flex w-full max-w-xl items-center group">
      <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400 group-focus-within:text-slate-700 dark:group-focus-within:text-slate-200 transition-colors" />
      <input
        ref={dashboardSearchRef}
        id={`topbar-search${idSuffix}`}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={`topbar-search-listbox${idSuffix}`}
        autoComplete="off"
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        className="h-9 w-full rounded-full border border-border bg-card/80 pl-10 pr-16 text-sm text-foreground placeholder:text-muted-foreground outline-none transition-[border-color,box-shadow] duration-150 focus:border-slate-400 focus:ring-2 focus:ring-brand-primary/15 dark:focus:border-slate-500"
      />
      {query ? (
        <button
          type="button"
          aria-label={tr('Clear search')}
          onClick={() => { setQuery(''); dashboardSearchRef?.current?.focus(); }}
          className="absolute right-3 flex h-5 w-5 items-center justify-center rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : (
        idSuffix ? null : (
          <span className="pointer-events-none absolute right-2.5 flex gap-1" aria-hidden="true">
            <Kbd>{primaryModifierLabel.replace('+', '').trim()}</Kbd>
            <Kbd>K</Kbd>
          </span>
        )
      )}
      {open && (
        <SearchDropdown
          query={trimmed}
          results={results}
          searching={searching}
          incomplete={incomplete}
          onSelect={handleSelect}
          activeIndex={activeIndex}
          setActiveIndex={setActiveIndex}
          isApple={primaryModifierLabel.startsWith('CMD')}
          listboxId={`topbar-search-listbox${idSuffix}`}
        />
      )}
    </div>
  );
}

function Kbd({ children }) {
  return (
    <kbd className="min-w-[20px] h-5 flex items-center justify-center rounded-lg border border-border border-b bg-card px-1 font-sans text-[11px] font-medium text-slate-600 dark:text-slate-300 leading-none">
      {children}
    </kbd>
  );
}

// ─── SearchDropdown ───────────────────────────────────────────────────────────
function SearchDropdown({ query, results, searching, incomplete, onSelect, activeIndex, setActiveIndex, isApple, listboxId }) {
  return (
    <div
      id={listboxId}
      className="absolute left-0 top-[calc(100%+8px)] z-50 w-full sm:min-w-[320px] glass overflow-hidden rounded-lg border"
      role="listbox"
      aria-label={tr('Search results')}
    >
      <ul className="max-h-[26rem] overflow-y-auto p-2">
        {results.map((item, i) => {
          const Icon = item.icon;
          const isActive = i === activeIndex;
          const startsGroup = i === 0 || results[i - 1].group !== item.group;
          return (
            <li key={item.id} role="option" aria-selected={isActive}>
              {startsGroup && (
                <p className="px-2 pb-1 pt-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">{item.group}</p>
              )}
              <button
                type="button"
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => onSelect(item)}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors duration-100 ${
                  isActive ? 'bg-muted' : 'hover:bg-border'
                }`}
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-slate-500 dark:text-slate-400">
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                    {item.label}
                  </span>
                  {item.description && (
                    <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                      {item.description}
                    </span>
                  )}
                </span>
                {item.shortcut ? (
                  <span className="flex gap-1" aria-hidden="true">
                    {keyLabels(item.shortcut, isApple).map((k) => <Kbd key={k}>{k}</Kbd>)}
                  </span>
                ) : null}
                <ArrowRight className={`h-3 w-3 shrink-0 transition-opacity ${isActive ? 'text-brand-primary opacity-100' : 'opacity-0'}`} />
              </button>
            </li>
          );
        })}
        {searching && (
          <li className="flex items-center gap-2 px-2 py-2 text-xs text-slate-400 dark:text-slate-500" aria-live="polite">
            <Flower className="h-3.5 w-3.5" /> Searching records…
          </li>
        )}
        {!searching && incomplete && (
          <li role="alert" className="px-2 py-2 text-xs text-amber-700 dark:text-amber-400">
            Some records could not be searched, so this list may be missing some. Check your internet and search again.
          </li>
        )}
        {!searching && !incomplete && results.length === 0 && (
          <li className="px-2 py-4 text-center text-xs text-slate-400 dark:text-slate-500">
            Nothing found for &ldquo;{query}&rdquo;
          </li>
        )}
      </ul>
      <div className="key-hints border-t border-border px-4 py-2">
        <p className="text-[11px] text-slate-400 dark:text-slate-500">
          <kbd className="rounded-lg border border-slate-200 bg-slate-100 px-1 text-[10px] font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">↑↓</kbd>
          {' '}navigate &nbsp;
          <kbd className="rounded-lg border border-slate-200 bg-slate-100 px-1 text-[10px] font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">↵</kbd>
          {' '}open &nbsp;
          <kbd className="rounded-lg border border-slate-200 bg-slate-100 px-1 text-[10px] font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">Esc</kbd>
          {' '}close
          {query.length < 2 && <span className="ml-2">· type a shipment no., party, truck or invoice no.</span>}
        </p>
      </div>
    </div>
  );
}

// Lighter shading than the kit's own, so the label stays on flat colour.
const BUTTON_OPTICS = { inner: 0.35, caustic: 0.5, light: 0.7, shadow: 0.7 };

/**
 * The one New menu: estimate, dispatch and purchase, whichever this person may
 * make. With only one of them it is a plain button for that one.
 */
function NewMenu({ actions, hi, compact = false }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  if (!actions.length) return null;
  const only = actions.length === 1 ? actions[0] : null;
  const label = only ? `${hi ? 'नया' : 'New'} ${hi ? only.label : only.label.toLowerCase()}` : hi ? 'नया' : 'New';
  // Radix opens on pointer and key presses, not on a scripted click (the N key,
  // some screen readers): that has detail 0.
  const onClick = (event) => {
    if (only) openNew(router, only.href);
    else if (event.detail === 0) setOpen(true);
  };
  const button = (
    <button
      type="button"
      onClick={onClick}
      aria-label={compact ? label : undefined}
      aria-keyshortcuts="N"
      data-glass-host=""
      className={`stock-control flex shrink-0 items-center justify-center gap-2 rounded-full bg-primary font-semibold text-primary-foreground hover:bg-primary/90 focus-ring ${compact ? 'relative h-11 w-11 lg:hidden' : 'h-9 px-4 text-sm'}`}
    >
      <GlassLayer material="tinted" optics={BUTTON_OPTICS} />
      <Plus className="h-4 w-4" strokeWidth={2.25} />
      {compact ? null : <>{label}<kbd aria-hidden="true" className="hidden rounded bg-white/20 px-1.5 font-sans text-[11px] font-medium leading-5 xl:inline">N</kbd></>}
    </button>
  );
  if (only) return button;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-60 p-1.5">
        {actions.map((action) => (
          <DropdownMenuItem key={action.id} onSelect={() => openNew(router, action.href)} className="min-h-11 gap-3 px-3 text-sm font-medium">
            <action.icon className="h-4 w-4 text-brand-primary" strokeWidth={1.75} aria-hidden="true" />
            <span className="flex-1">{action.label}</span>
            {compact ? null : <span className="flex gap-1" aria-hidden="true">{action.keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</span>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The F-key vouchers, from COMMANDS so the buttons, the keys and the role
// gating can't drift apart (an estimate is open to more roles than a dispatch).
function quickActionsFor(accessRole, sells, hi, isApple) {
  const flags = getRoleFlags(accessRole);
  return QUICK_ACTION_IDS
    .map((id) => COMMANDS.find((c) => c.id === id))
    .filter((c) => !c.show || c.show(flags, accessRole) || (c.id === 'new-estimate' && sells))
    .map((c) => ({ id: c.id, icon: c.icon, label: hi ? QUICK_ACTIONS_HI[c.id] : QUICK_ACTIONS_EN[c.id], href: c.href, keys: keyLabels(c.shortcut, isApple) }));
}

/** Phones and tablets: the New menu as a round +, last in a page's toolbar or beside its title. */
export function PhoneNew() {
  const { language } = useLanguage();
  const { accessRole, accessUser } = useContext(StockSessionContext)?.access || {};
  const hi = language === 'hi';
  return accessRole ? <NewMenu actions={quickActionsFor(accessRole, canSell(accessUser), hi, false)} hi={hi} compact /> : null;
}

// Phone tab bar: this many links, then "More" for the rest (the person's own
// order from Customize sidebar decides which come first).
const MOBILE_TABS = 4;

const dockTabClass = (active) => `flex h-[3.25rem] min-w-0 flex-col items-center justify-center gap-1 rounded-full text-[11px] leading-tight transition-colors focus-ring ${
  active ? 'font-semibold text-foreground' : 'font-medium text-foreground/75'}`;
// The chosen entry's pill, which the glass lens lifts and carries (tab-track.js).
const DOCK_PILL = <span data-glass-highlight="" aria-hidden="true" className="bg-[rgb(var(--dock-pill))]" />;

function TabLink({ item, active, onNavigate }) {
  return (
    <Link
      href={item.href}
      onNavigate={onNavigate}
      role="tab"
      aria-selected={active}
      aria-current={active ? 'page' : undefined}
      aria-label={item.badge ? `${item.label} (${item.badge})` : undefined}
      draggable={false}
      className={dockTabClass(active)}
    >
      <item.icon className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-brand-primary' : ''}`} strokeWidth={active ? 2 : 1.75} />
      {item.badge ? <NavBadge className="absolute left-1/2 top-0.5 ml-1.5">{item.badge}</NavBadge> : null}
      <span className="w-full truncate text-center">{item.label}</span>
      {active ? DOCK_PILL : null}
    </Link>
  );
}

// ─── StockTopbar ──────────────────────────────────────────────────────────────
// The `?` sheet: every key in one place, so Tally users find theirs and
// everyone else can learn them. Keep in step with hooks/useStockShortcuts.js.
export function ShortcutsSheet({ open, onOpenChange, isApple, language }) {
  const hi = language === 'hi';
  const mod = isApple ? '⌘' : 'Ctrl';
  const groups = [
    [hi ? 'फ़ॉर्म में' : 'In a form', [
      [['Enter'], hi ? 'अगला फ़ील्ड (आख़िरी पर सेव)' : 'Next field (saves on the last one)'],
      [[mod, 'Enter'], hi ? 'कहीं से भी सेव करें' : 'Save from any field'],
      [['Tab'], hi ? 'अगला फ़ील्ड, बिना सेव' : 'Next field, never saves'],
      [['Esc'], hi ? 'सूची या डायलॉग बंद करें' : 'Close a list or dialog'],
    ]],
    [hi ? 'कहीं भी' : 'Anywhere', [
      [[mod, 'K'], hi ? 'खोजें या कोई भी पेज खोलें' : 'Search, or jump to any page'],
      [['/'], hi ? 'खोजें' : 'Search'],
      [['N'], hi ? 'इस पेज पर नया (डिस्पैच, खरीद, एस्टिमेट, वाउचर)' : 'New on this page (dispatch, purchase, estimate, voucher)'],
      [['1–9'], hi ? 'पेज के टैब बदलें' : "Switch the page's tabs"],
      [['F8'], hi ? 'नया एस्टिमेट (सेल्स)' : 'New estimate (sales)'],
      [keyLabels('Alt+F8', isApple), hi ? 'नया डिस्पैच (डिलीवरी नोट)' : 'New dispatch (delivery note)'],
      [['F9'], hi ? 'नई खरीद' : 'New purchase'],
      [['↑', '↓'], hi ? 'सूची में ऊपर-नीचे, Enter से खोलें' : 'Move through a list, Enter opens'],
      [['Esc'], hi ? 'एक स्क्रीन पीछे' : 'Back one screen'],
      [['?'], hi ? 'यह सूची' : 'This list'],
    ]],
  ];
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{hi ? 'कीबोर्ड शॉर्टकट' : 'Keyboard shortcuts'}</SheetTitle>
          <SheetDescription>
            {hi ? 'Tally की तरह: माउस के बिना पूरा काम।' : 'Like Tally: do the whole job without the mouse.'}
            {isApple ? (hi ? ' Mac पर F-कीज़ के लिए fn दबाएं।' : ' On a Mac, hold fn for the F-keys.') : ''}
          </SheetDescription>
        </SheetHeader>
        {groups.map(([title, rows]) => (
          <section key={title} className="mt-6">
            <h3 className="mb-2 text-xs font-semibold text-muted-foreground">{title}</h3>
            <ul className="divide-y divide-border rounded-lg border border-border bg-card">
              {rows.map(([keys, label]) => (
                <li key={label} className="flex items-center justify-between gap-4 px-4 py-2 text-sm">
                  <span>{label}</span>
                  <span className="flex shrink-0 gap-1">{keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </SheetContent>
    </Sheet>
  );
}

export default function StockTopbar({
  t,
  language,
  toggleLanguage,
  setNotificationOpen,
  unreadCount,
  setTheme,
  isDarkTheme,
  handleStockLogout,
  dashboardSearchRef,
  accessRole,
  sells,
  primaryModifierLabel,
  navigationItems,
  isActiveRoute,
  tenant,
  tenants = [],
}) {
  const mod = primaryModifierLabel.replace('+', '').trim();
  const hi = language === 'hi';
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const mobileSearchRef = useRef(null);
  const searchButtonRef = useRef(null);
  // The field is always there, hidden, so it can open and close from the icon.
  // Focus in the tap itself, or an iPhone keeps its keyboard down.
  const openSearch = () => { flushSync(() => setSearchOpen(true)); mobileSearchRef.current?.focus(); };
  const closeSearch = () => { flushSync(() => setSearchOpen(false)); searchButtonRef.current?.focus({ preventScroll: true }); };
  // How tall this bar is, for what sticks just under it.
  const headerRef = useRef(null);
  // Phones: scrolling down tucks the company row (56px) away, scrolling up brings it back.
  // A transform, not a height change, so the page under it never jumps.
  const [tucked, setTucked] = useState(false);
  const hidden = tucked && !searchOpen && !moreOpen;
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      // Small moves and the iOS bounce past either end don't count, so it can't flicker.
      if (Math.abs(y - last) < 8 || y < 0 || y > document.documentElement.scrollHeight - window.innerHeight) return;
      setTucked(y > last && y > 120);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    const el = headerRef.current;
    const root = document.documentElement.style;
    // Sticky bars under the header sit at --stock-header and follow its tuck
    // with the same transform (--stock-tuck), so the two move as one.
    const measure = () => {
      root.setProperty('--stock-header', `${el.offsetHeight}px`);
      root.setProperty('--stock-tuck', hidden && window.innerWidth < 1024 ? '-56px' : '0px');
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => { observer.disconnect(); root.removeProperty('--stock-header'); root.removeProperty('--stock-tuck'); };
  }, [hidden]);
  const pathname = usePathname();
  useEffect(() => { setMoreOpen(false); setSearchOpen(false); }, [pathname]);
  const tabs = navigationItems.slice(0, MOBILE_TABS);
  const overflow = navigationItems.slice(MOBILE_TABS);
  const overflowActive = overflow.some((item) => isActiveRoute(item.href));
  // The bar moves on the tap and the page follows; it falls back by itself if
  // the page never comes.
  const [dockHref, setDockHref] = useOptimistic(tabs.find((item) => isActiveRoute(item.href))?.href ?? (overflowActive ? 'more' : null));
  const router = useRouter();
  // One transition for both, so the bar holds its place until the page is there.
  const goTo = (event, href) => {
    event.preventDefault();
    startTransition(() => {
      setDockHref(href);
      router.push(href);
    });
  };
  const overflowBadge = overflow.reduce((sum, item) => sum + (item.badge || 0), 0);
  const quickActions = quickActionsFor(accessRole, sells, hi, mod !== 'Ctrl');

  return (
    <>
    <header ref={headerRef} onFocus={() => setTucked(false)} className={`glass-bar sticky top-0 z-20 transition-transform duration-200 motion-reduce:transition-none ${hidden ? 'max-lg:-translate-y-14' : ''}`}>
      <div className="mx-auto w-full max-w-[1600px]">
        {/* Desktop bar */}
        <div className="hidden h-14 items-center gap-4 px-6 lg:flex">
          <SearchBox
            dashboardSearchRef={dashboardSearchRef}
            placeholder={t('searchHint')}
            accessRole={accessRole}
            primaryModifierLabel={primaryModifierLabel}
          />

          <div className="ml-auto"><NewMenu actions={quickActions} hi={hi} /></div>
        </div>

        {/* Mobile / md bar */}
        <div className="lg:hidden">
          <div className="relative h-14">
          <div inert={searchOpen} className={`flex h-14 items-center justify-between gap-2 px-4 transition-opacity duration-150 ${searchOpen ? 'opacity-0' : ''}`}>
            {/* The name stands on the same line as the logo. */}
            <Link href="/stock" className="flex min-w-0 items-baseline gap-2" aria-label={t('dashboardAria')}>
              <CompanyMark name={tenant?.name} logo={tenant?.logo} logoDark={tenant?.logoDark} size={30} />
              <div className="min-w-0">
                <p className="truncate text-[21px] font-semibold tracking-tight leading-tight text-slate-900 dark:text-slate-50">{tenant?.name}</p>
              </div>
            </Link>

            {/* Search and notifications up here; language, theme and log out live under More. */}
            <div className="flex shrink-0 items-center gap-1">
            <button
              ref={searchButtonRef}
              type="button"
              onClick={openSearch}
              aria-label={tr('Search')}
              aria-expanded={searchOpen}
              aria-controls="topbar-search-mobile-row"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors active:bg-muted hover:bg-muted dark:text-slate-400 focus-ring"
            >
              <Search className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setNotificationOpen(true)}
              aria-label={tr('Notifications')}
              title={tr('Notifications')}
              className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors active:bg-muted hover:bg-muted dark:text-slate-400 focus-ring"
            >
              <Bell className="h-5 w-5" />
              {unreadCount > 0 && (
                <span className="absolute right-1 top-1 inline-flex min-w-[16px] h-4 items-center justify-center rounded-lg bg-foreground px-1 text-[10px] font-semibold leading-none text-background ring-1 ring-background">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>
            </div>
          </div>

          {/* Opens out of the search icon and closes back into it (.topbar-search in globals.css). */}
          <div id="topbar-search-mobile-row" data-open={searchOpen} inert={!searchOpen}
            onKeyDown={(event) => { if (event.key === 'Escape') closeSearch(); }}
            className="topbar-search absolute inset-x-4 inset-y-0 flex items-center gap-1">
            <SearchBox
              dashboardSearchRef={mobileSearchRef}
              placeholder={t('searchHint')}
              accessRole={accessRole}
              primaryModifierLabel={primaryModifierLabel}
              idSuffix="-mobile"
              onPick={() => setSearchOpen(false)}
            />
            <button type="button" onClick={closeSearch} aria-label={tr('Close search')}
              className="-mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 active:bg-muted dark:text-slate-400 focus-ring">
              <X className="h-5 w-5" />
            </button>
          </div>
          </div>

          <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
            <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))] lg:hidden">
              <SheetHeader className="text-left">
                <SheetTitle className="text-base">{hi ? 'और' : 'More'}</SheetTitle>
                <SheetDescription className="sr-only">{t('mobileNav')}</SheetDescription>
              </SheetHeader>
              {overflow.length ? (
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {overflow.map((item) => {
                    const active = isActiveRoute(item.href);
                    return (
                      <Link
                        key={`mobile-more-${item.href}`}
                        href={item.href}
                        onClick={() => setMoreOpen(false)}
                        aria-current={active ? 'page' : undefined}
                        className={`relative flex min-h-[72px] flex-col items-center justify-center gap-2 rounded-lg border px-2 text-center text-xs transition-colors focus-ring ${
                          active ? 'border-border bg-muted font-semibold text-slate-900 dark:text-slate-50' : 'border-border font-medium text-slate-600 active:bg-muted dark:text-slate-300'
                        }`}
                      >
                        <item.icon className={`h-5 w-5 ${active ? 'text-brand-primary' : ''}`} strokeWidth={1.75} />
                        <span className="w-full truncate">{item.label}</span>
                        {item.badge ? <NavBadge className="absolute left-1/2 top-1.5 ml-2">{item.badge}</NavBadge> : null}
                      </Link>
                    );
                  })}
                </div>
              ) : null}
              {navigationItems.filter((item) => item.badge > 0 && item.queue).map((item) => (
                <Link key={item.queue} href={item.queue} onClick={() => setMoreOpen(false)}
                  className="flex min-h-11 items-center justify-between gap-2 border-b border-border text-sm font-medium focus-ring">
                  {item.task} <span className="tabular-nums">{item.badge}</span>
                </Link>
              ))}
              {/* Someone on several companies' staff: the sidebar's switch, here for phones. */}
              {tenants.length > 1 ? (
                <div className="mt-4 divide-y divide-border rounded-lg border border-border">
                  <p className="px-4 py-2 text-xs font-medium text-muted-foreground">{hi ? 'कंपनी बदलें' : 'Switch company'}</p>
                  {tenants.map((option) => (
                    <button key={option.id} type="button" aria-current={option.id === tenant?.id ? 'true' : undefined}
                      onClick={() => {
                        if (option.id === tenant?.id) return;
                        document.cookie = `${TENANT_COOKIE}=${option.id}; Path=/; Max-Age=31536000; SameSite=Lax`;
                        window.location.assign('/stock');
                      }}
                      className="flex min-h-[48px] w-full items-center gap-2 px-4 text-left text-sm font-medium text-slate-700 active:bg-muted dark:text-slate-200 focus-ring">
                      <CompanyMark name={option.name} size={20} />
                      <span className="flex-1 truncate">{option.name}</span>
                      {option.id === tenant?.id ? <Check className="h-4 w-4 text-brand-primary" aria-hidden="true" /> : null}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="mt-4 divide-y divide-border rounded-lg border border-border">
                {[
                  { onClick: toggleLanguage, icon: Languages, label: hi ? 'English में देखें' : 'हिंदी में देखें' },
                  { onClick: (event) => switchTheme(setTheme, isDarkTheme ? 'light' : 'dark', event), icon: isDarkTheme ? SunMedium : MoonStar, label: isDarkTheme ? (hi ? 'लाइट थीम' : 'Light theme') : (hi ? 'डार्क थीम' : 'Dark theme') },
                  { onClick: handleStockLogout, icon: LogOut, label: hi ? 'लॉग आउट' : 'Log out' },
                ].map((row) => (
                  <button
                    key={row.label}
                    type="button"
                    onClick={row.onClick}
                    className="flex min-h-[48px] w-full items-center gap-2 px-4 text-left text-sm font-medium text-slate-700 active:bg-muted dark:text-slate-200 focus-ring"
                  >
                    <row.icon className="h-4 w-4 text-slate-500" />
                    {row.label}
                  </button>
                ))}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
    {/* Phones: a floating bar in thumb reach. Equal columns, icon over a short
        label, so every entry is named and nothing shifts between pages. At most
        MOBILE_TABS links plus More, so labels fit. Outside <header>: its tuck
        transform would carry a fixed child along. --stock-dock is its height. */}
    <nav data-glass-host="" className="glass fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-20 mx-auto max-w-md rounded-full border p-[3px] lg:hidden" aria-label={t('mobileNav')}>
      <GlassBar />
      <div role="tablist" data-glass-host="" className="relative isolate grid auto-cols-fr grid-flow-col gap-0.5">
        <GlassLens value={dockHref} orientation="horizontal" />
        {tabs.map((item) => <TabLink key={`mobile-top-${item.href}`} item={item} active={item.href === dockHref} onNavigate={(event) => goTo(event, item.href)} />)}
        <button
          type="button"
          role="tab"
          aria-selected={dockHref === 'more'}
          onClick={() => setMoreOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          className={dockTabClass(dockHref === 'more')}
        >
          <MoreHorizontal className={`h-[18px] w-[18px] shrink-0 ${dockHref === 'more' ? 'text-brand-primary' : ''}`} strokeWidth={dockHref === 'more' ? 2 : 1.75} />
          {overflowBadge ? <NavBadge className="absolute left-1/2 top-0.5 ml-1.5">{overflowBadge}</NavBadge> : null}
          <span className="w-full truncate text-center">{hi ? 'और' : 'More'}</span>
          {dockHref === 'more' ? DOCK_PILL : null}
        </button>
      </div>
    </nav>
    </>
  );
}
