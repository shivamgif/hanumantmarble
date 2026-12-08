import { NextResponse } from 'next/server';
import { ensureDatabaseAvailable, findOrCreateCustomer, generateReference, getStockContext, hasAnyStockRole, normalizeStockRole, notifyUsers, recordTimelineEvent, resolveSourceNotifications, stockRoute } from '@/lib/stock-workflow';
import { sql, withTransaction } from '@/lib/db';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import {
  isPieceSale,
  totalPieces,
  computePieceDecrement,
  computePieceIncrement,
} from '@/lib/stock-piece-balance';
import { toSqft, toPositiveSqft, assertSqftAvailable } from '@/lib/stock-sqft';
import { netRevenueExpr, sellerFilter } from '@/lib/stock-analytics-sql.mjs';
import { showroomHint } from '@/lib/stock-showroom';
import { dispatchFitsInvoice, editedLine, fitsQuantity, leftToSend, shipmentLines } from '@/lib/delivery.mjs';
import { lockSent } from '@/lib/sales-invoices';

async function loadShipmentWithItems(id) {
  const schemaCaps = await getStockSchemaCapabilities();
  const salespersonUserSelect = schemaCaps.hasOutboundSalespersonUserId
    ? `sos.salesperson_user_id,
            spu.name AS salesperson_user_name,
            spu.division_id AS salesperson_user_division_id,
            sd.name AS salesperson_user_division_name,`
    : `NULL::bigint AS salesperson_user_id,
            NULL::text AS salesperson_user_name,
            NULL::bigint AS salesperson_user_division_id,
            NULL::text AS salesperson_user_division_name,`;
  const salespersonUserJoins = schemaCaps.hasOutboundSalespersonUserId
    ? `LEFT JOIN stock_app_users spu ON spu.id = sos.salesperson_user_id
     LEFT JOIN stock_divisions sd ON sd.id = spu.division_id`
    : '';

  const netRevenue = netRevenueExpr(schemaCaps, 'osi', 'i');
  const salespersonNameExpr = schemaCaps.hasOutboundSalespersonUserId
    ? 'COALESCE(spu.name, sp.name)'
    : 'sp.name';

  const shipmentRows = await sql(
    `SELECT sos.*,
            sos.truck_license_plate_snapshot AS truck_license_plate,
            sos.driver_name_snapshot AS driver_name,
            c.name AS customer_name,
            c.phone AS customer_phone_number,
            ${salespersonNameExpr} AS salesperson_name,
            ${salespersonUserSelect}
            COALESCE(agg.total_whole_qty, 0) AS total_whole_qty,
            COALESCE(agg.total_broken_qty, 0) AS total_broken_qty,
            COALESCE(agg.total_return_whole_qty, 0) AS total_return_whole_qty,
            COALESCE(agg.total_return_broken_qty, 0) AS total_return_broken_qty,
            COALESCE(agg.total_selling_price_excl, 0) AS total_selling_price_excl
     FROM stock_outbound_shipments sos
     LEFT JOIN stock_customers c ON c.id = sos.customer_id
     LEFT JOIN stock_sales_people sp ON sp.id = sos.salesperson_id
     ${salespersonUserJoins}
     LEFT JOIN (
       SELECT osi.outbound_shipment_id,
              SUM(osi.loaded_whole_qty) AS total_whole_qty,
              SUM(osi.loaded_broken_qty) AS total_broken_qty,
              SUM(osi.returned_whole_qty) AS total_return_whole_qty,
              SUM(osi.returned_broken_qty) AS total_return_broken_qty,
              -- Must equal the sum of the line amounts the preview sheet prints,
              -- which bill whole units (square feet for stone) and never broken
              -- pieces. The old formula charged broken pieces at the box rate and
              -- valued every stone line at zero.
              COALESCE(SUM(${netRevenue}), 0) AS total_selling_price_excl
       FROM stock_outbound_shipment_items osi
       JOIN stock_items i ON i.id = osi.item_id
       WHERE osi.outbound_shipment_id = $1
       GROUP BY osi.outbound_shipment_id
     ) agg ON agg.outbound_shipment_id = sos.id
     WHERE sos.id = $1
     LIMIT 1`,
    [id]
  );
  const shipment = shipmentRows[0] || null;

  if (!shipment) {
    return { shipment: null, items: [] };
  }

  const items = await sql(
    `SELECT soi.*, i.sku, i.name AS item_name, i.unit_of_measure,
            ${schemaCaps.hasStockItemsWeightPerUnitKg ? 'i.weight_per_unit_kg,' : 'NULL AS weight_per_unit_kg,'}
            t.name AS type_name,
            i.finish,
            sz.label AS size_label,
            ${schemaCaps.hasStoneSqft
              ? `(SELECT isi.slab_size_label FROM stock_inbound_shipment_items isi
                   WHERE isi.item_id = i.id AND isi.slab_size_label IS NOT NULL
                   ORDER BY isi.id DESC LIMIT 1) AS slab_size_label,`
              : 'NULL::text AS slab_size_label,'}
            i.current_whole_qty, i.current_broken_qty
     FROM stock_outbound_shipment_items soi
     JOIN stock_items i ON i.id = soi.item_id
     LEFT JOIN stock_types t ON t.id = i.type_id
     LEFT JOIN stock_sizes sz ON sz.id = i.size_id
     WHERE soi.outbound_shipment_id = $1
     ORDER BY soi.created_at ASC`,
    [id]
  );

  return { shipment, items };
}

