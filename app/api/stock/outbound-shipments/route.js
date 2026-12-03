import { NextResponse } from 'next/server';
import {
  approverUserIds,
  ensureDatabaseAvailable,
  findOrCreateCustomer,
  generateReference,
  getStockContext,
  hasAnyStockRole,
  normalizeStockRole,
  normalizeText,
  notifyUsers,
  recordTimelineEvent, stockRoute } from '@/lib/stock-workflow';
import { sql, withTransaction } from '@/lib/db';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import { sellerFilter } from '@/lib/stock-analytics-sql.mjs';
import { isPieceSale, totalPieces } from '@/lib/stock-piece-balance';
import { toSqft, toPositiveSqft } from '@/lib/stock-sqft';
import { showroomHint } from '@/lib/stock-showroom';
import { dispatchFitsInvoice, leftToSend } from '@/lib/delivery.mjs';
import { loadSalesInvoice, lockSent } from '@/lib/sales-invoices';
import { istToday } from '@/lib/attendance.mjs';

function toPositiveInteger(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

async function resolveStockItem(item) {
  const schemaCaps = await getStockSchemaCapabilities();
  const categorySelect = schemaCaps.hasStockTypesCategory
    ? "COALESCE(t.category, 'tile') AS item_category"
    : "'tile' AS item_category";
  const sqftSelect = schemaCaps.hasStoneSqft
    ? 'i.current_sqft'
    : '0 AS current_sqft';
  // Not part of availability — only used to tell the user their stock is at the
  // showroom rather than missing. See lib/stock-showroom.js.
  const showroomSelect = schemaCaps.hasShowroomInstalled
    ? 'i.showroom_whole_qty, i.showroom_sqft, i.showroom_installed_whole_qty, i.showroom_installed_sqft'
    : '0 AS showroom_whole_qty, 0::numeric AS showroom_sqft, 0 AS showroom_installed_whole_qty, 0::numeric AS showroom_installed_sqft';

  if (item.itemId) {
    const rows = await sql(
      `SELECT i.id, i.sku, i.name, i.current_whole_qty, i.current_broken_qty,
              i.pieces_per_box, i.current_piece_remainder, i.current_broken_piece_remainder,
              i.unit_of_measure, i.division_id,
              ${sqftSelect},
              ${showroomSelect},
              ${categorySelect}
       FROM stock_items i
       LEFT JOIN stock_types t ON t.id = i.type_id
       WHERE i.id = $1
       LIMIT 1`,
      [item.itemId]
    );

    if (rows[0]) {
      return rows[0];
    }
  }

  const sku = normalizeText(item.sku);
  if (sku) {
    const rows = await sql(
      `SELECT i.id, i.sku, i.name, i.current_whole_qty, i.current_broken_qty,
              i.pieces_per_box, i.current_piece_remainder, i.current_broken_piece_remainder,
              i.unit_of_measure, i.division_id,
              ${sqftSelect},
              ${showroomSelect},
              ${categorySelect}
       FROM stock_items i
       LEFT JOIN stock_types t ON t.id = i.type_id
       WHERE i.sku = $1
       LIMIT 1`,
      [sku]
    );

    if (rows[0]) {
      return rows[0];
    }
  }

  throw new Error('Unable to resolve stock item for outbound shipment row');
}

async function resolveDispatchSalespersonUser(body) {
  const salespersonUserId = Number(body.salespersonUserId || 0);
  if (!salespersonUserId || !Number.isFinite(salespersonUserId)) {
    const err = new Error('Select a salesperson from the list.');
    err.statusCode = 400;
    err.reasonCode = 'salesperson_missing';
    throw err;
  }

  // Must match the dropdown in /api/stock/form-suggestions, or a name the form
  // offered gets rejected on submit.
  const schemaCaps = await getStockSchemaCapabilities();
  const rows = await sql(
    `SELECT u.id, u.name,
       ARRAY_AGG(ud.division_id) FILTER (WHERE ud.division_id IS NOT NULL) AS division_ids,
       STRING_AGG(d.name, ', ' ORDER BY d.name) AS division_names
     FROM stock_app_users u
     LEFT JOIN stock_user_divisions ud ON ud.user_id = u.id
     LEFT JOIN stock_divisions d ON d.id = ud.division_id
     WHERE u.id = $1
       AND ${sellerFilter(schemaCaps, 'u')}
       AND u.status = 'active'
     GROUP BY u.id`,
    [salespersonUserId]
  );

  const salespersonUser = rows[0] || null;
  if (!salespersonUser) {
    const err = new Error('Selected salesperson is invalid or inactive.');
    err.statusCode = 400;
    err.reasonCode = 'salesperson_invalid';
    throw err;
  }

  if (!salespersonUser.division_ids?.length) {
    const err = new Error('Selected salesperson has no division assigned.');
    err.statusCode = 400;
    err.reasonCode = 'salesperson_division_missing';
    throw err;
  }

  return salespersonUser;
}

async function validateDispatchDivisionIntegrity(resolvedItems, salespersonUser) {
  const divisionValues = resolvedItems
    .map((row) => row.item?.division_id)
    .filter((value) => value != null)
    .map((value) => Number(value));
  const itemDivisionIds = [...new Set(divisionValues)];

  const totalItems = resolvedItems.length;
  const itemsWithDivision = divisionValues.length;
  if (itemsWithDivision !== totalItems) {
    const err = new Error('Each dispatch item must belong to a division.');
    err.statusCode = 400;
    err.reasonCode = 'item_division_missing';
    throw err;
  }

  const salespersonDivisionIds = (salespersonUser.division_ids || []).map(Number);
  const unauthorizedDivisions = itemDivisionIds.filter(
    (id) => !salespersonDivisionIds.includes(id)
  );
  if (unauthorizedDivisions.length > 0) {
    const err = new Error('Dispatch items contain divisions not assigned to this salesperson.');
    err.statusCode = 400;
    err.reasonCode = 'division_mismatch';
    throw err;
  }

  const divisionRows = await sql(
    `SELECT id, name FROM stock_divisions WHERE id = ANY($1::bigint[])`,
    [itemDivisionIds]
  );
  const divisionNamesById = new Map(divisionRows.map((row) => [Number(row.id), row.name]));

  return {
    itemIds: resolvedItems.map((row) => Number(row.item.id)),
    itemDivisionIds,
    itemDivisionNames: itemDivisionIds.map((id) => divisionNamesById.get(id) || `Division ${id}`),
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

async function resolveCustomerContext(body) {
  if (body.salesOrderId) {
    const rows = await sql(
      `SELECT so.id, so.customer_id, so.notes,
              so.salesperson_id,
              c.name AS customer_name,
              c.phone AS customer_phone,
              c.whatsapp_phone AS customer_whatsapp_phone,
              c.email AS customer_email
       FROM stock_sales_orders so
       LEFT JOIN stock_customers c ON c.id = so.customer_id
       WHERE so.id = $1
       LIMIT 1`,
      [body.salesOrderId]
    );

    if (rows[0]) {
      return rows[0];
    }
  }

  if (body.customerId) {
    const rows = await sql(
      `SELECT id AS customer_id, name AS customer_name, phone AS customer_phone,
              whatsapp_phone AS customer_whatsapp_phone, email AS customer_email
       FROM stock_customers
       WHERE id = $1
       LIMIT 1`,
      [body.customerId]
    );

    if (rows[0]) {
      return rows[0];
    }
  }

  if (body.customerName) {
    return findOrCreateCustomer(body.customerName, body.customerPhoneNumber);
  }

  return null;
}

/**
 * Resolves or upserts a salesperson record and returns their id.
 * Accepts salespersonId (FK) directly, or upserts by name.
 */
async function resolveSalespersonId(body, resolvedCustomer) {
  if (body.salespersonId) {
    return Number(body.salespersonId);
  }

  // Inherit from the linked sales order if available
  if (resolvedCustomer?.salesperson_id) {
    return resolvedCustomer.salesperson_id;
  }

  const spName = normalizeText(
    body.salespersonName || body.salesPersonName || resolvedCustomer?.sales_person
  );
  const spPhone = normalizeText(body.salespersonPhone || body.salesPersonPhone);

  if (!spName) {
    return null;
  }

  const rows = await sql(
    `INSERT INTO stock_sales_people (name, phone, is_active)
     VALUES ($1, $2, TRUE)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [spName, spPhone || '']
  );

  if (rows[0]) {
    return rows[0].id;
  }

  // Already exists — look it up
  const existing = await sql(
    `SELECT id FROM stock_sales_people
     WHERE lower(trim(name)) = lower(trim($1))
     LIMIT 1`,
    [spName]
  );
  return existing[0]?.id || null;
}

async function resolveVehicleId(body) {
  if (body.vehicleId) {
    return body.vehicleId;
  }

  const vehicleNumber = normalizeText(body.vehicleNumber || body.truckLicensePlate || body.truckNumber);
  if (!vehicleNumber) {
    return null;
  }

  const rows = await sql(
    `INSERT INTO stock_vehicles (
      vehicle_number,
      vehicle_type,
      driver_name,
      driver_phone
    ) VALUES ($1, $2, $3, $4)
    ON CONFLICT (tenant_id, vehicle_number) DO UPDATE SET
      vehicle_type = COALESCE(EXCLUDED.vehicle_type, stock_vehicles.vehicle_type),
      driver_name = COALESCE(EXCLUDED.driver_name, stock_vehicles.driver_name),
      driver_phone = COALESCE(EXCLUDED.driver_phone, stock_vehicles.driver_phone),
      updated_at = NOW()
    RETURNING id`,
    [
      vehicleNumber,
      normalizeText(body.vehicleType) || null,
      normalizeText(body.driverName) || null,
      normalizeText(body.driverPhone) || null,
    ]
  );

  return rows[0]?.id || null;
}

async function loadOutboundShipments({ approvalStatus = null, status = null, limit = 50 } = {}) {
  const filters = [];
  const values = [];

  if (approvalStatus) {
    values.push(approvalStatus);
    filters.push(`sos.approval_status = $${values.length}`);
  }

  if (status) {
    values.push(status);
    filters.push(`sos.status = $${values.length}`);
  }

  values.push(limit);

  const shipments = await sql(
    `SELECT sos.*
     FROM stock_outbound_shipments sos
     ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
     ORDER BY sos.created_at DESC
     LIMIT $${values.length}`,
    values
  );

  if (shipments.length === 0) {
    return [];
  }

  const shipmentIds = shipments.map((shipment) => shipment.id);
  const items = await sql(
    `SELECT soi.*, i.sku, i.name AS item_name
     FROM stock_outbound_shipment_items soi
     JOIN stock_items i ON i.id = soi.item_id
     WHERE soi.outbound_shipment_id = ANY($1::bigint[])
     ORDER BY soi.created_at ASC`,
    [shipmentIds]
  );

  const itemsByShipmentId = new Map();
  for (const item of items) {
    const key = String(item.outbound_shipment_id);
    if (!itemsByShipmentId.has(key)) {
      itemsByShipmentId.set(key, []);
    }
    itemsByShipmentId.get(key).push(item);
  }

  return shipments.map((shipment) => {
    const shipmentItems = itemsByShipmentId.get(String(shipment.id)) || [];
    return {
      ...shipment,
      items: shipmentItems,
      total_loaded_whole_qty: shipmentItems.reduce((sum, item) => sum + Number(item.loaded_whole_qty || 0), 0),
      total_loaded_broken_qty: shipmentItems.reduce((sum, item) => sum + Number(item.loaded_broken_qty || 0), 0),
      total_returned_whole_qty: shipmentItems.reduce((sum, item) => sum + Number(item.returned_whole_qty || 0), 0),
      total_returned_broken_qty: shipmentItems.reduce((sum, item) => sum + Number(item.returned_broken_qty || 0), 0),
    };
  });
}

export const GET = stockRoute(async function GET(request) {
  const { session, appUser } = await getStockContext(request);

  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json({ shipments: [], message: 'Database not configured yet.' }, { status: 503 });
  }

  if (!hasAnyStockRole(appUser, ['admin', 'manager', 'stock_maintainer', 'salesperson'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const approvalStatus = searchParams.get('approvalStatus');
    const status = searchParams.get('status');
    const limit = Math.min(Number.parseInt(searchParams.get('limit') || '50', 10) || 50, 200);

    const shipments = await loadOutboundShipments({
      approvalStatus: approvalStatus || null,
      status: status || null,
      limit,
    });

    return NextResponse.json({ shipments });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to load outbound shipments', detail: error.message }, { status: 500 });
  }
});

export const POST = stockRoute(async function POST(request) {
  const { session, appUser } = await getStockContext(request);

  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await ensureDatabaseAvailable())) {
    return NextResponse.json({ error: 'Database not configured yet.' }, { status: 503 });
  }

  if (!hasAnyStockRole(appUser, ['admin', 'manager', 'stock_maintainer', 'salesperson'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const items = Array.isArray(body.items) ? body.items : [];

    if (items.length === 0) {
      return NextResponse.json({ error: 'At least one item row is required' }, { status: 400 });
    }

    // Once the books have started, every sale must reach them: a dispatch has to
    // come from an approved app invoice, not a number typed in from elsewhere.
    if (!body.salesInvoiceId && (await getStockSchemaCapabilities()).hasAccounts) {
      const [live] = await sql(
        `SELECT legal_name, books_start_date::text AS since FROM stock_businesses
         WHERE is_active AND books_start_date IS NOT NULL AND books_start_date <= $1
         ORDER BY books_start_date LIMIT 1`,
        [istToday()]
      );
      if (live) {
        return NextResponse.json(
          { error: `Books for ${live.legal_name} started on ${live.since}: raise and approve an invoice, then scan its QR to dispatch.` },
          { status: 400 }
        );
      }
    }

    let salesInvoice = null;
    if (body.salesInvoiceId) {
      if (!(await getStockSchemaCapabilities()).hasSalesInvoices) {
        return NextResponse.json({ error: 'Invoicing is not set up yet.' }, { status: 400 });
      }
      salesInvoice = await loadSalesInvoice(Number(body.salesInvoiceId));
      if (!salesInvoice || salesInvoice.status !== 'approved') {
        return NextResponse.json({ error: 'Only an approved invoice can be dispatched.' }, { status: 400 });
      }
      if (salesInvoice.einvoice_status === 'pending') {
        return NextResponse.json(
          { error: `Invoice ${salesInvoice.invoice_number} needs its e-invoice (IRN) before it can be dispatched.` },
          { status: 400 }
        );
      }
      // Part or all of what is left to send, never more. The lock makes a second
      // truck saved at the same moment wait and see this one.
      const left = leftToSend(salesInvoice.items, await lockSent(sql, salesInvoice.id));
      if (salesInvoice.delivery_closed_at || !left.length) {
        return NextResponse.json(
          { error: `Invoice ${salesInvoice.invoice_number} has nothing left to send${salesInvoice.dispatch_number ? ` (dispatched as ${salesInvoice.dispatch_number})` : ''}.` },
          { status: 409 }
        );
      }
      if (!dispatchFitsInvoice(left, items)) {
        return NextResponse.json(
          { error: `This is more than invoice ${salesInvoice.invoice_number} has left to send, or not at its rates.` },
          { status: 400 }
        );
      }
      // Who bought and who sold are what the invoice says, whatever the form
      // sent — otherwise a scanned dispatch could credit another seller.
      Object.assign(body, {
        salesOrderId: undefined,
        customerId: salesInvoice.customer_id || undefined,
        customerName: salesInvoice.bill_to_name,
        customerPhone: salesInvoice.bill_to_phone || undefined,
        customerPhoneNumber: salesInvoice.bill_to_phone || undefined,
        salespersonUserId: salesInvoice.salesperson_user_id,
        salespersonId: undefined,
        salespersonName: undefined,
        salesPersonName: undefined,
      });
    }

    const resolvedCustomer = await resolveCustomerContext(body);
    const vehicleId = await resolveVehicleId(body);
    const schemaCaps = await getStockSchemaCapabilities();
    const salespersonUser = await resolveDispatchSalespersonUser(body);

    // Resolve FK IDs — dual-write with legacy text columns during transition
    const resolvedCustomerId = resolvedCustomer?.customer_id || null;
    const resolvedSalespersonId = await resolveSalespersonId(
      { ...body, salespersonName: salespersonUser.name },
      resolvedCustomer
    );

    const customerName = normalizeText(body.customerName || resolvedCustomer?.customer_name);
    const customerPhone = normalizeText(body.customerPhone || resolvedCustomer?.customer_phone);
    const salespersonName = normalizeText(salespersonUser?.name || body.salespersonName || body.salesPersonName || resolvedCustomer?.sales_person);
    const salespersonPhone = normalizeText(body.salespersonPhone || body.salesPersonPhone);
    const truckLicensePlate = normalizeText(body.truckLicensePlate || body.vehicleNumber || body.truckNumber);
    const truckNumber = normalizeText(body.truckNumber || body.vehicleNumber);
    const driverName = normalizeText(body.driverName);
    const driverPhone = normalizeText(body.driverPhone);
    const shipmentNumber = normalizeText(body.shipmentNumber) || generateReference('DSP');
    const dispatchDate = body.dispatchDate || body.dispatchAt || null;
    const approvalStatus = 'pending';
    const status = 'submitted';
    const submitterRole = normalizeStockRole(appUser?.role);

    if (!customerName) {
      return NextResponse.json({ error: 'customerName is required' }, { status: 400 });
    }

    const resolvedItems = [];
    for (const item of items) {
      const stockItem = await resolveStockItem(item);
      const isBagItem = stockItem.item_category === 'bag' || item.itemCategory === 'bag';
      const isStoneItem = stockItem.item_category === 'stone' || item.itemCategory === 'stone';
      const nonPieceItem = isBagItem || isStoneItem;
      const loadedWholeQty = nonPieceItem ? 0 : toPositiveInteger(item.loadedWholeQty ?? item.wholeQty);
      const loadedBrokenQty = nonPieceItem ? 0 : toPositiveInteger(item.loadedBrokenQty ?? item.brokenQty);
      const qtyBags = isBagItem ? toPositiveInteger(item.qtyBags ?? item.loadedWholeQty) : 0;
      // Stone is sold by total sqft and is fractional — see lib/stock-sqft.js
      const qtySqft = isStoneItem ? toPositiveSqft(item.qtySqft ?? item.loadedWholeQty) : 0;
      const deliveredWholeQty = toPositiveInteger(item.deliveredWholeQty);
      const deliveredBrokenQty = toPositiveInteger(item.deliveredBrokenQty);
      const returnedWholeQty = toPositiveInteger(item.returnedWholeQty);
      const returnedBrokenQty = toPositiveInteger(item.returnedBrokenQty);

      if (!nonPieceItem && loadedWholeQty === 0 && loadedBrokenQty === 0) {
        return NextResponse.json({ error: 'Each outbound item row needs whole or broken quantity' }, { status: 400 });
      }

      if (isBagItem && qtyBags === 0) {
        return NextResponse.json({ error: 'Each bag item row needs a quantity in bags' }, { status: 400 });
      }

      if (isStoneItem && qtySqft === 0) {
        return NextResponse.json({ error: 'Each stone item row needs a quantity in sqft' }, { status: 400 });
      }

      // Reject dispatch quantities that exceed current available stock.
      const availWhole = Number(stockItem.current_whole_qty || 0);
      const availBroken = Number(stockItem.current_broken_qty || 0);
      const sellUnitRow = isBagItem ? 'bag' : isStoneItem ? 'sqft' : (item.sellUnit || 'box');
      const piecesPerBox = Number(stockItem.pieces_per_box || 0);
      const pieceRemainder = Number(stockItem.current_piece_remainder || 0);
      const effectiveWhole = isBagItem ? qtyBags : loadedWholeQty;

      if (isStoneItem) {
        const availSqft = toSqft(stockItem.current_sqft);
        if (qtySqft > availSqft) {
          return NextResponse.json(
            { error: `Requested qty ${qtySqft} sqft exceeds available ${availSqft} sqft for ${stockItem.sku}${showroomHint(stockItem)}` },
            { status: 400 }
          );
        }
      } else if (!isBagItem && isPieceSale(sellUnitRow, piecesPerBox)) {
        const availPieces = totalPieces(availWhole, pieceRemainder, piecesPerBox);
        if (effectiveWhole > availPieces) {
          return NextResponse.json(
            { error: `Requested qty ${effectiveWhole} pieces exceeds available ${availPieces} for ${stockItem.sku}${showroomHint(stockItem)}` },
            { status: 400 }
          );
        }
      } else if (effectiveWhole > availWhole) {
        return NextResponse.json(
          { error: `Requested qty ${effectiveWhole} exceeds available ${availWhole} for ${stockItem.sku}${showroomHint(stockItem)}` },
          { status: 400 }
        );
      }
      if (loadedBrokenQty > 0) {
        const brokenRemainder = Number(stockItem.current_broken_piece_remainder || 0);
        if (!nonPieceItem && isPieceSale(sellUnitRow, piecesPerBox)) {
          const availBrokenPieces = totalPieces(availBroken, brokenRemainder, piecesPerBox);
          if (loadedBrokenQty > availBrokenPieces) {
            return NextResponse.json(
              { error: `Requested broken qty ${loadedBrokenQty} pieces exceeds available ${availBrokenPieces} for ${stockItem.sku}${showroomHint(stockItem)}` },
              { status: 400 }
            );
          }
        } else if (loadedBrokenQty > availBroken) {
          return NextResponse.json(
            { error: `Requested broken qty ${loadedBrokenQty} exceeds available ${availBroken} for ${stockItem.sku}${showroomHint(stockItem)}` },
            { status: 400 }
          );
        }
      }

      resolvedItems.push({
        item: stockItem,
        isBagItem,
        isStoneItem,
        qtySqft,
        loadedWholeQty: isBagItem ? qtyBags : loadedWholeQty,
        loadedBrokenQty,
        deliveredWholeQty,
        deliveredBrokenQty,
        returnedWholeQty,
        returnedBrokenQty,
        sellUnit: sellUnitRow,
        ratePerUnit: item.ratePerUnit != null && item.ratePerUnit !== '' ? Number(item.ratePerUnit) : null,
        notes: normalizeText(item.notes) || null,
      });
    }

    const divisionValidation = await validateDispatchDivisionIntegrity(resolvedItems, salespersonUser);

    const shipmentInsertColumns = [
      'shipment_number',
      'sales_order_id',
      'vehicle_id',
      'customer_id',
      'salesperson_id',
      ...(schemaCaps.hasOutboundSalespersonUserId ? ['salesperson_user_id'] : []),
      'truck_license_plate_snapshot',
      'truck_number_snapshot',
      'driver_name_snapshot',
      'driver_phone_snapshot',
      'gatepass_number',
      'invoice_number',
      'submitted_at',
      'submitted_by_user_id',
      'approval_status',
      'status',
      'dispatch_date',
      'loading_labour_cost',
      'transport_cost',
      'return_broken_qty',
      'return_notes',
      'recorded_by_user_id',
      'notes',
      'created_by',
      ...(salesInvoice ? ['sales_invoice_id'] : []),
    ];
    const shipmentInsertValues = [
      shipmentNumber,
      body.salesOrderId || null,
      vehicleId,
      resolvedCustomerId,
      resolvedSalespersonId,
      ...(schemaCaps.hasOutboundSalespersonUserId ? [Number(salespersonUser.id)] : []),
      truckLicensePlate || null,
      truckNumber || null,
      driverName || null,
      driverPhone || null,
      normalizeText(body.gatepassNumber) || null,
      // The number typed from Tally; the app's own number stays on the linked invoice.
      normalizeText(body.invoiceNumber) || salesInvoice?.invoice_number || null,
      appUser?.id || null,
      approvalStatus,
      status,
      dispatchDate,
      Number(body.loadingLabourCost || 0),
      Number(body.transportCost || 0),
      toPositiveInteger(body.returnBrokenQty),
      normalizeText(body.returnNotes) || null,
      appUser?.id || null,
      normalizeText(body.notes) || null,
      session.user.email,
      ...(salesInvoice ? [salesInvoice.id] : []),
    ];
    const shipmentValuePlaceholders = shipmentInsertColumns.map((_, index) => {
      if (shipmentInsertColumns[index] === 'submitted_at') {
        return 'NOW()';
      }
      const nonNowCount = shipmentInsertColumns.slice(0, index + 1).filter((column) => column !== 'submitted_at').length;
      if (shipmentInsertColumns[index] === 'dispatch_date') {
        return `COALESCE($${nonNowCount}, NOW())`;
      }
      return `$${nonNowCount}`;
    });
    const shipmentRows = await sql(
      `INSERT INTO stock_outbound_shipments (
         ${shipmentInsertColumns.join(',\n         ')}
       ) VALUES (
         ${shipmentValuePlaceholders.join(',\n         ')}
       )
       RETURNING *`,
      shipmentInsertValues
    );

    const shipment = shipmentRows[0];

    for (const row of resolvedItems) {
      await sql(
        `INSERT INTO stock_outbound_shipment_items (
          outbound_shipment_id,
          item_id,
          loaded_whole_qty,
          loaded_broken_qty,
          delivered_whole_qty,
          delivered_broken_qty,
          returned_whole_qty,
          returned_broken_qty,
          sell_unit,
          rate_per_unit,
          notes
          ${schemaCaps.hasStoneSqft ? ',qty_sqft' : ''}
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11${schemaCaps.hasStoneSqft ? ',$12' : ''})`,
        [
          shipment.id,
          row.item.id,
          row.loadedWholeQty,
          row.loadedBrokenQty,
          row.deliveredWholeQty,
          row.deliveredBrokenQty,
          row.returnedWholeQty,
          row.returnedBrokenQty,
          row.sellUnit,
          row.ratePerUnit,
          row.notes,
          ...(schemaCaps.hasStoneSqft ? [row.qtySqft] : []),
        ]
      );
    }

    await notifyUsers({
      userIds: await approverUserIds(),
      actorId: appUser?.id,
      eventType: 'outbound_dispatch',
      messageText: `New stock dispatch submitted: ${shipment.shipment_number}. Review and approve before issue.`,
      sourceTable: 'stock_outbound_shipments',
      sourceId: shipment.id,
      createdBy: session.user.email,
    });

    await recordTimelineEvent({
      eventType: 'outbound_submitted',
      entityType: 'outbound_shipment',
      entityId: shipment.id,
      summary: `Outbound shipment ${shipment.shipment_number} submitted for review`,
      details: {
        shipmentNumber: shipment.shipment_number,
        customerName,
        truckLicensePlate: truckLicensePlate || null,
        submitterRole,
        submitterType: submitterRole === 'salesperson' ? 'salesperson' : 'stock_manager',
        division_validation: 'passed',
        salesperson: {
          id: Number(salespersonUser.id),
          name: salespersonUser.name,
          divisionId: divisionValidation.salespersonDivisionId,
          divisionName: divisionValidation.salespersonDivisionName,
        },
        itemIds: divisionValidation.itemIds,
        itemDivisionIds: divisionValidation.itemDivisionIds,
        itemDivisionNames: divisionValidation.itemDivisionNames,
      },
      userId: appUser?.id || null,
    });

    await recordDivisionValidationTimeline({
      appUser,
      entityId: shipment.id,
      shipmentNumber: shipment.shipment_number,
      outcome: 'passed',
      salespersonUser,
      validation: divisionValidation,
    });

    return NextResponse.json({ shipment }, { status: 201 });
  } catch (error) {
    await recordDivisionValidationTimeline({
      appUser,
      outcome: 'failed',
      reasonCode: error?.reasonCode || null,
    });
    // uq_outbound_live_sales_invoice: two people scanned the same invoice at once.
    if (error?.code === '23505' && String(error?.constraint || error?.message).includes('sales_invoice')) {
      return NextResponse.json({ error: 'This invoice has already been dispatched.' }, { status: 409 });
    }
    console.error('Failed to create outbound shipment:', error);
    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
    return NextResponse.json(
      { error: status === 500 ? 'Failed to submit dispatch' : error.message, code: error?.reasonCode || undefined, detail: error.message },
      { status }
    );
  }
});
