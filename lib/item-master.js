import { generateReference, normalizeText, upsertNamedRecord } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';

// Making an app product: purchases (a new item typed on a purchase) and Tally
// (Settings → Tally → Products) share this, so both name and code products alike.

export function generateSku({ brandName, typeName, sizeLabel, itemName, grade }) {
  const parts = [itemName,grade, typeName, sizeLabel, brandName]
    .map((value) => normalizeText(value).toUpperCase().replace(/[^A-Z0-9]+/g, '-'))
    .filter(Boolean);

  return parts.join('-').replace(/-+/g, '-').replace(/^-|-$/g, '') || generateReference('TILE');
}

async function resolveExistingItem(item) {
  if (item.itemId) {
    const rows = await sql(
      `SELECT *
       FROM stock_items
       WHERE id = $1
       LIMIT 1`,
      [item.itemId]
    );

    if (rows[0]) {
      return rows[0];
    }
  }

  return null;
}

/**
 * A purchase line names a finish or grade the product has none of: save it on the
 * product (products made from Tally came without a finish). Never overwrites.
 */
export async function fillBlankDetails(itemId, { finish, grade } = {}) {
  const [f, g] = [finish, grade].map((v) => (String(v ?? '').trim() ? normalizeText(v) : null));
  if (!itemId || (!f && !g)) return;
  await sql(
    `UPDATE stock_items SET finish = COALESCE(NULLIF(TRIM(finish), ''), $2), grade = COALESCE(NULLIF(TRIM(grade), ''), $3), updated_at = NOW()
      WHERE id = $1 AND unit_of_measure <> 'bag'
        AND ((NULLIF(TRIM(finish), '') IS NULL AND $2::text IS NOT NULL) OR (NULLIF(TRIM(grade), '') IS NULL AND $3::text IS NOT NULL))`,
    [Number(itemId), f, g]
  );
}

