import { NextResponse } from 'next/server';
import { canSell, getStockContext, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import { competitionPeriod, competitionQuery, competitionView } from '@/lib/sales-competition.mjs';

const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const forbidden = () => reply({ error: 'Forbidden' }, 403);

export const GET = stockRoute(async function GET(request) {
  const { appUser } = await getStockContext(request);
  if (!canSell(appUser)) return forbidden();
  try {
    const period = competitionPeriod();
    const query = competitionQuery(await getStockSchemaCapabilities(), period, appUser.id);
    const view = competitionView(await sql(query.text, query.params), appUser.id, period);
    return view ? reply(view) : forbidden();
  } catch {
    return reply({ error: 'Unable to load competition.' }, 500);
  }
});

// The account and company come from the session. A layout reset must never
// change this choice, and other profile preferences must survive this write.
export const PATCH = stockRoute(async function PATCH(request) {
  const { appUser } = await getStockContext(request);
  if (!canSell(appUser)) return forbidden();
  const body = await request.json().catch(() => null);
  if (typeof body?.shared !== 'boolean') return reply({ error: 'Invalid preference.' }, 400);
  try {
    const [row] = await sql(
      `UPDATE stock_app_users
       SET ui_prefs = CASE WHEN $1::boolean THEN ui_prefs || '{"salesRecognition":true}'::jsonb
                          ELSE ui_prefs - 'salesRecognition' END
       WHERE id = $2 AND status = 'active' AND can_view_dashboard
       RETURNING COALESCE(ui_prefs -> 'salesRecognition' = 'true'::jsonb, FALSE) AS shared`,
      [body.shared, appUser.id]
    );
    return row ? reply({ shared: row.shared }) : forbidden();
  } catch {
    return reply({ error: 'Unable to update visibility.' }, 500);
  }
});
