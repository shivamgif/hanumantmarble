// Tally's item list, stored for linking (Settings → Tally → Products). Used by
// the sync endpoint (push kind 'items') and scripts/import-tally-items.mjs, so
// imports are relative. Runs inside the caller's tenant transaction.
import { sql } from './db.js';

const BATCH = 1000;

/**
 * Upserts the items by name (one row per name for the tenant, whichever yearly
 * company sent it last) and marks this company's items missing from the list
 * as no longer in Tally. Links (tally_links) are never touched here.
 * @returns { items, gone }
 */
export async function storeItems(companyId, items, altMstId = null) {
  const rows = [...new Map(items.map((i) => [i.name, i])).values()];
  for (let i = 0; i < rows.length; i += BATCH) {
    const part = rows.slice(i, i + BATCH);
    await sql(
      `INSERT INTO tally_items (company_id, name, stock_group, unit, master_id, closing_qty, in_tally, seen_at)
       SELECT $1, x.name, x.grp, x.unit, x.master_id, x.closing, TRUE, NOW()
         FROM unnest($2::text[], $3::text[], $4::text[], $5::bigint[], $6::numeric[]) AS x(name, grp, unit, master_id, closing)
       ON CONFLICT (tenant_id, name) DO UPDATE SET company_id = EXCLUDED.company_id, stock_group = EXCLUDED.stock_group,
         unit = EXCLUDED.unit, master_id = EXCLUDED.master_id, closing_qty = EXCLUDED.closing_qty, in_tally = TRUE, seen_at = NOW()`,
      [companyId, part.map((r) => r.name), part.map((r) => r.group || null), part.map((r) => r.unit || null),
        part.map((r) => r.masterId), part.map((r) => r.closing ?? 0)]
    );
  }
  const gone = await sql(
    'UPDATE tally_items SET in_tally = FALSE WHERE company_id = $1 AND in_tally AND NOT (name = ANY($2::text[])) RETURNING id',
    [companyId, rows.map((r) => r.name)]
  );
  if (altMstId) await sql('UPDATE tally_companies SET items_alt_mst_id = $2 WHERE id = $1', [companyId, altMstId]);
  return { items: rows.length, gone: gone.length };
}
