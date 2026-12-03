import { NextResponse } from 'next/server';
import { getRoleFlags, getStockContext, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';

const money = (value) => (value === '' || value == null ? null : Math.round(Number(value) * 100) / 100);

/** Save the price list and reorder levels: { items: [{ id, listRate, minRate, reorderLevel }] }. A field left out is unchanged. */
export const PATCH = stockRoute(async function PATCH(request) {
  const { appUser } = await getStockContext(request);
  if (!getRoleFlags(appUser.role).canApprove) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { items } = await request.json().catch(() => ({}));
  if (!Array.isArray(items) || !items.length || items.length > 500) {
    return NextResponse.json({ error: 'Change between 1 and 500 items at a time.' }, { status: 400 });
  }
  for (const item of items) {
    const sets = [];
    const values = [Number(item.id) || 0];
    const set = (column, value) => { values.push(value); sets.push(`${column} = $${values.length}`); };
    if ('listRate' in item) set('list_rate', money(item.listRate));
    if ('minRate' in item) set('min_rate', money(item.minRate));
    // Set by hand, so purchases stop recalculating it. Both rates cleared: follow purchases again.
    if ('reorderLevel' in item) { set('reorder_level', Number(item.reorderLevel || 0)); sets.push('reorder_locked = TRUE'); }
    const bad = values.slice(1).some((value) => value != null && !(value >= 0 && value < 1e8))
      || ('reorderLevel' in item && !Number.isInteger(Number(item.reorderLevel || 0)));
    if (bad) return NextResponse.json({ error: 'Rates and reorder levels must be zero or more.' }, { status: 400 });
    if (!sets.length) continue;
    const [row] = await sql(`UPDATE stock_items SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING id, sku, list_rate, min_rate`, values);
    if (row && ('listRate' in item || 'minRate' in item)) {
      await sql('UPDATE stock_items SET rates_locked = $2 WHERE id = $1', [row.id, row.list_rate != null || row.min_rate != null]);
    }
    if (!row) return NextResponse.json({ error: 'That item no longer exists. Reload and try again.' }, { status: 404 });
    if (Number(row.list_rate) && Number(row.min_rate) > Number(row.list_rate)) {
      return NextResponse.json({ error: `${row.sku}: the minimum rate is above the list rate.` }, { status: 400 });
    }
  }
  return NextResponse.json({ saved: items.length });
});