export async function upsertItemMaster(item, orderedBoxes = 0) {
  const existingItem = await resolveExistingItem(item);
  if (existingItem) {
    await fillBlankDetails(existingItem.id, item);
    return existingItem;
  }

  const isBagItem = item.itemCategory === 'bag';
  const isStoneItem = item.itemCategory === 'stone';
  const schemaCaps = await getStockSchemaCapabilities();

  const brand = await upsertNamedRecord({ table: 'stock_brands', value: item.brandName });

  // Upsert the type and capture its id so we can link type_id on stock_items
  const typeRow = await upsertNamedRecord({
    table: 'stock_types',
    value: item.typeName || (isBagItem ? 'Adhesive' : isStoneItem ? 'Kota Stone' : 'Tile'),
    extra: schemaCaps.hasStockTypesCategory
      ? { category: isBagItem ? 'bag' : isStoneItem ? 'stone' : 'tile' }
      : {},
  });

  let sizeRow = null;
  let division = null;

  if (!isBagItem && !isStoneItem) {
    sizeRow = await upsertNamedRecord({
      table: 'stock_sizes',
      column: 'label',
      value: item.sizeLabel,
      extra: {
        width_mm: item.widthMm || null,
        length_mm: item.lengthMm || null,
        thickness_mm: item.thicknessMm || null,
        unit: 'mm',
      },
    });
  }

  const divisionValue = isStoneItem
    ? 'Stone'
    : (item.divisionName || item.division || item.department || (isBagItem ? null : item.brandName));
  if (divisionValue) {
    division = await upsertNamedRecord({
      table: 'stock_divisions',
      value: divisionValue,
    });
  }

  const sku = generateSku({ brandName: brand.name, typeName: item.typeName, sizeLabel: sizeRow?.label || null, itemName: item.itemName, grade: item.grade });

  const columns = [
    'sku',
    'brand_id',
    'type_id',
    'division_id',
    'size_id',
    'name',
    'finish',
    'grade',
    'unit_of_measure',
    'pieces_per_box',
    'thickness_mm',
  ];

  const values = [
    sku,
    brand.id,
    typeRow?.id || null,
    division?.id || null,
    sizeRow?.id || null,
    normalizeText(item.itemName),
    item.finish || null,
    item.grade || null,
    isBagItem ? 'bag' : isStoneItem ? 'sqft' : (item.unitOfMeasure || 'box'),
    (isBagItem || isStoneItem) ? null : (item.piecesPerBox || null),
    item.thicknessMm || null,
  ];

  if (schemaCaps.hasStockItemsWeightPerUnitKg) {
    columns.push('weight_per_unit_kg');
    values.push(isBagItem ? (item.weightPerUnitKg || null) : null);
  }

  if (schemaCaps.hasStockItemsRatePerBag) {
    columns.push('rate_per_bag');
    values.push(isBagItem ? (item.ratePerBag || null) : null);
  }

  if (schemaCaps.hasStoneSqft) {
    columns.push('rate_per_sqft');
    values.push(isStoneItem ? (item.ratePerSqft || null) : null);
  }

  columns.push(
    'reorder_level',
    'safety_stock',
    'purchase_price',
    'landed_cost',
    'selling_price',
    'description'
  );
  values.push(
    // Stone passes orderedBoxes = 0 (its quantity is sqft), so the box-based
    // default would leave reorder_level at 0 — and the low-stock filter requires
    // > 0, which would make stone permanently invisible to reorder alerts.
    isStoneItem
      ? (Math.round(Number(item.qtySqft || 0) * 0.5) || 0)
      : (Math.round(Number(orderedBoxes) * 0.5) || 0),
    item.safetyStock || 0,
    item.purchasePrice || null,
    item.landedCost || null,
    item.sellingPrice || null,
    item.description || null
  );

  const placeholders = values.map((_, index) => `$${index + 1}`).join(', ');

  const updates = [
    'brand_id = EXCLUDED.brand_id',
    'type_id = EXCLUDED.type_id',
    'division_id = EXCLUDED.division_id',
    'size_id = EXCLUDED.size_id',
    'name = EXCLUDED.name',
    'finish = EXCLUDED.finish',
    'grade = EXCLUDED.grade',
    'unit_of_measure = EXCLUDED.unit_of_measure',
    'pieces_per_box = EXCLUDED.pieces_per_box',
    'thickness_mm = COALESCE(EXCLUDED.thickness_mm, stock_items.thickness_mm)',
  ];

  if (schemaCaps.hasStockItemsWeightPerUnitKg) {
    updates.push('weight_per_unit_kg = COALESCE(EXCLUDED.weight_per_unit_kg, stock_items.weight_per_unit_kg)');
  }

  if (schemaCaps.hasStockItemsRatePerBag) {
    updates.push('rate_per_bag = COALESCE(EXCLUDED.rate_per_bag, stock_items.rate_per_bag)');
  }

  if (schemaCaps.hasStoneSqft) {
    updates.push('rate_per_sqft = COALESCE(EXCLUDED.rate_per_sqft, stock_items.rate_per_sqft)');
  }

  updates.push(
    'reorder_level = CASE WHEN stock_items.reorder_locked THEN stock_items.reorder_level ELSE EXCLUDED.reorder_level END',
    'safety_stock = EXCLUDED.safety_stock',
    'purchase_price = EXCLUDED.purchase_price',
    'landed_cost = EXCLUDED.landed_cost',
    'selling_price = EXCLUDED.selling_price',
    'description = EXCLUDED.description',
    'updated_at = NOW()'
  );

  const rows = await sql(
    `INSERT INTO stock_items (${columns.join(', ')})
     VALUES (${placeholders})
     ON CONFLICT (tenant_id, sku) DO UPDATE SET
       ${updates.join(',\n       ')}
     RETURNING *`,
    values
  );

  return rows[0];
}
