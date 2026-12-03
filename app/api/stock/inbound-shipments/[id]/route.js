import { NextResponse } from 'next/server';
import { ensureDatabaseAvailable, generateReference, getStockContext, hasAnyStockRole, normalizeText, notifyUsers, recordTimelineEvent, resolveSourceNotifications, upsertNamedRecord, stockRoute } from '@/lib/stock-workflow';
import { sql, withTransaction } from '@/lib/db';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import { computeInboundTotals } from '@/lib/stock-pricing';
import { recomputeInboundShipmentTotals } from '@/lib/stock-inbound-recompute';
import { toPositiveSqft, sqftLineTotal } from '@/lib/stock-sqft';
import { assignShipmentToTrip, deleteTripIfEmpty, findTrip, parseFreight } from '@/lib/stock-inbound-trips.mjs';
import { syncPurchaseVoucher, withBooks } from '@/lib/accounts-db';
import { updateRatesFromPurchase } from '@/lib/price-update';

function computeSqmValues(item, size) {
  const widthMm = size?.width_mm;
  const lengthMm = size?.length_mm;
  const piecesPerBox = item.piecesPerBox;

  if (!widthMm || !lengthMm) {
    return { sqmPerBox: null, sqmPerTile: null };
  }

  const sqmPerTile = (widthMm * lengthMm) / 1_000_000;
  const sqmPerBox = piecesPerBox ? sqmPerTile * piecesPerBox : null;

  return { sqmPerBox, sqmPerTile };
}

