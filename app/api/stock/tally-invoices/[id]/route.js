import { NextResponse } from 'next/server';
import { normalizeStockRole, stockRoute } from '@/lib/stock-workflow';
import { loadTallyInvoice, tallyGuard, tallyShareProblem } from '@/lib/tally-invoices';

const json = (body, status = 200) => NextResponse.json(body, { status });

/**
 * One Tally invoice or credit note as the app prints invoices (lib/tally-invoices.js loadTallyInvoice).
 * canSend: it may go to the customer on WhatsApp, and this person may send it (not a read-only admin).
 */
export const GET = stockRoute(async function GET(request, context) {
  const gate = await tallyGuard(request);
  if (gate.error) return gate.error;
  const id = Number((await context.params).id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: 'Invalid id' }, 400);
  const loaded = await loadTallyInvoice(id, gate.ownerUserId);
  if (!loaded) return json({ error: 'Not found' }, 404);
  const canSend = normalizeStockRole(gate.appUser.role) !== 'read_only_admin' && !tallyShareProblem(loaded);
  return json({ ...loaded, canSend });
});
