import { NextResponse } from 'next/server';
import { hasAnyStockRole, normalizeStockRole, stockRoute } from '@/lib/stock-workflow';
import { salesInvoiceGuard } from '@/lib/sales-invoices';
import { ESTIMATE_APPROVAL } from '@/lib/gst-invoice.mjs';
import { listInvoices, TALLY_INVOICE_ROLES } from '@/lib/tally-invoices';

// A real calendar day: Postgres would reject 2026-02-31.
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '')
  && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
const TABS = ['all', 'dispatched', 'pending', 'needs_irn', 'creditNotes'];

/** The Invoices page's list: app and Tally invoices together (lib/tally-invoices.js listInvoices). */
export const GET = stockRoute(async function GET(request) {
  const gate = await salesInvoiceGuard(request);
  if (gate.error) return gate.error;
  const { appUser } = gate;
  const role = normalizeStockRole(appUser.role);
  if (role === 'stock_maintainer') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    const params = new URL(request.url).searchParams;
    const day = (key) => (isDay(params.get(key)) ? params.get(key) : null);
    const pageSize = Math.min(Math.max(Number(params.get('pageSize')) || 25, 1), 200);
    const page = Math.max(Number(params.get('page')) || 1, 1);
    const withTally = hasAnyStockRole(appUser, TALLY_INVOICE_ROLES);
    const review = ESTIMATE_APPROVAL && params.get('tab') === 'review' && ['admin', 'manager'].includes(role);
    const result = await listInvoices({
      reviewerId: review ? appUser.id : null,
      tab: review ? 'pending' : TABS.includes(params.get('tab')) ? params.get('tab') : 'all',
      unbilled: params.get('unbilled') === '1',
      search: params.get('search')?.trim().slice(0, 100) || '',
      from: day('from'),
      to: day('to'),
      sellerId: Number(params.get('sellerId')) || null,
      locationId: Number(params.get('locationId')) || null,
      ownerUserId: role === 'salesperson' ? Number(appUser.id) : null,
      withTally,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    return NextResponse.json({ ...result, page, pageSize, withTally });
  } catch (error) {
    console.error('Failed to load invoices:', error);
    return NextResponse.json({ error: 'Failed to load invoices', detail: error.message }, { status: 500 });
  }
});
