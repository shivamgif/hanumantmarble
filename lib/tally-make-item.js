// One app product made from a Tally item: the Products tab (a person decides)
// and lib/tally-auto.js (the strict rules do) share it, so both refuse the
// same clashes. Runs inside the caller's tenant transaction.
import { sql } from './db.js';
import { generateSku, upsertItemMaster } from './item-master.js';
import { normalizeText } from './stock-workflow.js';
import { finishFromName, groupKey, itemType, itemUnit, sameProductKey, sizeOf, unitKind } from './tally-products.mjs';

export const PRODUCTS = `SELECT i.id, i.name, s.label AS size_label, i.pieces_per_box, i.grade, i.finish, i.unit_of_measure, i.brand_id, i.division_id
  FROM stock_items i LEFT JOIN stock_sizes s ON s.id = i.size_id WHERE i.is_active`;
export const CATEGORY_UOM = { tile: 'box', bag: 'bag', stone: 'sqft' };
const GRADES = ['Premium', 'Commercial', 'Standard'];

export async function fixesMap() {
  const rows = await sql('SELECT word, fix FROM tally_word_fixes');
  return new Map(rows.filter((r) => r.fix).map((r) => [r.word, r.fix]));
}

export async function lists() {
  const [brands, types, divisions] = await Promise.all([
    sql('SELECT id, name FROM stock_brands WHERE is_active ORDER BY name'),
    sql('SELECT id, name, category, unit_label, uqc FROM stock_types WHERE is_active ORDER BY name'),
    sql('SELECT id, name FROM stock_divisions WHERE is_active ORDER BY name'),
  ]);
  const ids = (rows) => rows.map((r) => ({ ...r, id: Number(r.id) }));
  return { brands: ids(brands), types: ids(types), divisions: ids(divisions) };
}

// The Tally items named in a request, with their unit (as itemUnit counts it), its kind and their group's link.
export async function tallyItemsNamed(names) {
  const [rows, groups] = await Promise.all([
    sql(
      `SELECT i.name, i.stock_group, i.unit, k.target_id AS linked_to
         FROM tally_items i LEFT JOIN tally_links k ON k.kind = 'item' AND k.tally_name = i.name
        WHERE i.in_tally AND i.name = ANY($1::text[])`,
      [names]
    ),
    sql(`SELECT tally_name, target_id, meta FROM tally_links WHERE kind = 'group'`),
  ]);
  const group = new Map(groups.map((g) => [g.tally_name, g]));
  return new Map(rows.map((r) => {
    const unit = itemUnit(r.unit, r.name);
    const g = group.get(groupKey(r.stock_group, unit));
    return [r.name, { ...r, unit, type_id: g?.target_id ?? null, meta: g?.meta ?? null, category: unitKind(unit).category }];
  }));
}

/**
 * Makes the product r ({ name, size?, pieces?, grade? }) for the Tally item t (from tallyItemsNamed) and links it.
 * named: lists(). madeNow: Map kept over one batch, so a product named twice in it is made once.
 * → what was made, or { error, status }.
 */
export async function makeItem(t, r, named, madeNow, userId, meta = {}) {
  const label = normalizeText(t.name);
  const name = normalizeText(r.name).slice(0, 80);
  if (name.length < 2) return { error: `Name the product for "${label}".`, status: 400 };
  const tile = t.category === 'tile';
  const size = tile ? sizeOf(r.size) : null;
  const pieces = tile ? Number(r.pieces) : null;
  const grade = tile && r.grade ? String(r.grade) : null;
  if (tile && !size) return { error: `Give the size of "${label}" (e.g. 600x1200).`, status: 400 };
  if (tile && !(Number.isInteger(pieces) && pieces >= 1 && pieces <= 50)) return { error: `Give the pieces per box of "${label}".`, status: 400 };
  if (grade && !GRADES.includes(grade)) return { error: `"${grade}" is not a grade.`, status: 400 };
  const same = `${sameProductKey({ name, size, grade })}|${t.category}`;
  if (madeNow.has(same)) {
    await sql(`INSERT INTO tally_links (kind, tally_name, target_id, confirmed_by_user_id, meta) VALUES ('item', $1, $2, $3, $4)`, [t.name, madeNow.get(same), userId, JSON.stringify(meta)]);
    return { tallyName: t.name, itemId: madeNow.get(same), name, size, pieces, grade, sameAsAbove: true };
  }

  const [clash] = await sql(
    `SELECT i.name FROM stock_items i LEFT JOIN stock_sizes s ON s.id = i.size_id
      WHERE i.is_active AND regexp_replace(lower(i.name), '[^a-z0-9]', '', 'g') = regexp_replace(lower($1), '[^a-z0-9]', '', 'g') AND i.unit_of_measure = $2
        AND ($3::text IS NULL OR replace(lower(s.label), ' ', '') IN ($3, $4)) AND ($5::text IS NULL OR i.grade IS NOT DISTINCT FROM $5)`,
    [name, CATEGORY_UOM[t.category], size, size && size.split('x').reverse().join('x'), grade]
  );
  if (clash) return { error: `The app already has "${clash.name}"${size ? ` ${size}` : ''}: link "${label}" to it instead.`, status: 409 };

  const byId = (list, id) => named[list].find((x) => x.id === Number(id))?.name;
  const brandName = byId('brands', t.meta?.brandId);
  const groupType = byId('types', t.type_id);
  const typeName = tile ? groupType : itemType(t.name, groupType);
  // Same code (SKU) as a product made earlier: never overwrite it from here (the purchase upsert would).
  const [sameSku] = await sql('SELECT name FROM stock_items WHERE sku = $1', [generateSku({ brandName, typeName, sizeLabel: size, itemName: name, grade })]);
  if (sameSku) return { error: `"${sameSku.name}" already has the code "${name}" would get: link "${label}" to it instead.`, status: 409 };
  const [w, l] = size ? size.split('x').map(Number) : [null, null];
  const [sizeRow] = size ? await sql('SELECT width_mm, length_mm, thickness_mm FROM stock_sizes WHERE label = $1', [size]) : [];
  const item = await upsertItemMaster({
    itemName: name,
    itemCategory: t.category,
    brandName,
    typeName,
    divisionName: byId('divisions', t.meta?.divisionId),
    sizeLabel: size,
    widthMm: sizeRow?.width_mm ?? w,
    lengthMm: sizeRow?.length_mm ?? l,
    thicknessMm: sizeRow?.thickness_mm ?? null,
    piecesPerBox: pieces,
    grade,
    finish: tile ? finishFromName(t.name) : null,
  });
  await sql(
    `INSERT INTO tally_links (kind, tally_name, target_id, confirmed_by_user_id, meta) VALUES ('item', $1, $2, $3, $4)`,
    [t.name, item.id, userId, JSON.stringify(meta)]
  );
  madeNow.set(same, Number(item.id));
  return { tallyName: t.name, itemId: Number(item.id), name, size, pieces, grade, type: typeName };
}
