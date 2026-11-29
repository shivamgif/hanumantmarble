import { sql, withTenant } from '@/lib/db';
import { linkTenant } from '@/lib/whatsapp';

/**
 * The company's uploaded logo for a live link: the image WhatsApp shows in the
 * link's preview card (its crawler cannot sign in, and cannot read a data URL).
 */
export async function GET(request, context) {
  const tenantId = await linkTenant((await context.params).token);
  if (!tenantId) return new Response(null, { status: 404 });
  return withTenant(tenantId, async () => {
    const [row] = await sql('SELECT logo, logo_mime FROM tenants WHERE id = app_tenant() AND logo IS NOT NULL');
    if (!row) return new Response(null, { status: 404 });
    return new Response(row.logo, {
      headers: { 'Content-Type': row.logo_mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' },
    });
  });
}