function buildBagSku({ brandName, typeName, itemName, grade }) {
  const parts = [itemName, grade, typeName, brandName]
    .map((value) => normalizeText(value || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-'))
    .filter(Boolean);
  return parts.join('-').replace(/-+/g, '-').replace(/^-|-$/g, '') || generateReference('BAG');
}

async function resolveBagItemMaster(item, schemaCaps) {
  const brandRow = await upsertNamedRecord({ table: 'stock_brands', value: item.brandName || 'Generic' });
  const typeRow = await upsertNamedRecord({
    table: 'stock_types',
    value: item.typeName || 'Adhesive',
    extra: schemaCaps.hasStockTypesCategory ? { category: 'bag' } : {},
  });

  const sku = buildBagSku({ brandName: brandRow?.name, typeName: typeRow?.name, itemName: item.itemName, grade: item.grade });
  const itemName = normalizeText(item.itemName || typeRow?.name || 'Adhesive');
  const weight = item.weightPerUnitKg === '' || item.weightPerUnitKg == null ? null : Number(item.weightPerUnitKg);
  const ratePerBag = item.ratePerBag === '' || item.ratePerBag == null ? null : Number(item.ratePerBag);

  const columns = ['sku', 'brand_id', 'type_id', 'name', 'grade', 'unit_of_measure', 'description'];
  const values = [sku, brandRow.id, typeRow?.id || null, itemName, item.grade || null, 'bag', item.description || null];

  if (schemaCaps.hasStockItemsWeightPerUnitKg) { columns.push('weight_per_unit_kg'); values.push(weight); }
  if (schemaCaps.hasStockItemsRatePerBag) { columns.push('rate_per_bag'); values.push(ratePerBag); }

  const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
  const updates = [
    'brand_id = EXCLUDED.brand_id',
    'type_id = EXCLUDED.type_id',
    'name = EXCLUDED.name',
    'grade = EXCLUDED.grade',
    'unit_of_measure = EXCLUDED.unit_of_measure',
    'description = COALESCE(EXCLUDED.description, stock_items.description)',
  ];
  if (schemaCaps.hasStockItemsWeightPerUnitKg) updates.push('weight_per_unit_kg = COALESCE(EXCLUDED.weight_per_unit_kg, stock_items.weight_per_unit_kg)');
  if (schemaCaps.hasStockItemsRatePerBag) updates.push('rate_per_bag = COALESCE(EXCLUDED.rate_per_bag, stock_items.rate_per_bag)');
  updates.push('updated_at = NOW()');

  const rows = await sql(
    `INSERT INTO stock_items (${columns.join(', ')})
     VALUES (${placeholders})
     ON CONFLICT (tenant_id, sku) DO UPDATE SET ${updates.join(', ')}
     RETURNING *`,
    values
  );
  return rows[0];
}

async function reverseInboundShipmentStock(tx, shipmentId) {
  // Serialize with approval flow to prevent interleaved updates.
  await tx(
    `SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`,
    [`stock_inbound_approval:${shipmentId}`]
  );

  const movements = await tx(
    `SELECT id, item_id, quantity, tile_condition
       FROM stock_movements
      WHERE source_type = 'inbound_shipment'
        AND source_id = $1`,
    [shipmentId]
  );

  for (const mv of movements) {
    const qty = Number(mv.quantity || 0);
    if (qty <= 0) continue;
    const column = mv.tile_condition === 'broken' ? 'current_broken_qty' : 'current_whole_qty';
    // Guard against driving balance negative: if we cannot fully reverse,
    // fail loudly so the caller can intervene rather than silently truncating.
    const updated = await tx(
      `UPDATE stock_items
          SET ${column} = ${column} - $1,
              updated_at = NOW()
        WHERE id = $2
          AND ${column} >= $1
        RETURNING id`,
      [qty, mv.item_id]
    );
    if (!updated[0]) {
      throw new Error(
        `Cannot reverse shipment: item ${mv.item_id} has less ${mv.tile_condition} stock than was added by this shipment (likely already dispatched).`
      );
    }
  }

  await tx(
    `DELETE FROM stock_inventory_lots
      WHERE source_type = 'purchase'
        AND source_table = 'stock_inbound_shipments'
        AND source_id = $1`,
    [shipmentId]
  );

  await tx(
    `DELETE FROM stock_movements
      WHERE source_type = 'inbound_shipment'
        AND source_id = $1`,
    [shipmentId]
  );
}

async function applyShipmentApproval(shipmentId, session, appUser, idempotencyKey) {
  return withTransaction(async (tx) => {
    // Serialize approval for the same shipment to avoid concurrent double increments.
    await tx(
      `SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`,
      [`stock_inbound_approval:${shipmentId}`]
    );

    const shipmentRows = await tx(
      `SELECT *
       FROM stock_inbound_shipments
       WHERE id = $1
       LIMIT 1
       FOR UPDATE`,
      [shipmentId]
    );

    const shipment = shipmentRows[0] || null;
    if (!shipment) {
      throw new Error('Shipment not found');
    }

    const receiveCaps = await getStockSchemaCapabilities();
    const itemRows = await tx(
      `SELECT isi.*, i.sku, i.name AS item_name, b.name AS brand_name, i.current_whole_qty, i.current_broken_qty,
              ${receiveCaps.hasStoneSqft ? 'i.current_sqft' : '0 AS current_sqft'},
              COALESCE(d.name, 'Adhesive') AS department
       FROM stock_inbound_shipment_items isi
       JOIN stock_items i ON i.id = isi.item_id
       LEFT JOIN stock_brands b ON b.id = i.brand_id
       LEFT JOIN stock_divisions d ON d.id = i.division_id
       WHERE isi.inbound_shipment_id = $1
       FOR UPDATE OF i`,
      [shipmentId]
    );

    if (shipment.approval_status === 'approved') {
      return { shipment, items: itemRows, idempotent: true, idempotencyKey };
    }

    const batchPromises = [];

    for (const item of itemRows) {
      // Stone arrives as total sqft (fractional) and leaves received_whole_qty
      // at 0, so the whole/broken branches below no-op for it.
      const receivedSqft = receiveCaps.hasStoneSqft ? toPositiveSqft(item.received_qty_sqft) : 0;
      if (receivedSqft > 0) {
        batchPromises.push(tx(
          `UPDATE stock_items
           SET current_sqft = current_sqft + $1,
               updated_at = NOW()
           WHERE id = $2`,
          [receivedSqft, item.item_id]
        ));

        batchPromises.push(tx(
          `INSERT INTO stock_inventory_lots (
            lot_number, item_id, location_id, source_type, source_table, source_id,
            tile_condition, quantity_received, quantity_available, quantity_reserved,
            quantity_sqft,
            unit_cost, landed_cost, received_at, qc_status, notes, created_by
          ) VALUES ($1,$2,$3,'purchase','stock_inbound_shipments',$4,'whole',0,0,0,$5,$6,$7,NOW(),'passed',$8,$9)`,
          [
            `LOT-${shipment.shipment_number}-${item.id}-S`,
            item.item_id,
            null,
            shipment.id,
            receivedSqft,
            item.cost_per_sqft ?? item.unit_cost,
            item.landed_cost,
            `Approved from shipment ${shipment.shipment_number}`,
            session.user.email,
          ]
        ));

        batchPromises.push(tx(
          `INSERT INTO stock_movements (
            movement_number, movement_type, direction, item_id, inventory_lot_id,
            quantity, quantity_sqft, tile_condition, unit_cost, labour_cost, transport_cost,
            source_type, source_id, reference_number, notes, created_by
          ) VALUES ($1,'purchase_receive','in',$2,NULL,0,$3,'whole',$4,$5,$6,'inbound_shipment',$7,$8,$9,$10)`,
          [
            `MOV-${shipment.shipment_number}-${item.id}-S`,
            item.item_id,
            receivedSqft,
            item.cost_per_sqft ?? item.unit_cost,
            shipment.unloading_labour_cost || 0,
            shipment.delivery_cost || 0,
            shipment.id,
            shipment.invoice_number || shipment.shipment_number,
            `Inbound stone (sqft) approved for shipment ${shipment.shipment_number}`,
            session.user.email,
          ]
        ));
      }

      if (item.received_whole_qty > 0) {
        batchPromises.push(tx(
          `UPDATE stock_items
           SET current_whole_qty = current_whole_qty + $1,
               updated_at = NOW()
           WHERE id = $2`,
          [item.received_whole_qty, item.item_id]
        ));

        batchPromises.push(tx(
          `INSERT INTO stock_inventory_lots (
            lot_number,
            item_id,
            location_id,
            source_type,
            source_table,
            source_id,
            tile_condition,
            quantity_received,
            quantity_available,
            quantity_reserved,
            unit_cost,
            landed_cost,
            received_at,
            qc_status,
            notes,
            created_by
          ) VALUES ($1,$2,$3,'purchase','stock_inbound_shipments',$4,'whole',$5,$5,0,$6,$7,NOW(),'passed',$8,$9)`,
          [
            `LOT-${shipment.shipment_number}-${item.id}-W`,
            item.item_id,
            null,
            shipment.id,
            item.received_whole_qty,
            item.unit_cost,
            item.landed_cost,
            `Approved from shipment ${shipment.shipment_number}`,
            session.user.email,
          ]
        ));

        batchPromises.push(tx(
          `INSERT INTO stock_movements (
            movement_number,
            movement_type,
            direction,
            item_id,
            inventory_lot_id,
            quantity,
            tile_condition,
            unit_cost,
            labour_cost,
            transport_cost,
            source_type,
            source_id,
            reference_number,
            notes,
            created_by
          ) VALUES ($1,'purchase_receive','in',$2,NULL,$3,'whole',$4,$5,$6,'inbound_shipment',$7,$8,$9,$10)`,
          [
            `MOV-${shipment.shipment_number}-${item.id}-W`,
            item.item_id,
            item.received_whole_qty,
            item.unit_cost,
            shipment.unloading_labour_cost || 0,
            shipment.delivery_cost || 0,
            shipment.id,
            shipment.invoice_number || shipment.shipment_number,
            `Inbound whole tiles approved for shipment ${shipment.shipment_number}`,
            session.user.email,
          ]
        ));
      }

      if (item.received_broken_qty > 0) {
        batchPromises.push(tx(
          `UPDATE stock_items
           SET current_broken_qty = current_broken_qty + $1,
               updated_at = NOW()
           WHERE id = $2`,
          [item.received_broken_qty, item.item_id]
        ));

        batchPromises.push(tx(
          `INSERT INTO stock_inventory_lots (
            lot_number,
            item_id,
            location_id,
            source_type,
            source_table,
            source_id,
            tile_condition,
            quantity_received,
            quantity_available,
            quantity_reserved,
            unit_cost,
            landed_cost,
            received_at,
            qc_status,
            notes,
            created_by
          ) VALUES ($1,$2,$3,'purchase','stock_inbound_shipments',$4,'broken',$5,$5,0,$6,$7,NOW(),'passed',$8,$9)`,
          [
            `LOT-${shipment.shipment_number}-${item.item_id}-B`,
            item.item_id,
            null,
            shipment.id,
            item.received_broken_qty,
            item.unit_cost,
            item.landed_cost,
            `Broken tiles approved from shipment ${shipment.shipment_number}`,
            session.user.email,
          ]
        ));

        batchPromises.push(tx(
          `INSERT INTO stock_movements (
            movement_number,
            movement_type,
            direction,
            item_id,
            inventory_lot_id,
            quantity,
            tile_condition,
            unit_cost,
            labour_cost,
            transport_cost,
            source_type,
            source_id,
            reference_number,
            notes,
            created_by
          ) VALUES ($1,'purchase_receive','in',$2,NULL,$3,'broken',$4,$5,$6,'inbound_shipment',$7,$8,$9,$10)`,
          [
            `MOV-${shipment.shipment_number}-${item.id}-B`,
            item.item_id,
            item.received_broken_qty,
            item.unit_cost,
            shipment.unloading_labour_cost || 0,
            shipment.delivery_cost || 0,
            shipment.id,
            shipment.invoice_number || shipment.shipment_number,
            `Inbound broken tiles approved for shipment ${shipment.shipment_number}`,
            session.user.email,
          ]
        ));
      }
    }

    // Execute all updates simultaneously on the same dedicated client connection
    await Promise.all(batchPromises);

    const updatedRows = await tx(
      `UPDATE stock_inbound_shipments
       SET approval_status = 'approved',
           status = 'received',
           approved_at = NOW(),
           approved_by_user_id = $1,
           reviewed_at = COALESCE(reviewed_at, NOW()),
           reviewed_by_user_id = COALESCE(reviewed_by_user_id, $1),
           received_date = NOW(),
           received_by = COALESCE(received_by, $2),
           locked_at = NOW(),
           locked_by_user_id = $1,
           updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [appUser?.id || null, session.user.email, shipmentId]
    );

    const departments = [...new Set(
      itemRows
        .filter((item) => Number(item.received_whole_qty || 0) > 0 || Number(item.received_broken_qty || 0) > 0)
        .map((item) => String(item.department || 'Adhesive').trim() || 'Adhesive')
    )];

    const salespersonRecipients = departments.length > 0
      ? await tx(
          `SELECT u.id, u.name, u.email, u.phone,
                  COALESCE(d.name, NULLIF(TRIM(u.department), ''), 'Adhesive') AS department
           FROM stock_app_users
           u LEFT JOIN stock_divisions d ON d.id = u.division_id
           WHERE u.status = 'active'
             AND u.role = 'salesperson'
             AND COALESCE(d.name, NULLIF(TRIM(u.department), ''), 'Adhesive') = ANY($1::text[])
           ORDER BY u.id ASC`,
          [departments]
        )
      : [];

    return {
      shipment: updatedRows[0],
      items: itemRows,
      idempotent: false,
      idempotencyKey,
      departments,
      salespersonRecipients,
    };
  });
}

export const GET = stockRoute(async function GET(request, context) {
  const { session } = await getStockContext(request);

  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json({ error: 'Database not configured yet.' }, { status: 503 });
  }

  try {
    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const includeDocs = searchParams.get('includeDocs') === 'true';

    const rows = await sql(
      `SELECT s.*,
              s.truck_license_plate_snapshot AS truck_license_plate,
              s.truck_number_snapshot AS truck_number,
              s.driver_name_snapshot AS driver_name,
              s.driver_phone_snapshot AS driver_phone,
              sup.name AS supplier_name,
              sup.gst_number AS supplier_gst_number,
              sup.address AS supplier_address,
              sup.phone AS supplier_phone,
              sup.email AS supplier_email,
              tr.name AS transporter_name,
              tr.phone AS transporter_phone,
              loc.name AS destination_warehouse_name
       FROM stock_inbound_shipments s
       LEFT JOIN stock_suppliers sup ON sup.id = s.supplier_id
       LEFT JOIN stock_transporters tr ON tr.id = s.transporter_id
       LEFT JOIN stock_locations loc ON loc.id = s.destination_location_id
       WHERE s.id = $1 LIMIT 1`,
      [id]
    );

    // The edit forms prefill freight from trip_delivery_cost, not from the
    // shipment columns, which are 0 for any purchase on a trip.
    const detailCaps = await getStockSchemaCapabilities();
    if (rows[0] && detailCaps.hasInboundTrips && rows[0].trip_id) {
      const tripRows = await sql(
        `SELECT t.delivery_cost, t.unloading_labour_cost,
                (SELECT COUNT(*) FROM stock_inbound_shipments m
                  WHERE m.trip_id = t.id AND m.status <> 'cancelled')::int AS shipment_count
           FROM stock_inbound_trips t
          WHERE t.id = $1`,
        [rows[0].trip_id]
      );
      if (tripRows[0]) {
        rows[0].trip_delivery_cost = tripRows[0].delivery_cost;
        rows[0].trip_unloading_labour_cost = tripRows[0].unloading_labour_cost;
        rows[0].trip_shipment_count = tripRows[0].shipment_count;
      }
    }

    const schemaCaps = await getStockSchemaCapabilities();
    const items = await sql(
      `WITH size_parsed AS (
         SELECT id,
                label,
                unit,
                width_mm,
                length_mm,
                COALESCE(width_mm, NULLIF((regexp_match(label, '(\\d+(?:\\.\\d+)?)\\s*[x×*]\\s*(\\d+(?:\\.\\d+)?)', 'i'))[1], '')::numeric) AS w_mm,
                COALESCE(length_mm, NULLIF((regexp_match(label, '(\\d+(?:\\.\\d+)?)\\s*[x×*]\\s*(\\d+(?:\\.\\d+)?)', 'i'))[2], '')::numeric) AS l_mm
           FROM stock_sizes
       )
       SELECT isi.*,
              i.name AS item_name,
              i.name,
              i.sku,
              i.finish,
              i.grade,
              i.thickness_mm,
              i.pieces_per_box,
              i.unit_of_measure,
              ${schemaCaps.hasStockItemsWeightPerUnitKg ? 'i.weight_per_unit_kg,' : 'NULL AS weight_per_unit_kg,'}
              ${schemaCaps.hasStockItemsRatePerBag ? 'COALESCE(NULLIF(isi.unit_cost, 0), i.rate_per_bag) AS cost_per_bag,' : 'isi.unit_cost AS cost_per_bag,'}
              t.name AS type_name,
              b.name AS brand_name,
              sz.label AS size_label,
              sz.unit AS size_unit,
              sz.w_mm AS size_width_mm,
              sz.l_mm AS size_length_mm,
              i.description,
              COALESCE(d.name, 'Adhesive') AS division_name,
              COALESCE(d.name, 'Adhesive') AS department,
              isi.total_cost,
              COALESCE(
                isi.ordered_qty_sqm,
                CASE WHEN sz.w_mm IS NOT NULL AND sz.l_mm IS NOT NULL AND i.pieces_per_box IS NOT NULL
                  THEN ROUND(((sz.w_mm * sz.l_mm) / 1000000.0) * i.pieces_per_box * COALESCE(isi.ordered_qty, 0), 3)
                  ELSE NULL END
              ) AS ordered_qty_sqm,
              COALESCE(
                isi.whole_qty_sqm,
                CASE WHEN sz.w_mm IS NOT NULL AND sz.l_mm IS NOT NULL AND i.pieces_per_box IS NOT NULL
                  THEN ROUND(((sz.w_mm * sz.l_mm) / 1000000.0) * i.pieces_per_box * COALESCE(isi.received_whole_qty, 0), 3)
                  ELSE NULL END
              ) AS whole_qty_sqm,
              COALESCE(
                isi.broken_qty_sqm,
                CASE WHEN sz.w_mm IS NOT NULL AND sz.l_mm IS NOT NULL
                  THEN ROUND(((sz.w_mm * sz.l_mm) / 1000000.0) * COALESCE(isi.received_broken_qty, 0), 3)
                  ELSE NULL END
              ) AS broken_qty_sqm,
              COALESCE(isi.qty_sqm, isi.ordered_qty_sqm, 0) AS qty_sqm
       FROM stock_inbound_shipment_items isi
       JOIN stock_items i ON i.id = isi.item_id
       LEFT JOIN stock_brands b ON b.id = i.brand_id
       LEFT JOIN stock_types t ON t.id = i.type_id
       LEFT JOIN size_parsed sz ON sz.id = i.size_id
       LEFT JOIN stock_divisions d ON d.id = i.division_id
       WHERE isi.inbound_shipment_id = $1
       ORDER BY isi.id ASC`,
      [id]
    );

    let documents = [];
    if (includeDocs) {
      documents = await sql(
        `SELECT id, document_type, file_name, file_url, document_number, created_at, notes, mime_type
         FROM stock_documents
         WHERE entity_type = 'inbound_shipment' AND entity_id = $1
         ORDER BY created_at DESC LIMIT 20`,
        [id]
      );
    }

    return NextResponse.json({ shipment: rows[0] || null, items, documents });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to load shipment', detail: error.message }, { status: 500 });
  }
});

/**
 * Every successful change to a purchase — approval, reversal, price or
 * quantity edits — re-syncs its purchase voucher, so the books follow the bill
 * from this one place instead of from each of the handler's exits. The sync is
 * idempotent; a failure is reported, not hidden, and Accounts → Setup →
 * "Re-sync purchases" repairs it later.
 */
export const PATCH = stockRoute(async function PATCH(request, context) {
  const response = await patchInboundShipment(request, context);
  if (response.status < 300) {
    // Selling rates follow the bill too. Its own savepoint: a failure here must not undo the purchase.
    const { id } = await context.params;
    await withTransaction(() => updateRatesFromPurchase(Number(id))).catch((error) => console.error('Failed to update selling rates:', error));
  }
  if (response.status >= 300 || !(await getStockSchemaCapabilities()).hasAccounts) return response;
  const { appUser } = await getStockContext(request);
  const { id } = await context.params;
  try {
    await withBooks(appUser, (tx) => syncPurchaseVoucher(tx, Number(id), appUser));
    return response;
  } catch (error) {
    console.error('Failed to sync purchase voucher:', error);
    const json = await response.json();
    return NextResponse.json(
      { ...json, warnings: [...(json.warnings || []), `Saved, but the purchase entry in the books did not update: ${error.message}`] },
      { status: response.status }
    );
  }
});

async function patchInboundShipment(request, context) {
  const { session, appUser } = await getStockContext(request);

  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json({ error: 'Database not configured yet.' }, { status: 503 });
  }

  if (!hasAnyStockRole(appUser, ['admin', 'manager'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const { id } = await context.params;
    const body = await request.json();
    const action = body.action || 'update';

    if (action === 'approve') {
      const requestIdempotencyKey = String(
        body?.idempotencyKey || request.headers.get('x-idempotency-key') || `inbound-shipment-${id}`
      ).trim();

      const result = await applyShipmentApproval(id, session, appUser, requestIdempotencyKey);
      const warnings = [];

      try {
        await withTransaction(async () => {
          await recordTimelineEvent({
            eventType: 'inbound_approved',
            entityType: 'inbound_shipment',
            entityId: id,
            summary: `Inbound shipment ${result.shipment.shipment_number} approved and added to inventory`,
            details: { shipmentId: id },
            userId: appUser?.id || null,
          });
        });
      } catch (timelineError) {
        console.error('Failed to record inbound approval timeline event:', timelineError);
        warnings.push('Timeline entry could not be saved.');
      }

      try {
        await withTransaction(async () => {
          if (!result.idempotent) {
            const recipientsByDepartment = Array.isArray(result.salespersonRecipients)
              ? result.salespersonRecipients
              : [];

            await resolveSourceNotifications('stock_inbound_shipments', id);
            // Each salesperson hears once, about their own division's new stock.
            const byDepartment = new Map();
            for (const recipient of recipientsByDepartment) {
              const department = String(recipient.department || 'Adhesive').trim() || 'Adhesive';
              byDepartment.set(department, [...(byDepartment.get(department) || []), recipient.id]);
            }
            for (const [department, userIds] of byDepartment) {
              await notifyUsers({
                userIds,
                actorId: appUser?.id,
                eventType: 'inbound_received',
                messageText: `Stock purchase approved: ${result.shipment.shipment_number}. New ${department} inventory is available.`,
                sourceTable: 'stock_inbound_shipments',
                sourceId: id,
                createdBy: session.user.email,
              });
            }
          }
        });
      } catch (notificationError) {
        console.error('Failed to queue inbound approval notification:', notificationError);
        warnings.push('Notification could not be queued.');
      }

      return NextResponse.json({
        shipment: result.shipment,
        items: result.items,
        warnings,
        idempotent: Boolean(result.idempotent),
        idempotencyKey: result.idempotencyKey,
      });
    }

    if (action === 'reject') {
      const rows = await withTransaction(async (tx) => {
        const curRows = await tx(
          `SELECT approval_status FROM stock_inbound_shipments WHERE id = $1 FOR UPDATE`,
          [id]
        );
        if (!curRows[0]) {
          throw new Error('Shipment not found');
        }
        // If the shipment was previously approved, its stock side-effects must
        // be reversed before we mark it rejected — otherwise re-approving later
        // would double-count the quantities.
        if (curRows[0].approval_status === 'approved') {
          await reverseInboundShipmentStock(tx, id);
        }
        return tx(
          `UPDATE stock_inbound_shipments
           SET approval_status = 'rejected',
               status = 'cancelled',
               approval_notes = $1,
               reviewed_at = NOW(),
               reviewed_by_user_id = $2,
               locked_at = NULL,
               locked_by_user_id = NULL,
               updated_at = NOW()
           WHERE id = $3
           RETURNING *`,
          [body.notes || null, appUser?.id || null, id]
        );
      });

      await recordTimelineEvent({
        eventType: 'change_rejected',
        entityType: 'inbound_shipment',
        entityId: id,
        summary: `Inbound shipment rejected`,
        details: { notes: body.notes || null },
        userId: appUser?.id || null,
      });
      await resolveSourceNotifications('stock_inbound_shipments', id);
      await notifyUsers({
        userIds: [rows[0]?.submitted_by_user_id],
        actorId: appUser?.id,
        eventType: 'other',
        messageText: `Stock purchase ${rows[0]?.shipment_number || ''} rejected${body.notes ? `: ${body.notes}` : '.'}`,
        sourceTable: 'stock_inbound_shipments',
        sourceId: id,
        createdBy: session.user.email,
      });

      return NextResponse.json({ shipment: rows[0] });
    }

    if (action === 'delete') {
      // Verify the shipment's real DB state rather than trusting the client-supplied status.
      const deleteRows = await withTransaction(async (tx) => {
        const curRows = await tx(
          `SELECT id, approval_status, status FROM stock_inbound_shipments WHERE id = $1 FOR UPDATE`,
          [id]
        );
        const current = curRows[0];
        if (!current) {
          throw new Error('Shipment not found');
        }
        // Reverse stock side-effects if the shipment was ever approved.
        if (current.approval_status === 'approved') {
          await reverseInboundShipmentStock(tx, id);
        } else if (current.status !== 'cancelled' && body.status !== 'cancelled') {
          const err = new Error('Can only delete cancelled inbound shipments');
          err.statusCode = 400;
          throw err;
        }

        await tx(
          `DELETE FROM stock_inbound_shipment_items WHERE inbound_shipment_id = $1`,
          [id]
        );
        await tx(
          `DELETE FROM stock_documents WHERE entity_type = 'inbound_shipment' AND entity_id = $1`,
          [id]
        );
        await tx(
          `DELETE FROM stock_notifications WHERE source_table = 'stock_inbound_shipments' AND source_id = $1`,
          [id]
        );
        await tx(
          `DELETE FROM stock_timeline_events WHERE entity_type = 'inbound_shipment' AND entity_id = $1`,
          [id]
        );

        const deleted = await tx(
          `DELETE FROM stock_inbound_shipments WHERE id = $1 RETURNING *`,
          [id]
        );
        if (deleted[0]?.trip_id) {
          await deleteTripIfEmpty(tx, deleted[0].trip_id);
        }
        return deleted;
      });

      return NextResponse.json({
        message: 'Inbound shipment deleted successfully',
        shipment: deleteRows[0]
      });
    }

    if (action === 'request_changes') {
      const changeRequestRows = await sql(
        `INSERT INTO stock_change_requests (
          request_number,
          source_entity_type,
          source_entity_id,
          request_type,
          requested_changes,
          original_snapshot,
          reason,
          requested_by_user_id,
          requested_by_name,
          priority,
          requires_higher_level_approval
        ) VALUES ($1,'inbound_shipment',$2,'correct',$3,$4,$5,$6,$7,$8,TRUE)
        RETURNING *`,
        [
          generateReference('CHR'),
          id,
          JSON.stringify(body.requestedChanges || {}),
          JSON.stringify(body.originalSnapshot || {}),
          body.reason || 'Requested arrival correction',
          appUser?.id || null,
          appUser?.name || session.user.name || session.user.email,
          body.priority || 'normal',
        ]
      );

      const rows = await sql(
        `UPDATE stock_inbound_shipments
         SET approval_status = 'changes_requested',
             approval_notes = $1,
             reviewed_at = NOW(),
             reviewed_by_user_id = $2,
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [body.reason || 'Change requested', appUser?.id || null, id]
      );

      await recordTimelineEvent({
        eventType: 'change_requested',
        entityType: 'inbound_shipment',
        entityId: id,
        summary: `Change requested for inbound shipment`,
        details: { requestId: changeRequestRows[0].id },
        userId: appUser?.id || null,
      });
      await resolveSourceNotifications('stock_inbound_shipments', id);
      await notifyUsers({
        userIds: [rows[0]?.submitted_by_user_id],
        actorId: appUser?.id,
        eventType: 'other',
        messageText: `Changes requested on stock purchase ${rows[0]?.shipment_number || ''}: ${body.reason || 'see the purchase'}`,
        sourceTable: 'stock_inbound_shipments',
        sourceId: id,
        createdBy: session.user.email,
      });

      return NextResponse.json({ shipment: rows[0], changeRequest: changeRequestRows[0] });
    }

    // Full update: resolve supplier/transporter by name, update all fields, replace items
    if (action === 'update') {
      let resolvedSupplierId = null;
      let resolvedTransporterId = null;
      let resolvedLocationId = null;

      if (body.supplierName) {
        const sRows = await sql('SELECT id FROM stock_suppliers WHERE lower(name) = lower($1) LIMIT 1', [body.supplierName.trim()]);
        resolvedSupplierId = sRows[0]?.id || null;
      }
      if (body.transporterName) {
        const tRows = await sql('SELECT id FROM stock_transporters WHERE lower(name) = lower($1) LIMIT 1', [body.transporterName.trim()]);
        resolvedTransporterId = tRows[0]?.id || null;
      }
      if (body.destinationWarehouseName) {
        const lRows = await sql('SELECT id FROM stock_locations WHERE lower(name) = lower($1) LIMIT 1', [body.destinationWarehouseName.trim()]);
        resolvedLocationId = lRows[0]?.id || null;
      }

      const tripCaps = await getStockSchemaCapabilities();
      if (tripCaps.hasInboundTrips && body.tripId && !(await findTrip(sql, Number(body.tripId)))) {
        return NextResponse.json(
          { error: 'The truck trip picked for this purchase no longer exists. Pick the trip again.' },
          { status: 409 }
        );
      }
      const freight = parseFreight(body);

      const updatedRows = await sql(
        `UPDATE stock_inbound_shipments
         SET shipment_number = COALESCE($1, shipment_number),
             supplier_id = COALESCE($2, supplier_id),
             truck_license_plate_snapshot = COALESCE($3, truck_license_plate_snapshot),
             truck_number_snapshot = COALESCE($3, truck_number_snapshot),
             driver_name_snapshot = COALESCE($4, driver_name_snapshot),
             invoice_number = COALESCE($5, invoice_number),
             invoice_date = COALESCE($6, invoice_date),
             origin_city = COALESCE($7, origin_city),
             destination_location_id = COALESCE($8, destination_location_id),
             transporter_id = COALESCE($9, transporter_id),
             payment_status = COALESCE($10, payment_status),
             paid_amount = COALESCE($11::numeric, paid_amount),
             payment_date = COALESCE($12, payment_date),
             payment_reference = COALESCE($13, payment_reference),
             payment_mode = COALESCE($14, payment_mode),
             delivery_cost = COALESCE($15::numeric, delivery_cost),
             unloading_labour_cost = COALESCE($16::numeric, unloading_labour_cost),
             handling_cost_percent = COALESCE($17::numeric, handling_cost_percent),
             fuel_cost_percent = COALESCE($18::numeric, fuel_cost_percent),
             gst_percent = COALESCE($19::numeric, gst_percent),
             freight_weight_kg = COALESCE($20::numeric, freight_weight_kg),
             discount_amount = COALESCE($21::numeric, discount_amount),
             notes = COALESCE($22, notes),
             updated_at = NOW()
         WHERE id = $23
         RETURNING *`,
        [
          body.shipmentNumber || null,
          resolvedSupplierId,
          body.truckLicensePlate || null,
          body.driverName || null,
          body.invoiceNumber || null,
          body.invoiceDate || null,
          body.originCity || null,
          resolvedLocationId,
          resolvedTransporterId,
          body.paymentStatus || null,
          body.paidAmount != null && body.paidAmount !== '' ? Number(body.paidAmount) : null,
          body.paymentDate || null,
          body.paymentReference || null,
          body.paymentMode || null,
          // With trips the freight is written to the trip below, never here.
          tripCaps.hasInboundTrips ? null : freight.deliveryCost,
          tripCaps.hasInboundTrips ? null : freight.unloadingLabourCost,
          body.handlingCostPercent != null ? Number(body.handlingCostPercent) : null,
          body.fuelCostPercent != null ? Number(body.fuelCostPercent) : null,
          body.gstPercent != null ? Number(body.gstPercent) : null,
          body.freightWeightKg != null && body.freightWeightKg !== '' ? Number(body.freightWeightKg) : null,
          body.discountAmount != null && body.discountAmount !== '' ? Number(body.discountAmount) : null,
          body.notes || null,
          id,
        ]
      );

      // After the header update, so a changed plate or date is what a new trip
      // is created from.
      if (tripCaps.hasInboundTrips) {
        await assignShipmentToTrip(sql, { shipmentId: id, body });
      }

      if (body.items && Array.isArray(body.items)) {
        const approvalCheck = await sql('SELECT approval_status, locked_at FROM stock_inbound_shipments WHERE id = $1', [id]);
        if (approvalCheck[0]?.locked_at) {
          const existingItems = await sql(
            `SELECT id, item_id, ordered_qty, received_whole_qty, received_broken_qty, unit_cost, cost_per_sqm, ordered_qty_sqm, total_cost, discount_amount
             FROM stock_inbound_shipment_items
             WHERE inbound_shipment_id = $1
             ORDER BY id ASC`,
            [id]
          );
          const existingByItemId = new Map(existingItems.map((item) => [String(item.item_id), item]));
          const requestedByItemId = new Map(
            body.items
              .filter((item) => item.itemId && existingByItemId.has(String(item.itemId)))
              .map((item) => [String(item.itemId), item])
          );

          const preparedItems = existingItems.map((existing) => {
            const item = requestedByItemId.get(String(existing.item_id));
            if (!item) {
              return {
                existing,
                costPerSqm: existing.cost_per_sqm,
                unitCost: existing.unit_cost,
                lineGross: Number(existing.total_cost || 0),
                discountAmount: Number(existing.discount_amount || 0),
              };
            }
            const requestedWhole = item.itemCategory === 'bag'
              ? (item.qtyBags != null ? Number(item.qtyBags || 0) : Number(existing.received_whole_qty || 0))
              : (item.wholeQty != null ? Number(item.wholeQty || 0) : Number(existing.received_whole_qty || 0));
            const requestedBroken = item.itemCategory === 'bag'
              ? 0
              : (item.brokenQty != null ? Number(item.brokenQty || 0) : Number(existing.received_broken_qty || 0));
            const requestedOrdered = item.itemCategory === 'bag'
              ? (item.qtyBags != null ? Number(item.qtyBags || 0) : Number(existing.ordered_qty || 0))
              : (item.orderedBoxes != null ? Number(item.orderedBoxes || 0) : Number(existing.ordered_qty || 0));
            if (
              Number(existing.received_whole_qty || 0) !== requestedWhole ||
              Number(existing.received_broken_qty || 0) !== requestedBroken ||
              Number(existing.ordered_qty || 0) !== requestedOrdered
            ) {
              throw new Error('Locked inbound shipment can only update rates and discounts, not quantities');
            }
            const requestedCostPerSqm = item.costPerSqm != null && item.costPerSqm !== ''
              ? Number(item.costPerSqm)
              : Number(existing.cost_per_sqm || 0);
            const requestedRatePerBag = item.ratePerBag != null && item.ratePerBag !== ''
              ? Number(item.ratePerBag)
              : Number(existing.unit_cost || 0);
            const lineGross = Number(existing.ordered_qty_sqm || 0) > 0
              ? Number((Number(existing.ordered_qty_sqm) * requestedCostPerSqm).toFixed(2))
              : Number((Number(existing.ordered_qty || 0) * requestedRatePerBag).toFixed(2));
            return {
              existing,
              costPerSqm: Number(existing.ordered_qty_sqm || 0) > 0 ? requestedCostPerSqm : null,
              unitCost: Number(existing.ordered_qty_sqm || 0) > 0 ? Number(existing.unit_cost || 0) : requestedRatePerBag,
              lineGross,
              discountAmount: Math.max(0, Number(item.discountAmount || 0)),
            };
          });

          const shipmentForPct = updatedRows[0];
          const handlingPct = Number(shipmentForPct.handling_cost_percent ?? 1.0);
          const fuelPct = Number(shipmentForPct.fuel_cost_percent ?? 5.0);
          const gstPct = Number(shipmentForPct.gst_percent ?? 18.0);
          const pricing = computeInboundTotals({
            items: preparedItems,
            discountAmount: shipmentForPct.discount_amount || 0,
            fuelPct,
            handlingPct,
            gstPct,
          });

          for (const priced of pricing.lines) {
            const existing = priced.existing;
            const qtyBasis = Number(existing.ordered_qty_sqm || 0) > 0 ? Number(existing.ordered_qty_sqm) : Number(existing.ordered_qty || 0);
            const landedCost = qtyBasis > 0 ? Number((priced.effectiveLineCost / qtyBasis).toFixed(2)) : Number(existing.unit_cost || 0);
            await sql(
              `UPDATE stock_inbound_shipment_items
               SET discount_amount = $1,
                   landed_cost = $2,
                   cost_per_sqm = COALESCE($3::numeric, cost_per_sqm),
                   unit_cost = COALESCE($4::numeric, unit_cost),
                   total_cost = $5,
                   updated_at = NOW()
               WHERE id = $6`,
              [priced.lineDiscount, landedCost, priced.costPerSqm, priced.unitCost, priced.lineGross, existing.id]
            );
            await sql(
              `UPDATE stock_inventory_lots
               SET landed_cost = $1
               WHERE source_type = 'purchase'
                 AND source_table = 'stock_inbound_shipments'
                 AND source_id = $2
                 AND item_id = $3`,
              [landedCost, id, existing.item_id]
            );
            await sql(`UPDATE stock_items SET landed_cost = $1, updated_at = NOW() WHERE id = $2`, [landedCost, existing.item_id]);
          }

          await sql(
            `UPDATE stock_inbound_shipments
             SET grand_total = $1, updated_at = NOW()
             WHERE id = $2`,
            [pricing.grandTotal, id]
          );

          const refreshed = await sql('SELECT * FROM stock_inbound_shipments WHERE id = $1', [id]);
          return NextResponse.json({ shipment: refreshed[0] });
        }
        if (approvalCheck[0]?.approval_status !== 'approved') {
          await sql('DELETE FROM stock_inbound_shipment_items WHERE inbound_shipment_id = $1', [id]);
          const preparedItems = [];
          for (const item of body.items) {
            if (!item.itemId) continue;
            const isBag = item.itemCategory === 'bag';
            const qtyBags = isBag ? Number(item.qtyBags || 0) : null;
            const orderedBoxes = isBag ? qtyBags : Number(item.orderedBoxes || 0);

            let total_cost = 0;
            let ordered_qty_sqm = null;
            let costPerSqm = isBag ? null : (item.costPerSqm != null && item.costPerSqm !== '' ? Number(item.costPerSqm) : null);

            if (!isBag) {
              const itemRow = await sql(`SELECT i.*, s.width_mm, s.length_mm, s.label AS size_label FROM stock_items i LEFT JOIN stock_sizes s ON s.id = i.size_id WHERE i.id = $1 LIMIT 1`, [Number(item.itemId)]);
              if (itemRow[0]) {
                const { sqmPerBox } = computeSqmValues(
                  { piecesPerBox: item.piecesPerBox || itemRow[0].pieces_per_box },
                  { width_mm: itemRow[0].width_mm, length_mm: itemRow[0].length_mm, label: itemRow[0].size_label }
                );
                ordered_qty_sqm = sqmPerBox != null ? Number((sqmPerBox * orderedBoxes).toFixed(3)) : null;
              }
              total_cost = ordered_qty_sqm != null && costPerSqm ? Number((ordered_qty_sqm * costPerSqm).toFixed(2)) : 0;
            } else {
              const ratePerBag = item.ratePerBag != null && item.ratePerBag !== '' ? Number(item.ratePerBag) : 0;
              total_cost = Number((qtyBags * ratePerBag).toFixed(2));
            }

            preparedItems.push({
              item,
              isBag,
              qtyBags,
              orderedBoxes,
              ordered_qty_sqm,
              costPerSqm,
              total_cost,
              lineGross: total_cost,
              discountAmount: Math.max(0, Number(item.discountAmount || 0)),
            });
          }

          const shipmentForPct = updatedRows[0];
          const handlingPct = Number(shipmentForPct.handling_cost_percent ?? 1.0);
          const fuelPct = Number(shipmentForPct.fuel_cost_percent ?? 5.0);
          const gstPct = Number(shipmentForPct.gst_percent ?? 18.0);
          const pricing = computeInboundTotals({
            items: preparedItems,
            discountAmount: shipmentForPct.discount_amount || 0,
            fuelPct,
            handlingPct,
            gstPct,
          });

          const schemaCaps = await getStockSchemaCapabilities();
          for (const priced of pricing.lines) {
            const { item, isBag, qtyBags, orderedBoxes, ordered_qty_sqm, costPerSqm, total_cost } = priced;
            const landedCost = isBag
              ? (qtyBags > 0 ? Number((priced.effectiveLineCost / qtyBags).toFixed(2)) : 0)
              : (ordered_qty_sqm > 0 ? Number((priced.effectiveLineCost / ordered_qty_sqm).toFixed(2)) : Number(item.landedCost || item.unitPrice || 0));

            let resolvedItemId = Number(item.itemId);
            if (isBag) {
              const masterRow = await resolveBagItemMaster(item, schemaCaps);
              if (masterRow?.id) resolvedItemId = Number(masterRow.id);
            }

            await sql(
              `INSERT INTO stock_inbound_shipment_items
                 (inbound_shipment_id, item_id, received_whole_qty, received_broken_qty, ordered_qty, unit_cost, landed_cost, cost_per_sqm, ordered_qty_sqm, total_cost, discount_amount, hsn_code, notes)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
              [
                id,
                resolvedItemId,
                isBag ? qtyBags : Number(item.wholeQty || 0),
                isBag ? 0 : Number(item.brokenQty || 0),
                orderedBoxes,
                isBag ? (item.ratePerBag != null ? Number(item.ratePerBag) : 0) : Number(item.unitPrice || 0),
                landedCost,
                costPerSqm,
                ordered_qty_sqm,
                total_cost,
                priced.lineDiscount,
                item.hsnCode || null,
                item.notes || null,
              ]
            );
          }

          await sql(`UPDATE stock_inbound_shipments SET grand_total = $1, updated_at = NOW() WHERE id = $2`, [pricing.grandTotal, id]);
        }
      }

      const recomputedShipment = await recomputeInboundShipmentTotals(id);
      return NextResponse.json({ shipment: recomputedShipment || updatedRows[0] });
    }

    // Handle line item updates if provided
    if (body.items && Array.isArray(body.items)) {
      for (const itemUpdate of body.items) {
        if (!itemUpdate.id) continue;

        const itemRow = await sql(
          `SELECT isi.*, i.pieces_per_box, i.unit_of_measure
           FROM stock_inbound_shipment_items isi
           JOIN stock_items i ON i.id = isi.item_id
           WHERE isi.id = $1 LIMIT 1`,
          [itemUpdate.id]
        );

        if (itemRow[0]) {
          const item = itemRow[0];
          const size = await sql(
            `SELECT * FROM stock_sizes WHERE id = (SELECT size_id FROM stock_items WHERE id = $1)`,
            [item.item_id]
          );

          const { sqmPerBox, sqmPerTile } = computeSqmValues(
            { piecesPerBox: item.pieces_per_box },
            size[0]
          );

          const isBag = item.unit_of_measure === 'bag' || Number(item.ordered_qty_sqm || 0) <= 0;
          const requestedBagQty = itemUpdate.qtyBags ?? itemUpdate.qty_bags ?? itemUpdate.ordered_qty;
          const requestedRatePerBag = itemUpdate.ratePerBag ?? itemUpdate.rate_per_bag ?? itemUpdate.unit_cost;
          const requestedCostPerSqm = itemUpdate.costPerSqm ?? itemUpdate.cost_per_sqm;
          const requestedDiscount = itemUpdate.discountAmount ?? itemUpdate.discount_amount;

          const newWholeQty = isBag
            ? (requestedBagQty != null ? Number(requestedBagQty || 0) : Number(item.received_whole_qty || 0))
            : (itemUpdate.received_whole_qty != null ? Number(itemUpdate.received_whole_qty) : Number(item.received_whole_qty || 0));
          const newBrokenQty = isBag
            ? 0
            : (itemUpdate.received_broken_qty != null ? Number(itemUpdate.received_broken_qty) : Number(item.received_broken_qty || 0));
          const newOrderedBoxes = requestedBagQty != null
            ? Number(requestedBagQty || 0)
            : (itemUpdate.ordered_qty != null ? Number(itemUpdate.ordered_qty) : Number(item.ordered_qty || 0));
          const costPerSqm = requestedCostPerSqm != null && requestedCostPerSqm !== '' ? Number(requestedCostPerSqm) : item.cost_per_sqm;
          const unitCost = requestedRatePerBag != null && requestedRatePerBag !== '' ? Number(requestedRatePerBag) : item.unit_cost;
          const discountAmount = requestedDiscount != null && requestedDiscount !== '' ? Math.max(0, Number(requestedDiscount)) : Number(item.discount_amount || 0);

          const whole_qty_sqm = sqmPerBox != null ? Number((sqmPerBox * newWholeQty).toFixed(3)) : null;
          const broken_qty_sqm = sqmPerTile != null ? Number((sqmPerTile * newBrokenQty).toFixed(3)) : null;
          const ordered_qty_sqm = !isBag && sqmPerBox != null ? Number((sqmPerBox * newOrderedBoxes).toFixed(3)) : null;
          const total_cost = isBag
            ? Number((newOrderedBoxes * Number(unitCost || 0)).toFixed(2))
            : ordered_qty_sqm != null && costPerSqm
            ? Number((ordered_qty_sqm * costPerSqm).toFixed(2))
            : 0;

          await sql(
            `UPDATE stock_inbound_shipment_items
             SET received_whole_qty = $1,
                 received_broken_qty = $2,
                 ordered_qty = $3,
                 cost_per_sqm = $4,
                 whole_qty_sqm = $5,
                 broken_qty_sqm = $6,
                 ordered_qty_sqm = $7,
                 total_cost = $8,
                 unit_cost = $10,
                 discount_amount = $11,
                 updated_at = NOW()
             WHERE id = $9`,
            [newWholeQty, newBrokenQty, newOrderedBoxes, isBag ? null : costPerSqm, isBag ? null : whole_qty_sqm, isBag ? null : broken_qty_sqm, ordered_qty_sqm, total_cost, itemUpdate.id, unitCost, discountAmount]
          );
        }
      }

    }

    const rows = await sql(
      `UPDATE stock_inbound_shipments
       SET truck_license_plate_snapshot = COALESCE($1, truck_license_plate_snapshot),
           truck_number_snapshot = COALESCE($2, truck_number_snapshot),
           driver_name_snapshot = COALESCE($3, driver_name_snapshot),
           driver_phone_snapshot = COALESCE($4, driver_phone_snapshot),
           notes = COALESCE($5, notes),
           handling_cost_percent = COALESCE($7::numeric, handling_cost_percent),
           fuel_cost_percent = COALESCE($8::numeric, fuel_cost_percent),
           gst_percent = COALESCE($9::numeric, gst_percent),
           freight_weight_kg = COALESCE($10::numeric, freight_weight_kg),
           customer_id = COALESCE($11::bigint, customer_id),
           salesperson_id = COALESCE($12::bigint, salesperson_id),
           destination_location_id = COALESCE($13::bigint, destination_location_id),
           discount_amount = COALESCE($14::numeric, discount_amount),
           updated_at = NOW()
       WHERE id = $6
       RETURNING *`,
      [
        body.truckLicensePlate || null,
        body.truckNumber || null,
        body.driverName || null,
        body.driverPhone || null,
        body.notes || null,
        id,
        body.handlingCostPercent != null && body.handlingCostPercent !== '' ? Number(body.handlingCostPercent) : null,
        body.fuelCostPercent != null && body.fuelCostPercent !== '' ? Number(body.fuelCostPercent) : null,
        body.gstPercent != null ? Number(body.gstPercent) : null,
        body.freightWeightKg != null ? Number(body.freightWeightKg) : null,
        body.customerId ? Number(body.customerId) : null,           // $11
        body.salespersonId ? Number(body.salespersonId) : null,     // $12
        body.destinationLocationId ? Number(body.destinationLocationId) : null, // $13
        body.discountAmount != null && body.discountAmount !== '' ? Number(body.discountAmount) : null, // $14
      ]
    );

    const shouldRecomputeTotals = Boolean(
      body.items ||
      body.handlingCostPercent != null ||
      body.fuelCostPercent != null ||
      body.gstPercent != null ||
      body.discountAmount != null
    );
    const recomputedShipment = shouldRecomputeTotals ? await recomputeInboundShipmentTotals(id) : null;

    return NextResponse.json({ shipment: recomputedShipment || rows[0] });
  } catch (error) {
    // A trip conflict is the operator's to resolve: the form needs the message
    // and the trips in question, not the generic failure text.
    if (error.statusCode === 409) {
      return NextResponse.json({ error: error.message, trips: error.trips || [] }, { status: 409 });
    }
    console.error('Failed to update inbound shipment:', error);
    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
    return NextResponse.json({ error: 'Failed to update shipment', detail: error.message }, { status });
  }
}
