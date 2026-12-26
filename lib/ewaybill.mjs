// E-way bill bulk-upload JSON for a dispatch registered from a tax invoice.
// Pure — tested by lib/einvoice.test.mjs.
//
// Format: the e-way bill portal's bulk generation JSON (version 1.0.0621).
// Generated when the truck is known (dispatch), uploaded on the portal, and the
// 12-digit e-way bill number is typed back onto the dispatch.
//
// transDistance 0 asks the portal to work the distance out from the two PIN
// codes, so nobody has to type kilometres.
import { computeInvoiceTotals, isCharge } from './gst-invoice.mjs';
import { lineUqc, portalDate, splitAddress } from './einvoice.mjs';

export const EWB_NUMBER_PATTERN = /^\d{12}$/;

/** 'RJ 14-XY 0000' → 'RJ14XY0000', the form the portal accepts. */
export function portalVehicleNo(plate) {
  return String(plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Missing data, listed up front. */
export function ewbProblems(invoice, business, vehicleNo) {
  const problems = [];
  if (!invoice?.invoice_number) problems.push('The dispatch is not linked to an issued invoice.');
  if (!business?.city || !/^[1-9]\d{5}$/.test(String(business?.pincode || ''))) problems.push('Business city or PIN code is missing.');
  if (!/^[1-9]\d{5}$/.test(String(invoice?.ship_to_pincode || invoice?.bill_to_pincode || ''))) problems.push('Customer PIN code is missing.');
  if (!vehicleNo) problems.push('Truck number is missing on the dispatch.');
  return problems;
}

export function buildEwbJson(shipment, invoice, business) {
  const vehicleNo = portalVehicleNo(shipment.truck_license_plate_snapshot || shipment.truck_number_snapshot);
  const problems = ewbProblems(invoice, business, vehicleNo);
  if (problems.length) throw new Error(problems.join(' '));

  // The bill travelling with the goods is Tally's, typed on the dispatch, unless
  // this invoice was itself registered as an e-invoice.
  const typed = !invoice.irn && shipment.invoice_number && shipment.invoice_number !== invoice.invoice_number;

  // An e-way bill lists goods only. Cartage and other charges, with their tax,
  // ride in otherValue alongside the round-off, so the bill still totals the invoice.
  const all = computeInvoiceTotals(invoice.items, business.stateCode, invoice.bill_to_state_code);
  const goods = invoice.items.filter((item) => !isCharge(item));
  const totals = computeInvoiceTotals(goods, business.stateCode, invoice.bill_to_state_code);
  const goodsValue = totals.taxableTotal + totals.cgst + totals.sgst + totals.igst;
  const from = splitAddress(business.address);
  const to = splitAddress(invoice.ship_to_address || invoice.bill_to_address);
  const mainLine = totals.lines.reduce((best, line, i) => (line.taxable > totals.lines[best].taxable ? i : best), 0);

  return {
    version: '1.0.0621',
    billLists: [{
      userGstin: business.gstin,
      supplyType: 'O',
      subSupplyType: 1,
      subSupplyDesc: '',
      docType: 'INV',
      docNo: typed ? shipment.invoice_number : invoice.invoice_number,
      docDate: portalDate(typed ? shipment.dispatch_date_text : invoice.invoice_date_text),
      transactionType: 1,
      fromGstin: business.gstin,
      fromTrdName: business.tradeName || business.legalName,
      fromAddr1: from.addr1,
      fromAddr2: from.addr2 || '',
      fromPlace: business.city,
      fromPincode: Number(business.pincode),
      fromStateCode: Number(business.stateCode),
      actFromStateCode: Number(business.stateCode),
      toGstin: invoice.bill_to_gstin || 'URP',
      toTrdName: invoice.bill_to_name,
      toAddr1: to.addr1,
      toAddr2: to.addr2 || '',
      toPlace: invoice.bill_to_city || '',
      toPincode: Number(invoice.ship_to_pincode || invoice.bill_to_pincode),
      toStateCode: Number(invoice.bill_to_state_code),
      actToStateCode: Number(invoice.bill_to_state_code),
      totalValue: totals.taxableTotal,
      cgstValue: totals.cgst,
      sgstValue: totals.sgst,
      igstValue: totals.igst,
      cessValue: 0,
      cessNonAdvolValue: 0,
      otherValue: Math.round((all.grandTotal - goodsValue) * 100) / 100,
      totInvValue: all.grandTotal,
      transMode: 1,
      transDistance: 0,
      transporterName: '',
      transporterId: '',
      transDocNo: '',
      transDocDate: '',
      vehicleNo,
      vehicleType: 'R',
      mainHsnCode: Number(goods[mainLine].hsnCode),
      itemList: goods.map((item, index) => {
        const line = totals.lines[index];
        return {
          itemNo: index + 1,
          productName: String(item.itemLabel || '').slice(0, 100),
          productDesc: String(item.itemLabel || '').slice(0, 100),
          hsnCode: Number(item.hsnCode),
          quantity: line.qty,
          qtyUnit: lineUqc(item),
          taxableAmount: line.taxable,
          cgstRate: totals.interState ? 0 : line.gstRate / 2,
          sgstRate: totals.interState ? 0 : line.gstRate / 2,
          igstRate: totals.interState ? line.gstRate : 0,
          cessRate: 0,
          cessNonAdvol: 0,
        };
      }),
    }],
  };
}

/** Over the business's threshold an e-way bill is needed before the truck leaves. */
export function needsEwayBill(invoice, business) {
  return Number(invoice?.grand_total || 0) > Number(business?.ewbThreshold ?? 50000);
}

/** "2026-12-26T15:52" → "26-Dec-26 3:52 PM", as the e-way bill prints it. */
export function ewbMinute(value) {
  const m = /^\d\d(\d\d)-(\d\d)-(\d\d)T(\d\d):(\d\d)$/.exec(value || '');
  if (!m) return '';
  const [, year, month, day, hour, minute] = m;
  const name = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][month - 1];
  return `${day}-${name}-${year} ${hour % 12 || 12}:${minute} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** What the QR on a printed e-way bill says, word for word as Tally writes it. */
export const ewbQrText = (ewb, gstin) => `EWB No. : ${ewb.no} / GSTIN : ${gstin} / Date : ${ewbMinute(ewb.generatedAt)}`;
