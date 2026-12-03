import { createHash, timingSafeEqual } from 'node:crypto';
import { sql, withTenant } from '@/lib/db';
import { approverUserIds, notifyUsers } from '@/lib/stock-workflow';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import { availableQtyExpr, netRevenueExpr, shippedFilter } from '@/lib/stock-analytics-sql.mjs';
import { istToday } from '@/lib/attendance.mjs';

const digest = (value) => createHash('sha256').update(String(value)).digest();
const rupees = (value) => `₹${Math.round(Number(value)).toLocaleString('en-IN')}`;
const many = (n, word) => `${n} ${word}${Number(n) === 1 ? '' : 's'}`;

async function summary(today) {
  const caps = await getStockSchemaCapabilities();
  const [row] = await sql(
    `SELECT
       (SELECT COUNT(*) FROM stock_outbound_shipments o WHERE ${shippedFilter('o')} AND (o.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $1::date) AS dispatches,
       (SELECT COALESCE(SUM(${netRevenueExpr(caps, 'soi', 'i')}), 0)
          FROM stock_outbound_shipments o JOIN stock_outbound_shipment_items soi ON soi.outbound_shipment_id = o.id JOIN stock_items i ON i.id = soi.item_id
         WHERE ${shippedFilter('o')} AND (o.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date = $1::date) AS value,
       (SELECT COUNT(*) FROM stock_sales_invoices WHERE status = 'pending')
         + (SELECT COUNT(*) FROM stock_outbound_shipments WHERE approval_status = 'pending')
         + (SELECT COUNT(*) FROM stock_inbound_shipments WHERE approval_status = 'pending')
         + (SELECT COUNT(*) FROM stock_change_requests WHERE status = 'pending') AS waiting,
       (SELECT COUNT(*) FROM stock_items i WHERE i.is_active AND i.reorder_level > 0 AND ${availableQtyExpr(caps)} <= i.reorder_level) AS low`,
    [today]
  );
  return `Today: ${many(row.dispatches, 'dispatch').replace('dispatchs', 'dispatches')} worth ${rupees(row.value)} before GST. `
    + `${many(row.waiting, 'approval')} waiting. ${many(row.low, 'item')} low on stock.`;
}

/**
 * The evening summary for every company, called by netlify/functions/daily-summary.mjs.
 * Nobody is signed in: the caller proves itself with CRON_SECRET. Running it twice in a day sends once.
 */
export async function POST(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeEqual(digest(request.headers.get('authorization')), digest(`Bearer ${secret}`))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const today = istToday();
  const sourceId = Number(today.replaceAll('-', ''));
  const results = [];
  for (const { id } of await sql('SELECT active_tenant_ids() AS id')) {
    try {
      await withTenant(id, async () => {
        const done = await sql("SELECT 1 FROM stock_notifications WHERE source_table = 'daily_summary' AND source_id = $1 LIMIT 1", [sourceId]);
        const sent = done.length ? [] : await notifyUsers({
          userIds: await approverUserIds(), messageText: await summary(today), sourceTable: 'daily_summary', sourceId, createdBy: 'system',
        });
        results.push({ tenant: id, sent: sent.length });
        return new Response(null, { status: 200 });
      });
    } catch (error) {
      // One company's failure must not cost the others theirs.
      console.error('[daily-summary]', id, error.message);
      results.push({ tenant: id, error: true });
    }
  }
  return Response.json({ results });
}
