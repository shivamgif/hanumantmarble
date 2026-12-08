#!/usr/bin/env node
/**
 * Asserts every item's company total (stock_items.current_*) equals the sum of
 * its godown rows (stock_location_stock), counted in pieces and sqft. A trigger
 * keeps them equal; a mismatch means it was bypassed or dropped.
 *
 *   npm run db:check-location-reconcile            read-only
 *   npm run db:check-location-reconcile -- --probe also proves the app login cannot write the totals directly (rolled back)
 *
 * Exit code 1 on any mismatch.
 */
import { Pool } from '@neondatabase/serverless';

// The owner login: app_rw sees no rows without a tenant set (RLS).
const isUrl = (value) => /^postgres(ql)?:\/\//.test(String(value || '').trim());
const ownerUrl = [process.env.DATABASE_OWNER_URL, process.env.DATABASE_URL].find(isUrl);
if (!ownerUrl) throw new Error('Set DATABASE_OWNER_URL (the owner login) to a postgres:// connection string.');
const owner = new Pool({ connectionString: ownerUrl });
const q = async (text, params) => (await owner.query(text, params)).rows;
let failed = false;

try {
  const [{ who }] = await q('SELECT current_user AS who');
  if (who === 'app_rw') throw new Error('Connected as app_rw, which RLS shows no rows. Set DATABASE_OWNER_URL to the owner login.');

  const mismatches = await q(`
    WITH sized AS (
      SELECT i.*, CASE WHEN i.unit_of_measure <> 'bag' AND i.pieces_per_box > 1 THEN i.pieces_per_box ELSE 1 END AS size FROM stock_items i
    )
    SELECT i.tenant_id, i.sku,
           i.current_whole_qty * i.size + i.current_piece_remainder AS total_pieces,
           COALESCE(SUM(ls.whole_qty * i.size + ls.piece_remainder), 0) AS godown_pieces,
           i.current_broken_qty * i.size + i.current_broken_piece_remainder AS total_broken,
           COALESCE(SUM(ls.broken_qty * i.size + ls.broken_piece_remainder), 0) AS godown_broken,
           i.current_sqft AS total_sqft, COALESCE(SUM(ls.sqft), 0) AS godown_sqft
      FROM sized i LEFT JOIN stock_location_stock ls ON ls.item_id = i.id
     GROUP BY i.id, i.tenant_id, i.sku, i.size, i.current_whole_qty, i.current_piece_remainder,
              i.current_broken_qty, i.current_broken_piece_remainder, i.current_sqft
    HAVING i.current_whole_qty * i.size + i.current_piece_remainder <> COALESCE(SUM(ls.whole_qty * i.size + ls.piece_remainder), 0)
        OR i.current_broken_qty * i.size + i.current_broken_piece_remainder <> COALESCE(SUM(ls.broken_qty * i.size + ls.broken_piece_remainder), 0)
        OR i.current_sqft <> COALESCE(SUM(ls.sqft), 0)`);
  for (const m of mismatches) {
    console.error(`  ✗ tenant ${m.tenant_id} ${m.sku}: total ${m.total_pieces} pcs / ${m.total_broken} broken / ${m.total_sqft} sqft, godowns ${m.godown_pieces} / ${m.godown_broken} / ${m.godown_sqft}`);
  }

  // Stock somewhere that is not a working godown: nobody can dispatch or count it there.
  const stranded = await q(`
    SELECT l.tenant_id, l.name, l.location_type, l.is_active, COUNT(*) AS items
      FROM stock_location_stock ls JOIN stock_locations l ON l.id = ls.location_id
     WHERE (ls.whole_qty > 0 OR ls.piece_remainder > 0 OR ls.broken_qty > 0 OR ls.broken_piece_remainder > 0 OR ls.sqft > 0)
       AND (NOT l.is_active OR l.location_type NOT IN ('warehouse', 'yard'))
     GROUP BY 1, 2, 3, 4`);
  for (const s of stranded) console.warn(`  ! tenant ${s.tenant_id}: ${s.items} items hold stock at ${s.name} (${s.location_type}${s.is_active ? '' : ', inactive'})`);

  const noDefault = await q(`
    SELECT t.id FROM tenants t
     WHERE EXISTS (SELECT 1 FROM stock_location_stock ls WHERE ls.tenant_id = t.id)
       AND NOT EXISTS (SELECT 1 FROM stock_locations l WHERE l.tenant_id = t.id AND l.is_stock_default AND l.is_active)`);
  for (const t of noDefault) console.error(`  ✗ tenant ${t.id} holds stock but has no active default godown`);

  const [{ rows, godowns }] = await q('SELECT COUNT(*) AS rows, COUNT(DISTINCT location_id) AS godowns FROM stock_location_stock');
  console.log(`  ${rows} godown rows across ${godowns} godown(s); ${mismatches.length} mismatches`);
  failed = mismatches.length > 0 || noDefault.length > 0;

  if (process.argv.includes('--probe')) {
    if (!isUrl(process.env.DATABASE_URL)) throw new Error('--probe needs DATABASE_URL (the app_rw login).');
    const app = new Pool({ connectionString: process.env.DATABASE_URL });
    const client = await app.connect();
    try {
      const [item] = await q('SELECT id, tenant_id FROM stock_items ORDER BY id LIMIT 1');
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [String(item.tenant_id)]);
      const refused = await client.query('UPDATE stock_items SET current_whole_qty = current_whole_qty + 1 WHERE id = $1', [item.id])
        .then(() => false, (error) => /stock_location_stock/.test(error.message));
      console.log(refused ? '  ✓ a direct write to the totals is refused' : '  ✗ a direct write to the totals went through');
      failed ||= !refused;
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
      await app.end();
    }
  }
} catch (error) {
  console.error('✗ Reconcile check failed:', error.message);
  failed = true;
} finally {
  await owner.end();
}

console.log(failed ? '✗ godown stock does not add up' : '✓ godown stock adds up to every item total');
process.exitCode = failed ? 1 : 0;