function toPositiveInteger(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function createValidationError(message, reasonCode) {
  const error = new Error(message);
  error.statusCode = 400;
  error.reasonCode = reasonCode;
  return error;
}

async function resolveDispatchSalespersonUserTx(tx, body) {
  const salespersonUserId = Number(body.salespersonUserId || 0);
  if (!salespersonUserId || !Number.isFinite(salespersonUserId)) {
    throw createValidationError('Select a salesperson from the list.', 'salesperson_missing');
  }

  // Must match the dropdown in /api/stock/form-suggestions, or a name the form
  // offered gets rejected on save.
  const schemaCaps = await getStockSchemaCapabilities();
  const rows = await tx(
    `SELECT u.id, u.name,
       ARRAY_AGG(ud.division_id) FILTER (WHERE ud.division_id IS NOT NULL) AS division_ids,
       STRING_AGG(d.name, ', ' ORDER BY d.name) AS division_names
     FROM stock_app_users u
     LEFT JOIN stock_user_divisions ud ON ud.user_id = u.id
     LEFT JOIN stock_divisions d ON d.id = ud.division_id
     WHERE u.id = $1
       AND ${sellerFilter(schemaCaps, 'u')}
       AND u.status = 'active'
     GROUP BY u.id
     LIMIT 1`,
    [salespersonUserId]
  );

  const salespersonUser = rows[0] || null;
  if (!salespersonUser) {
    throw createValidationError('Selected salesperson is invalid or inactive.', 'salesperson_invalid');
  }
  if (!salespersonUser.division_ids?.length) {
    throw createValidationError('Selected salesperson has no division assigned.', 'salesperson_division_missing');
  }

  return salespersonUser;
}

async function validateDispatchDivisionIntegrityTx(tx, items, salespersonUser) {
  const itemIds = items.map((item) => Number(item.itemId)).filter(Boolean);
  const itemRows = itemIds.length
    ? await tx(
        `SELECT i.id, i.division_id, d.name AS division_name
         FROM stock_items i
         LEFT JOIN stock_divisions d ON d.id = i.division_id
         WHERE i.id = ANY($1::bigint[])`,
        [itemIds]
      )
    : [];

  if (itemRows.length !== itemIds.length) {
    throw createValidationError('One or more dispatch items could not be resolved.', 'item_not_found');
  }

  const rowById = new Map(itemRows.map((row) => [Number(row.id), row]));
  const orderedRows = itemIds.map((id) => rowById.get(id));
  if (orderedRows.some((row) => !row?.division_id)) {
    throw createValidationError('Each dispatch item must belong to a division.', 'item_division_missing');
  }

  const itemDivisionIds = [...new Set(orderedRows.map((row) => Number(row.division_id)))];

  const salespersonDivisionIds = (salespersonUser.division_ids || []).map(Number);
  const unauthorizedDivisions = itemDivisionIds.filter((divId) => !salespersonDivisionIds.includes(divId));
  if (unauthorizedDivisions.length > 0) {
    throw createValidationError('Dispatch items contain divisions not assigned to this salesperson.', 'division_mismatch');
  }

  return {
    itemIds,
    itemDivisionIds,
    itemDivisionNames: [...new Set(orderedRows.map((row) => row.division_name || `Division ${row.division_id}`))],
    salespersonDivisionIds,
    salespersonDivisionNames: salespersonUser.division_names || null,
  };
}

async function recordDivisionValidationTimeline({
  appUser,
  entityId = null,
  shipmentNumber = null,
  outcome,
  reasonCode = null,
  salespersonUser = null,
  validation = null,
}) {
  try {
    await withTransaction(async () => {
      await recordTimelineEvent({
        eventType: 'other',
        entityType: 'outbound_shipment',
        entityId,
        summary: `Dispatch division validation ${outcome}`,
        details: {
          division_validation: outcome,
          reason_code: reasonCode,
          shipmentNumber,
          actor: {
            userId: appUser?.id || null,
            role: normalizeStockRole(appUser?.role),
            email: appUser?.email || null,
          },
          salesperson: salespersonUser ? {
            id: Number(salespersonUser.id),
            name: salespersonUser.name,
            divisionIds: (salespersonUser.division_ids || []).map(Number),
            divisionNames: salespersonUser.division_names || null,
          } : null,
          itemIds: validation?.itemIds || [],
          itemDivisionIds: validation?.itemDivisionIds || [],
          itemDivisionNames: validation?.itemDivisionNames || [],
        },
        userId: appUser?.id || null,
      });
    });
  } catch (error) {
    console.error('Failed to record dispatch division validation timeline:', error);
  }
}

// The outcome of a dispatch goes only to the people it belongs to: its
// salesperson and whoever submitted it. Other approvers' "needs approval"
// entries for it are cleared first.
async function notifyDispatchOwners(shipment, appUser, session, messageText) {
  if (!shipment) return;
  await resolveSourceNotifications('stock_outbound_shipments', shipment.id);
  await notifyUsers({
    userIds: [shipment.salesperson_user_id, shipment.submitted_by_user_id],
    actorId: appUser?.id,
    eventType: 'outbound_dispatch',
    messageText,
    sourceTable: 'stock_outbound_shipments',
    sourceId: shipment.id,
    createdBy: session.user.email,
  });
}

async function applyShipmentApproval(shipmentId, session, appUser, idempotencyKey) {
  return withTransaction(async (tx) => {
    // Serialize approval for the same shipment to prevent concurrent decrements.
    await tx(
      `SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`,
      [`stock_outbound_approval:${shipmentId}`]
    );

    const shipmentRows = await tx(
      `SELECT *
       FROM stock_outbound_shipments
       WHERE id = $1
       LIMIT 1
       FOR UPDATE`,
      [shipmentId]
    );

    const shipment = shipmentRows[0] || null;

    if (!shipment) {
      throw new Error('Shipment not found');
    }

    // Goods worth more than the business's e-way bill threshold cannot leave
    // without one; approval is the point the truck is cleared to go.
    if (shipment.sales_invoice_id && !shipment.ewb_no && shipment.approval_status !== 'approved') {
      const [invoice] = await tx(
        `SELECT si.invoice_number, si.grand_total, b.ewb_threshold
         FROM stock_sales_invoices si JOIN stock_businesses b ON b.id = si.business_id
         WHERE si.id = $1`,
        [shipment.sales_invoice_id]
      );
      if (invoice && Number(invoice.grand_total) > Number(invoice.ewb_threshold ?? 50000)) {
        const err = new Error(`Invoice ${invoice.invoice_number} is over ₹${Number(invoice.ewb_threshold ?? 50000).toLocaleString('en-IN')}: record its e-way bill number before approving.`);
        err.statusCode = 409;
        throw err;
      }
    }

    const issueCaps = await getStockSchemaCapabilities();
    const items = await tx(
      `SELECT soi.*, i.sku, i.name AS item_name, i.unit_of_measure,
              i.current_whole_qty, i.current_broken_qty,
              ${issueCaps.hasStoneSqft ? 'i.current_sqft' : '0 AS current_sqft'},
              i.pieces_per_box, i.current_piece_remainder, i.current_broken_piece_remainder
       FROM stock_outbound_shipment_items soi
       JOIN stock_items i ON i.id = soi.item_id
       WHERE soi.outbound_shipment_id = $1
       ORDER BY soi.created_at ASC
       FOR UPDATE OF i`,
      [shipmentId]
    );

    if (shipment.approval_status === 'approved') {
      return { shipment, items, idempotent: true, idempotencyKey };
    }

    // A rejected dispatch approved after all, once its goods went on another truck.
    if (shipment.sales_invoice_id) {
      const sent = await lockSent(tx, shipment.sales_invoice_id, shipment.id);
      const [invoice] = await tx('SELECT invoice_number, items FROM stock_sales_invoices WHERE id = $1', [shipment.sales_invoice_id]);
      if (!fitsQuantity(leftToSend(invoice.items, sent), shipmentLines(items))) {
        throw Object.assign(new Error(`Invoice ${invoice.invoice_number} does not have this much left to send. Edit the quantities first.`), { statusCode: 409 });
      }
    }

    const batchPromises = [];

    for (const item of items) {
      const wholeToIssue = toPositiveInteger(item.loaded_whole_qty);
      const brokenToIssue = toPositiveInteger(item.loaded_broken_qty);
      // Stone rows carry their quantity in qty_sqft and leave loaded_whole_qty
      // at 0, so the piece/box branches below no-op for them.
      const sqftToIssue = issueCaps.hasStoneSqft ? toPositiveSqft(item.qty_sqft) : 0;

      if (sqftToIssue > 0) {
        assertSqftAvailable({
          requested: sqftToIssue,
          available: item.current_sqft,
          sku: item.sku,
        });
        const sqftUpdateRows = await tx(
          `UPDATE stock_items
             SET current_sqft = current_sqft - $1,
                 updated_at = NOW()
           WHERE id = $2
             AND current_sqft >= $1
           RETURNING id`,
          [sqftToIssue, item.item_id]
        );
        if (!sqftUpdateRows[0]) {
          throw new Error(`Insufficient stock for ${item.sku}. Race condition detected.`);
        }
      }

      if (wholeToIssue > 0) {
        const ppb = Number(item.pieces_per_box || 0);
        const pieceMode = isPieceSale(item.sell_unit, ppb);

        if (pieceMode) {
          const availPieces = totalPieces(item.current_whole_qty, item.current_piece_remainder, ppb);
          if (availPieces < wholeToIssue) {
            throw new Error(`Insufficient stock for ${item.sku}: need ${wholeToIssue} pieces, have ${availPieces}`);
          }
          const { boxDelta, remainderTarget } = computePieceDecrement({
            pieces: wholeToIssue,
            currentWholeQty: item.current_whole_qty,
            currentPieceRemainder: item.current_piece_remainder,
            piecesPerBox: ppb,
          });
          const wholeUpdateRows = await tx(
            `UPDATE stock_items
             SET current_whole_qty = current_whole_qty - $1,
                 current_piece_remainder = $2,
                 updated_at = NOW()
             WHERE id = $3
               AND current_whole_qty >= $1
             RETURNING id`,
            [boxDelta, remainderTarget, item.item_id]
          );
          if (!wholeUpdateRows[0]) {
            throw new Error(`Insufficient whole stock for ${item.sku}. Race condition detected.`);
          }
        } else {
          if (Number(item.current_whole_qty || 0) < wholeToIssue) {
            throw new Error(`Insufficient whole stock for ${item.sku}`);
          }
          const wholeUpdateRows = await tx(
            `UPDATE stock_items
             SET current_whole_qty = current_whole_qty - $1,
                 updated_at = NOW()
             WHERE id = $2
               AND current_whole_qty >= $1
             RETURNING id`,
            [wholeToIssue, item.item_id]
          );
          if (!wholeUpdateRows[0]) {
            throw new Error(`Insufficient whole stock for ${item.sku}. Race condition detected.`);
          }
        }

        batchPromises.push(tx(
          `INSERT INTO stock_movements (
            movement_number, movement_type, direction, item_id, quantity, tile_condition,
            source_type, source_id, reference_number, notes, created_by
          ) VALUES ($1, 'sale_issue', 'out', $2, $3, 'whole', 'outbound_shipment', $4, $5, $6, $7)`,
          [
            `MOV-${shipment.shipment_number}-${item.item_id}-W`,
            item.item_id,
            wholeToIssue,
            shipment.id,
            shipment.invoice_number || shipment.gatepass_number || shipment.shipment_number,
            `Dispatch approved for ${shipment.shipment_number}`,
            session.user.email,
          ]
        ));
      }

      if (brokenToIssue > 0) {
        const ppbB = Number(item.pieces_per_box || 0);
        const pieceModeB = isPieceSale(item.sell_unit, ppbB);

        if (pieceModeB) {
          const availPieces = totalPieces(item.current_broken_qty, item.current_broken_piece_remainder, ppbB);
          if (availPieces < brokenToIssue) {
            throw new Error(`Insufficient broken stock for ${item.sku}: need ${brokenToIssue} pieces, have ${availPieces}`);
          }
          const { boxDelta, remainderTarget } = computePieceDecrement({
            pieces: brokenToIssue,
            currentWholeQty: item.current_broken_qty,
            currentPieceRemainder: item.current_broken_piece_remainder,
            piecesPerBox: ppbB,
          });
          const brokenUpdateRows = await tx(
            `UPDATE stock_items
             SET current_broken_qty = current_broken_qty - $1,
                 current_broken_piece_remainder = $2,
                 updated_at = NOW()
             WHERE id = $3
               AND current_broken_qty >= $1
             RETURNING id`,
            [boxDelta, remainderTarget, item.item_id]
          );
          if (!brokenUpdateRows[0]) {
            throw new Error(`Insufficient broken stock for ${item.sku}. Race condition detected.`);
          }
        } else {
          if (Number(item.current_broken_qty || 0) < brokenToIssue) {
            throw new Error(`Insufficient broken stock for ${item.sku}`);
          }
          const brokenUpdateRows = await tx(
            `UPDATE stock_items
             SET current_broken_qty = current_broken_qty - $1,
                 updated_at = NOW()
             WHERE id = $2
               AND current_broken_qty >= $1
             RETURNING id`,
            [brokenToIssue, item.item_id]
          );
          if (!brokenUpdateRows[0]) {
            throw new Error(`Insufficient broken stock for ${item.sku}. Race condition detected.`);
          }
        }

        batchPromises.push(tx(
          `INSERT INTO stock_movements (
            movement_number, movement_type, direction, item_id, quantity, tile_condition,
            source_type, source_id, reference_number, notes, created_by
          ) VALUES ($1, 'sale_issue', 'out', $2, $3, 'broken', 'outbound_shipment', $4, $5, $6, $7)`,
          [
            `MOV-${shipment.shipment_number}-${item.item_id}-B`,
            item.item_id,
            brokenToIssue,
            shipment.id,
            shipment.invoice_number || shipment.gatepass_number || shipment.shipment_number,
            `Dispatch approved for ${shipment.shipment_number}`,
            session.user.email,
          ]
        ));
      }
    }

    await Promise.all(batchPromises);

    const updatedRows = await tx(
      `UPDATE stock_outbound_shipments
       SET approval_status = 'approved',
           status = 'dispatched',
           approved_at = NOW(),
           approved_by_user_id = $1,
           reviewed_at = COALESCE(reviewed_at, NOW()),
           reviewed_by_user_id = COALESCE(reviewed_by_user_id, $1),
           updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [appUser?.id || null, shipmentId]
    );

    return { shipment: updatedRows[0], items, idempotent: false, idempotencyKey };
  });
}

export const GET = stockRoute(async function GET(request, context) {
  const { session, appUser } = await getStockContext(request);

  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await ensureDatabaseAvailable())) return NextResponse.json({ error: 'Database not configured yet.' }, { status: 503 });
  if (!hasAnyStockRole(appUser, ['admin', 'manager', 'stock_maintainer', 'salesperson'])) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const includeDocs = searchParams.get('includeDocs') === 'true';

    const { shipment, items } = await loadShipmentWithItems(id);

    let documents = [];
    if (includeDocs) {
      documents = await sql(
        `SELECT id, document_type, file_name, file_url, document_number, created_at, notes, mime_type
         FROM stock_documents
         WHERE entity_type = 'outbound_shipment' AND entity_id = $1
         ORDER BY created_at DESC LIMIT 20`,
        [id]
      );
    }

    return NextResponse.json({ shipment, items, documents });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to load shipment', detail: error.message }, { status: 500 });
  }
});

export const PATCH = stockRoute(async function PATCH(request, context) {
  const { session, appUser } = await getStockContext(request);
  let shipmentIdForLogging = null;

  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await ensureDatabaseAvailable())) return NextResponse.json({ error: 'Database not configured yet.' }, { status: 503 });
  if (!hasAnyStockRole(appUser, ['admin', 'manager'])) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    const { id } = await context.params;
    shipmentIdForLogging = id;
    const body = await request.json();
    const action = body.action || 'update';

    if (action === 'approve') {
      const requestIdempotencyKey = String(
        body?.idempotencyKey || request.headers.get('x-idempotency-key') || `outbound-shipment-${id}`
      ).trim();

      const result = await applyShipmentApproval(id, session, appUser, requestIdempotencyKey);
      const warnings = [];

      try {
        await withTransaction(async () => {
          await recordTimelineEvent({
            eventType: 'outbound_approved',
            entityType: 'outbound_shipment',
            entityId: id,
            summary: 'Outbound shipment approved',
            details: { shipmentId: id },
            userId: appUser?.id || null,
          });
        });
      } catch (timelineError) {
        console.error('Failed to record outbound approval timeline event:', timelineError);
        warnings.push('Timeline entry could not be saved.');
      }

      if (!result.idempotent) {
        await notifyDispatchOwners(result.shipment, appUser, session, `Dispatch ${result.shipment.shipment_number} approved.`);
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
      const rows = await sql(
        `UPDATE stock_outbound_shipments
         SET approval_status = 'rejected',
             status = 'cancelled',
             approval_notes = $1,
             reviewed_at = NOW(),
             reviewed_by_user_id = $2,
             updated_at = NOW()
         WHERE id = $3 AND approval_status <> 'approved'
         RETURNING *`,
        [body.notes || null, appUser?.id || null, id]
      );
      // Approval already took the stock out; rejecting would leave it out with no dispatch to show for it.
      if (!rows[0]) {
        const found = await sql('SELECT 1 FROM stock_outbound_shipments WHERE id = $1', [id]);
        return found.length
          ? NextResponse.json({ error: 'Approved dispatch: record a return instead.' }, { status: 409 })
          : NextResponse.json({ error: 'Shipment not found' }, { status: 404 });
      }

      await recordTimelineEvent({
        eventType: 'change_rejected',
        entityType: 'outbound_shipment',
        entityId: id,
        summary: 'Outbound shipment rejected',
        details: { notes: body.notes || null },
        userId: appUser?.id || null,
      });
      await notifyDispatchOwners(rows[0], appUser, session,
        `Dispatch ${rows[0]?.shipment_number || ''} rejected${body.notes ? `: ${body.notes}` : '.'}`);

      return NextResponse.json({ shipment: rows[0] });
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
        ) VALUES ($1, 'outbound_shipment', $2, 'correct', $3, $4, $5, $6, $7, $8, TRUE)
        RETURNING *`,
        [
          generateReference('CHR'),
          id,
          JSON.stringify(body.requestedChanges || {}),
          JSON.stringify(body.originalSnapshot || {}),
          body.reason || 'Requested dispatch correction',
          appUser?.id || null,
          appUser?.name || session.user.name || session.user.email,
          body.priority || 'normal',
        ]
      );

      const rows = await sql(
        `UPDATE stock_outbound_shipments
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
        entityType: 'outbound_shipment',
        entityId: id,
        summary: 'Change requested for outbound shipment',
        details: { requestId: changeRequestRows[0].id },
        userId: appUser?.id || null,
      });
      await notifyDispatchOwners(rows[0], appUser, session,
        `Changes requested on dispatch ${rows[0]?.shipment_number || ''}: ${body.reason || 'see the dispatch'}`);

      return NextResponse.json({ shipment: rows[0], changeRequest: changeRequestRows[0] });
    }

    if (action === 'update_payment') {
      const { paymentStatus } = body;
      if (!paymentStatus) {
        return NextResponse.json({ error: 'paymentStatus is required' }, { status: 400 });
      }
      const rows = await sql(
        `UPDATE stock_outbound_shipments
         SET payment_status = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [paymentStatus, id]
      );
      if (!rows[0]) return NextResponse.json({ error: 'Shipment not found' }, { status: 404 });
      await recordTimelineEvent({
        eventType: 'other',
        entityType: 'outbound_shipment',
        entityId: id,
        summary: `Payment status updated to ${paymentStatus}`,
        details: { paymentStatus },
        userId: appUser?.id || null,
      });
      return NextResponse.json({ shipment: rows[0] });
    }

    const result = await withTransaction(async (tx) => {
      const schemaCaps = await getStockSchemaCapabilities();
      // Mutability guard: approved outbound shipments have already deducted stock.
      // Post-approval, only return-qty edits are permitted; they credit stock back via delta.
      const existingRows = await tx(
        `SELECT id, approval_status, locked_at, shipment_number, invoice_number
                ${schemaCaps.hasSalesInvoices ? ', sales_invoice_id' : ''}
         FROM stock_outbound_shipments WHERE id = $1 FOR UPDATE`,
        [id]
      );
      const existing = existingRows[0];
      if (!existing) {
        throw new Error('Shipment not found');
      }
      if (existing.approval_status === 'approved' || existing.locked_at) {
        if (!Array.isArray(body.items)) {
          const err = new Error('Cannot modify an approved or locked outbound shipment');
          err.statusCode = 409;
          throw err;
        }

        const editCaps = await getStockSchemaCapabilities();
        const currentItems = await tx(
          `SELECT soi.id, soi.item_id, soi.loaded_whole_qty, soi.loaded_broken_qty,
                  soi.returned_whole_qty, soi.returned_broken_qty, soi.sell_unit,
                  ${editCaps.hasStoneSqft ? 'soi.qty_sqft, soi.returned_qty_sqft, i.current_sqft' : '0 AS qty_sqft, 0 AS returned_qty_sqft, 0 AS current_sqft'},
                  i.pieces_per_box, i.current_whole_qty, i.current_piece_remainder,
                  i.current_broken_qty, i.current_broken_piece_remainder
           FROM stock_outbound_shipment_items soi
           JOIN stock_items i ON i.id = soi.item_id
           WHERE soi.outbound_shipment_id = $1
           FOR UPDATE OF soi, i`,
          [id]
        );
        const byItemId = new Map(currentItems.map((row) => [Number(row.item_id), row]));
        const submittedIds = body.items
          .map((it) => Number(it.itemId))
          .filter((n) => Number.isFinite(n) && n > 0);
        const submittedSet = new Set(submittedIds);
        if (submittedSet.size !== currentItems.length
            || [...submittedSet].some((itemId) => !byItemId.has(itemId))) {
          const err = new Error('Cannot add or remove items on an approved dispatch; only return quantities may be updated');
          err.statusCode = 409;
          throw err;
        }

        // A return lowers what the bill is worth. If it was already settled, the
        // difference is now owed back to the customer, so the bill stops being
        // "paid" until someone confirms the refund with the existing Mark Paid.
        let creditedBack = false;

        for (const it of body.items) {
          const existingRow = byItemId.get(Number(it.itemId));
          if (!existingRow) continue;

          const loadedWhole = Number(existingRow.loaded_whole_qty || 0);
          const loadedBroken = Number(existingRow.loaded_broken_qty || 0);
          const isBagItem = it.itemCategory === 'bag';
          const isStoneItem = editCaps.hasStoneSqft
            && (it.itemCategory === 'stone' || toSqft(existingRow.qty_sqft) > 0);

          // Stone returns are fractional sqft and move current_sqft, not the
          // integer box/piece columns. Handled here, then `continue` — the
          // piece/box delta logic below does not apply.
          if (isStoneItem) {
            const loadedSqft = toSqft(existingRow.qty_sqft);
            const newSqftReturn = toPositiveSqft(it.returnQtySqft ?? it.returnWholeQty);
            if (newSqftReturn > loadedSqft) {
              const err = new Error(`Return qty ${newSqftReturn} sqft exceeds loaded ${loadedSqft} sqft`);
              err.statusCode = 400;
              throw err;
            }
            const deltaSqft = toSqft(newSqftReturn - toSqft(existingRow.returned_qty_sqft));
            if (deltaSqft > 0) creditedBack = true;
            if (deltaSqft !== 0) {
              const rows = await tx(
                `UPDATE stock_items
                   SET current_sqft = current_sqft + $1,
                       updated_at = NOW()
                 WHERE id = $2
                   AND current_sqft + $1 >= 0
                 RETURNING id`,
                [deltaSqft, existingRow.item_id]
              );
              if (!rows[0]) {
                const err = new Error(`Stock adjustment for item ${existingRow.item_id} would go negative`);
                err.statusCode = 400;
                throw err;
              }
            }
            await tx(
              `UPDATE stock_outbound_shipment_items
                 SET returned_qty_sqft = $1, updated_at = NOW()
               WHERE id = $2`,
              [newSqftReturn, existingRow.id]
            );
            continue;
          }

          const newWholeReturn = isBagItem
            ? toPositiveInteger(it.returnQtyBags ?? it.returnWholeQty)
            : toPositiveInteger(it.returnWholeQty);
          const newBrokenReturn = isBagItem ? 0 : toPositiveInteger(it.returnBrokenQty);

          // Disallow loaded-qty mutation on approved dispatches
          if (it.loadedWholeQty != null) {
            const submittedLoadedWhole = isBagItem
              ? toPositiveInteger(it.qtyBags)
              : toPositiveInteger(it.loadedWholeQty);
            if (submittedLoadedWhole !== loadedWhole) {
              const err = new Error('Cannot change loaded quantity on an approved dispatch');
              err.statusCode = 409;
              throw err;
            }
          }
          if (it.loadedBrokenQty != null && !isBagItem) {
            if (toPositiveInteger(it.loadedBrokenQty) !== loadedBroken) {
              const err = new Error('Cannot change loaded quantity on an approved dispatch');
              err.statusCode = 409;
              throw err;
            }
          }

          if (newWholeReturn > loadedWhole) {
            const err = new Error(`Return whole qty ${newWholeReturn} exceeds loaded ${loadedWhole}`);
            err.statusCode = 400;
            throw err;
          }
          // A tile loaded whole can come back broken (damaged in transit), so the
          // broken return is capped against the whole+broken total, not against
          // loaded_broken alone. Only the reverse is impossible: broken tiles
          // cannot come back whole, which the newWholeReturn cap above still blocks.
          if (newWholeReturn + newBrokenReturn > loadedWhole + loadedBroken) {
            const err = new Error(`Return qty ${newWholeReturn + newBrokenReturn} exceeds loaded ${loadedWhole + loadedBroken}`);
            err.statusCode = 400;
            throw err;
          }

          const oldWholeReturn = Number(existingRow.returned_whole_qty || 0);
          const oldBrokenReturn = Number(existingRow.returned_broken_qty || 0);
          const deltaWhole = newWholeReturn - oldWholeReturn;
          const deltaBroken = newBrokenReturn - oldBrokenReturn;
          if (deltaWhole > 0 || deltaBroken > 0) creditedBack = true;

          if (deltaWhole !== 0) {
            const ppb = Number(existingRow.pieces_per_box || 0);
            const pieceMode = isPieceSale(existingRow.sell_unit, ppb);

            if (pieceMode) {
              // deltaWhole here is a piece-count delta. Positive = additional return (credit pieces back),
              // negative = return reduced (re-debit pieces).
              let boxAdj = 0;
              let newRemainder = Number(existingRow.current_piece_remainder || 0);
              if (deltaWhole > 0) {
                const inc = computePieceIncrement({
                  pieces: deltaWhole,
                  currentWholeQty: existingRow.current_whole_qty,
                  currentPieceRemainder: existingRow.current_piece_remainder,
                  piecesPerBox: ppb,
                });
                boxAdj = inc.boxDelta;
                newRemainder = inc.remainderTarget;
                const rows = await tx(
                  `UPDATE stock_items
                   SET current_whole_qty = current_whole_qty + $1,
                       current_piece_remainder = $2,
                       updated_at = NOW()
                   WHERE id = $3
                   RETURNING id`,
                  [boxAdj, newRemainder, existingRow.item_id]
                );
                if (!rows[0]) {
                  const err = new Error(`Stock adjustment for item ${existingRow.item_id} failed`);
                  err.statusCode = 400;
                  throw err;
                }
              } else {
                const availPieces = totalPieces(existingRow.current_whole_qty, existingRow.current_piece_remainder, ppb);
                const needed = -deltaWhole;
                if (availPieces < needed) {
                  const err = new Error(`Stock adjustment for item ${existingRow.item_id} would go negative`);
                  err.statusCode = 400;
                  throw err;
                }
                const dec = computePieceDecrement({
                  pieces: needed,
                  currentWholeQty: existingRow.current_whole_qty,
                  currentPieceRemainder: existingRow.current_piece_remainder,
                  piecesPerBox: ppb,
                });
                boxAdj = -dec.boxDelta;
                newRemainder = dec.remainderTarget;
                const rows = await tx(
                  `UPDATE stock_items
                   SET current_whole_qty = current_whole_qty + $1,
                       current_piece_remainder = $2,
                       updated_at = NOW()
                   WHERE id = $3 AND current_whole_qty + $1 >= 0
                   RETURNING id`,
                  [boxAdj, newRemainder, existingRow.item_id]
                );
                if (!rows[0]) {
                  const err = new Error(`Stock adjustment for item ${existingRow.item_id} would go negative`);
                  err.statusCode = 400;
                  throw err;
                }
              }
            } else {
              const rows = await tx(
                `UPDATE stock_items
                 SET current_whole_qty = current_whole_qty + $1,
                     updated_at = NOW()
                 WHERE id = $2 AND current_whole_qty + $1 >= 0
                 RETURNING id`,
                [deltaWhole, existingRow.item_id]
              );
              if (!rows[0]) {
                const err = new Error(`Stock adjustment for item ${existingRow.item_id} would go negative`);
                err.statusCode = 400;
                throw err;
              }
            }

            await tx(
              `INSERT INTO stock_movements (
                movement_number, movement_type, direction, item_id, quantity, tile_condition,
                source_type, source_id, reference_number, notes, created_by
              ) VALUES ($1, $2, $3, $4, $5, 'whole', 'outbound_shipment', $6, $7, $8, $9)`,
              [
                `MOV-RET-${existing.shipment_number || id}-${existingRow.item_id}-W-${Date.now()}`,
                deltaWhole > 0 ? 'return_in' : 'return_out',
                deltaWhole > 0 ? 'in' : 'out',
                existingRow.item_id,
                Math.abs(deltaWhole),
                id,
                existing.invoice_number || existing.shipment_number || null,
                `Return adjustment for dispatch ${existing.shipment_number || id}`,
                appUser?.email || null,
              ]
            );
          }

          if (deltaBroken !== 0) {
            const ppbB = Number(existingRow.pieces_per_box || 0);
            const pieceModeB = isPieceSale(existingRow.sell_unit, ppbB);

            if (pieceModeB) {
              let boxAdj = 0;
              let newRem = Number(existingRow.current_broken_piece_remainder || 0);
              if (deltaBroken > 0) {
                const inc = computePieceIncrement({
                  pieces: deltaBroken,
                  currentWholeQty: existingRow.current_broken_qty,
                  currentPieceRemainder: existingRow.current_broken_piece_remainder,
                  piecesPerBox: ppbB,
                });
                boxAdj = inc.boxDelta;
                newRem = inc.remainderTarget;
                const rows = await tx(
                  `UPDATE stock_items
                   SET current_broken_qty = current_broken_qty + $1,
                       current_broken_piece_remainder = $2,
                       updated_at = NOW()
                   WHERE id = $3
                   RETURNING id`,
                  [boxAdj, newRem, existingRow.item_id]
                );
                if (!rows[0]) {
                  const err = new Error(`Stock adjustment for item ${existingRow.item_id} failed`);
                  err.statusCode = 400;
                  throw err;
                }
              } else {
                const availPieces = totalPieces(existingRow.current_broken_qty, existingRow.current_broken_piece_remainder, ppbB);
                const needed = -deltaBroken;
                if (availPieces < needed) {
                  const err = new Error(`Stock adjustment for item ${existingRow.item_id} would go negative`);
                  err.statusCode = 400;
                  throw err;
                }
                const dec = computePieceDecrement({
                  pieces: needed,
                  currentWholeQty: existingRow.current_broken_qty,
                  currentPieceRemainder: existingRow.current_broken_piece_remainder,
                  piecesPerBox: ppbB,
                });
                boxAdj = -dec.boxDelta;
                newRem = dec.remainderTarget;
                const rows = await tx(
                  `UPDATE stock_items
                   SET current_broken_qty = current_broken_qty + $1,
                       current_broken_piece_remainder = $2,
                       updated_at = NOW()
                   WHERE id = $3 AND current_broken_qty + $1 >= 0
                   RETURNING id`,
                  [boxAdj, newRem, existingRow.item_id]
                );
                if (!rows[0]) {
                  const err = new Error(`Stock adjustment for item ${existingRow.item_id} would go negative`);
                  err.statusCode = 400;
                  throw err;
                }
              }
            } else {
              const rows = await tx(
                `UPDATE stock_items
                 SET current_broken_qty = current_broken_qty + $1,
                     updated_at = NOW()
                 WHERE id = $2 AND current_broken_qty + $1 >= 0
                 RETURNING id`,
                [deltaBroken, existingRow.item_id]
              );
              if (!rows[0]) {
                const err = new Error(`Stock adjustment for item ${existingRow.item_id} would go negative`);
                err.statusCode = 400;
                throw err;
              }
            }
            await tx(
              `INSERT INTO stock_movements (
                movement_number, movement_type, direction, item_id, quantity, tile_condition,
                source_type, source_id, reference_number, notes, created_by
              ) VALUES ($1, $2, $3, $4, $5, 'broken', 'outbound_shipment', $6, $7, $8, $9)`,
              [
                `MOV-RET-${existing.shipment_number || id}-${existingRow.item_id}-B-${Date.now()}`,
                deltaBroken > 0 ? 'return_in' : 'return_out',
                deltaBroken > 0 ? 'in' : 'out',
                existingRow.item_id,
                Math.abs(deltaBroken),
                id,
                existing.invoice_number || existing.shipment_number || null,
                `Return adjustment for dispatch ${existing.shipment_number || id}`,
                appUser?.email || null,
              ]
            );
          }

          if (deltaWhole !== 0 || deltaBroken !== 0) {
            await tx(
              `UPDATE stock_outbound_shipment_items
               SET returned_whole_qty = $1,
                   returned_broken_qty = $2,
                   updated_at = NOW()
               WHERE id = $3`,
              [newWholeReturn, newBrokenReturn, existingRow.id]
            );
          }
        }

        if (creditedBack) {
          await tx(
            `UPDATE stock_outbound_shipments
               SET payment_status = 'partial', updated_at = NOW()
             WHERE id = $1 AND payment_status = 'paid'`,
            [id]
          );
        }

        const shipmentRows = await tx(
          `SELECT * FROM stock_outbound_shipments WHERE id = $1`,
          [id]
        );
        return {
          shipment: shipmentRows[0],
          divisionValidation: null,
          salespersonUser: null,
          returnOnly: true,
        };
      }

      // Read each line by its item's unit (bag / sqft = stone / else tile), the rule
      // the form and shipmentLines use, so an edit keeps stone sqft and broken
      // boxes, never saves a line with no quantity, and the invoice check below
      // sees exactly the quantities that get saved.
      let editedLines = null;
      if (Array.isArray(body.items)) {
        if (!body.items.length) {
          throw Object.assign(new Error('A dispatch needs at least one item.'), { statusCode: 400 });
        }
        const ids = body.items.map((item) => Number(item.itemId)).filter((n) => Number.isInteger(n) && n > 0);
        const unitRows = ids.length
          ? await tx('SELECT id, unit_of_measure FROM stock_items WHERE id = ANY($1::bigint[])', [ids])
          : [];
        const units = new Map(unitRows.map((row) => [String(row.id), row.unit_of_measure]));
        editedLines = body.items.map((item) => {
          const unit = units.get(String(Number(item.itemId)));
          if (!unit) throw Object.assign(new Error(`Item ${item.itemId || '(none)'} not found`), { statusCode: 400 });
          return { ...item, ...editedLine(item, unit === 'bag' ? 'bag' : unit === 'sqft' ? 'stone' : 'tile') };
        });
      }

      // A dispatch registered from an invoice stays within what that invoice has left to send.
      // Customer and seller stay the invoice's too, same as on create.
      if (existing.sales_invoice_id) {
        const invoiceRows = await tx(
          `SELECT invoice_number, items, bill_to_name, bill_to_phone, salesperson_user_id
           FROM stock_sales_invoices WHERE id = $1`,
          [existing.sales_invoice_id]
        );
        const invoice = invoiceRows[0];
        if (invoice && editedLines
          && !dispatchFitsInvoice(leftToSend(invoice.items, await lockSent(tx, existing.sales_invoice_id, Number(id))), editedLines)) {
          const err = new Error(`This is more than invoice ${invoice.invoice_number} has left to send, or not at its rates.`);
          err.statusCode = 400;
          throw err;
        }
        if (invoice) {
          Object.assign(body, {
            customerName: invoice.bill_to_name,
            customerPhoneNumber: invoice.bill_to_phone || undefined,
            salespersonUserId: invoice.salesperson_user_id,
            salespersonName: undefined,
          });
        }
      }

      // If item lines are being (re)set, verify each line's qty does not exceed
      // the current available stock for that item. Server-side authoritative check.
      if (editedLines) {
        const checkCaps = await getStockSchemaCapabilities();
        for (const item of editedLines) {
          if (!item.itemId) continue;
          const wholeReq = toPositiveInteger(item.loadedWholeQty);
          const brokenReq = toPositiveInteger(item.loadedBrokenQty);
          if (wholeReq === 0 && brokenReq === 0 && !item.qtySqft) continue;
          const stockRows = await tx(
            `SELECT sku, unit_of_measure, current_whole_qty, current_broken_qty, pieces_per_box,
                    current_piece_remainder, current_broken_piece_remainder
                    ${checkCaps.hasStoneSqft ? ', current_sqft' : ''}
                    ${checkCaps.hasShowroomInstalled ? ', showroom_whole_qty, showroom_sqft, showroom_installed_whole_qty, showroom_installed_sqft' : ''}
             FROM stock_items WHERE id = $1`,
            [item.itemId]
          );
          const stock = stockRows[0];
          if (checkCaps.hasStoneSqft && item.qtySqft) {
            const availSqft = toSqft(stock.current_sqft);
            if (item.qtySqft > availSqft) {
              const err = new Error(`Requested qty ${item.qtySqft} sqft exceeds available ${availSqft} sqft for ${stock.sku}${showroomHint(stock)}`);
              err.statusCode = 400;
              throw err;
            }
            continue;
          }
          const ppb = Number(stock.pieces_per_box || 0);
          const pieceMode = isPieceSale(item.sellUnit, ppb);
          if (pieceMode) {
            const availPieces = totalPieces(stock.current_whole_qty, stock.current_piece_remainder, ppb);
            if (wholeReq > availPieces) {
              const err = new Error(`Requested qty ${wholeReq} pieces exceeds available ${availPieces} for ${stock.sku}${showroomHint(stock)}`);
              err.statusCode = 400;
              throw err;
            }
          } else if (wholeReq > Number(stock.current_whole_qty || 0)) {
            const err = new Error(`Requested whole qty ${wholeReq} exceeds available ${stock.current_whole_qty} for ${stock.sku}${showroomHint(stock)}`);
            err.statusCode = 400;
            throw err;
          }
          if (brokenReq > 0) {
            if (pieceMode) {
              const availBrokenPieces = totalPieces(stock.current_broken_qty, stock.current_broken_piece_remainder, ppb);
              if (brokenReq > availBrokenPieces) {
                const err = new Error(`Requested broken qty ${brokenReq} pieces exceeds available ${availBrokenPieces} for ${stock.sku}${showroomHint(stock)}`);
                err.statusCode = 400;
                throw err;
              }
            } else if (brokenReq > Number(stock.current_broken_qty || 0)) {
              const err = new Error(`Requested broken qty ${brokenReq} exceeds available ${stock.current_broken_qty} for ${stock.sku}${showroomHint(stock)}`);
              err.statusCode = 400;
              throw err;
            }
          }
        }
      }

      // Resolve IDs from names if provided
      let resolvedCustomerId = null;
      let resolvedSalespersonId = null;
      let resolvedSalespersonUser = null;
      let divisionValidation = null;

      if (body.customerName) {
        const found = await findOrCreateCustomer(body.customerName, body.customerPhoneNumber, { db: tx, id: body.customerId });
        resolvedCustomerId = found?.customer_id || null;
      }

      const requiresDivisionValidation = (body.items && Array.isArray(body.items) && body.items.length > 0)
        || Object.prototype.hasOwnProperty.call(body, 'salespersonUserId')
        || Object.prototype.hasOwnProperty.call(body, 'salespersonName');

      if (requiresDivisionValidation) {
        resolvedSalespersonUser = await resolveDispatchSalespersonUserTx(tx, body);
        if (resolvedSalespersonUser?.name) {
          const sRows = await tx(
            'SELECT id FROM stock_sales_people WHERE lower(name) = lower($1) LIMIT 1',
            [resolvedSalespersonUser.name.trim()]
          );
          resolvedSalespersonId = sRows[0]?.id || null;
        } else if (body.salespersonName) {
          const sRows = await tx(
            'SELECT id FROM stock_sales_people WHERE lower(name) = lower($1) LIMIT 1',
            [body.salespersonName.trim()]
          );
          resolvedSalespersonId = sRows[0]?.id || null;
        }
      }

      if (resolvedSalespersonUser) {
        if (body.items && Array.isArray(body.items) && body.items.length > 0) {
          divisionValidation = await validateDispatchDivisionIntegrityTx(tx, body.items, resolvedSalespersonUser);
        } else if (requiresDivisionValidation) {
          const existingItemRows = await tx(
            `SELECT item_id
             FROM stock_outbound_shipment_items
             WHERE outbound_shipment_id = $1
             ORDER BY id ASC`,
            [id]
          );
          const existingItemsPayload = existingItemRows.map((row) => ({ itemId: Number(row.item_id) }));
          if (existingItemsPayload.length > 0) {
            divisionValidation = await validateDispatchDivisionIntegrityTx(tx, existingItemsPayload, resolvedSalespersonUser);
          }
        }
      }

      const updateAssignments = [
        'shipment_number = COALESCE($1, shipment_number)',
        'customer_id = COALESCE($2, customer_id)',
        'truck_license_plate_snapshot = COALESCE($3, truck_license_plate_snapshot)',
        'truck_number_snapshot = COALESCE($4, truck_number_snapshot)',
        'driver_name_snapshot = COALESCE($5, driver_name_snapshot)',
        'invoice_number = COALESCE($6, invoice_number)',
        'dispatch_date = COALESCE($7, dispatch_date)',
        'transport_cost = COALESCE($8, transport_cost)',
        'loading_labour_cost = COALESCE($9, loading_labour_cost)',
        'notes = COALESCE($10, notes)',
        'salesperson_id = COALESCE($11, salesperson_id)',
      ];
      const updateValues = [
        body.shipmentNumber || null,
        resolvedCustomerId,
        body.truckLicensePlate || null,
        body.truckNumber || null,
        body.driverName || null,
        body.invoiceNumber || null,
        body.dispatchDate || null,
        body.transportCost ?? null,
        body.loadingLabourCost ?? null,
        body.notes || null,
        resolvedSalespersonId,
      ];

      if (schemaCaps.hasOutboundSalespersonUserId) {
        updateAssignments.push(`salesperson_user_id = COALESCE($${updateValues.length + 1}, salesperson_user_id)`);
        updateValues.push(resolvedSalespersonUser?.id ? Number(resolvedSalespersonUser.id) : null);
      }

      updateAssignments.push(`payment_status = COALESCE($${updateValues.length + 1}, payment_status)`);
      updateValues.push(body.paymentStatus || null);
      updateValues.push(id);

      const shipmentRows = await tx(
        `UPDATE stock_outbound_shipments
         SET ${updateAssignments.join(',\n             ')},
             updated_at = NOW()
         WHERE id = $${updateValues.length}
         RETURNING *`,
        updateValues
      );

      if (editedLines) {
        // Delete existing items
        await tx(`DELETE FROM stock_outbound_shipment_items WHERE outbound_shipment_id = $1`, [id]);

        // Insert new items
        for (const item of editedLines) {
          await tx(
            `INSERT INTO stock_outbound_shipment_items (
              outbound_shipment_id, item_id, loaded_whole_qty, loaded_broken_qty,
              returned_whole_qty, returned_broken_qty, sell_unit, rate_per_unit, notes
              ${schemaCaps.hasStoneSqft ? ', qty_sqft, returned_qty_sqft' : ''}
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9${schemaCaps.hasStoneSqft ? ', $10, $11' : ''})`,
            [
              id,
              item.itemId,
              item.loadedWholeQty,
              item.loadedBrokenQty,
              // Nothing has left yet, so nothing can come back: approval issues the full
              // load and never reads returns, so a return saved now would never be credited.
              // Returns are recorded after approval (the approved branch above).
              0,
              0,
              item.sellUnit,
              item.ratePerUnit != null && item.ratePerUnit !== '' ? Number(item.ratePerUnit) : null,
              item.notes || null,
              ...(schemaCaps.hasStoneSqft ? [item.qtySqft, 0] : []),
            ]
          );
        }
      }

      return {
        shipment: shipmentRows[0],
        divisionValidation,
        salespersonUser: resolvedSalespersonUser,
      };
    });

    await recordTimelineEvent({
      eventType: 'other',
      entityType: 'outbound_shipment',
      entityId: id,
      summary: 'Outbound shipment updated',
      details: {
        division_validation: 'passed',
        actor: {
          userId: appUser?.id || null,
          role: normalizeStockRole(appUser?.role),
          email: appUser?.email || null,
        },
        salesperson: result.salespersonUser ? {
          id: Number(result.salespersonUser.id),
          name: result.salespersonUser.name,
          divisionId: result.divisionValidation?.salespersonDivisionId ?? null,
          divisionName: result.divisionValidation?.salespersonDivisionName ?? null,
        } : null,
        itemIds: result.divisionValidation?.itemIds || [],
        itemDivisionIds: result.divisionValidation?.itemDivisionIds || [],
        itemDivisionNames: result.divisionValidation?.itemDivisionNames || [],
      },
      userId: appUser?.id || null,
    });

    await recordDivisionValidationTimeline({
      appUser,
      entityId: id,
      shipmentNumber: result.shipment?.shipment_number || null,
      outcome: 'passed',
      salespersonUser: result.salespersonUser,
      validation: result.divisionValidation,
    });

    return NextResponse.json(result);
  } catch (error) {
    await recordDivisionValidationTimeline({
      appUser,
      entityId: shipmentIdForLogging,
      outcome: 'failed',
      reasonCode: error?.reasonCode || null,
    });
    console.error('Failed to update outbound shipment:', error);
    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
    return NextResponse.json(
      { error: status === 500 ? 'Failed to update shipment' : error.message, code: error?.reasonCode || undefined, detail: error.message },
      { status }
    );
  }
});
