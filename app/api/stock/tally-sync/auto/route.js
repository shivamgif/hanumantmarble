import { NextResponse } from 'next/server';
import { stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { logAudit } from '@/lib/audit-logger';
import { tallyAdminGuard } from '@/lib/tally-sync';
import { autoAdded, autoIsOn, planAuto, runAuto } from '@/lib/tally-auto';
import { WAIT_WORDS } from '@/lib/tally-auto.mjs';

// Tally → Review: adding new Tally customers and products without a person
// (lib/tally-auto.js). The switch, what it would do now, and what it did.
const json = (body, status = 200) => NextResponse.json(body, { status });

const itemText = (p) => [p.name, p.size_label ?? p.size, p.grade].filter(Boolean).join(' · ');
const partyText = (c) => [c.name, c.phone].filter(Boolean).join(' · ');

/** The plan as the screen shows it: Tally's name, what happens to it, and to what. */
function shown(rows, kind) {
  const text = kind === 'item' ? itemText : partyText;
  return rows.map((r) => ({
    kind, name: r.tallyName, group: r.group ?? null, bills: r.bills, action: r.action,
    target: r.action === 'link' ? text(r.target) : r.action === 'create' ? text(r) : null,
    pieces: r.action === 'create' && kind === 'item' ? r.pieces : null, fromSize: r.piecesFrom === 'size',
    why: r.action === 'wait' ? WAIT_WORDS[r.why] : null,
  }));
}

export const GET = stockRoute(async function GET(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const [on, plan, added] = await Promise.all([autoIsOn(), planAuto(), autoAdded()]);
  return json({ on, ready: Boolean(plan.loadFrom), plan: [...shown(plan.items, 'item'), ...shown(plan.parties, 'party')], added });
});

export const PATCH = stockRoute(async function PATCH(request) {
  const gate = await tallyAdminGuard(request);
  if (gate.error) return gate.error;
  const user = gate.appUser;
  const body = await request.json().catch(() => ({}));

  if (body.action === 'set') {
    const on = body.on === true;
    await sql(
      `UPDATE tenants SET settings = jsonb_set(COALESCE(settings, '{}'), '{tally}',
         COALESCE(settings->'tally', '{}') || jsonb_build_object('autoAdd', $1::boolean))
        WHERE id = app_tenant()`,
      [on]
    );
    await logAudit({ action: 'tally_auto_switch', entityType: 'tenants', entityId: null, userId: user.id, userEmail: user.email, details: on ? 'On' : 'Off', request });
    return json({ on });
  }
  // What waits now, a part at a time (the screen asks again while some are left).
  if (body.action === 'run') {
    const result = await runAuto();
    if (!result) return json({ error: 'It is switched off, or already running. Try again in a minute.' }, 409);
    return json({ items: result.items.length, parties: result.parties.length, left: result.left });
  }
  return json({ error: 'Unknown action' }, 400);
});
