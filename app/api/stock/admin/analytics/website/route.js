import { NextResponse } from 'next/server';
import { getStockContext, hasAnyStockRole, requestTenant, stockRoute } from '@/lib/stock-workflow';
import { parseAnalyticsRange } from '@/lib/analytics-range.mjs';
import { STOREFRONT_TENANT_ID } from '@/lib/analytics.mjs';
import { loadWebsite, WebsiteNotConnected } from '@/lib/website-analytics.mjs';

// hanumantmarble.com's visitors. The site belongs to one company, so no other
// company's staff may read it, whatever their role.
export const GET = stockRoute(async function GET(request) {
  const { appUser } = await getStockContext(request);
  if (requestTenant(request).tenant?.id !== STOREFRONT_TENANT_ID || !hasAnyStockRole(appUser, ['admin', 'manager', 'read_only_admin'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  try {
    return NextResponse.json(await loadWebsite(parseAnalyticsRange(new URL(request.url).searchParams)));
  } catch (error) {
    console.error('Website analytics:', error.message);
    const notConnected = error instanceof WebsiteNotConnected;
    return NextResponse.json({ error: notConnected ? 'website_not_connected' : 'website_unavailable' }, { status: notConnected ? 503 : 502 });
  }
});
