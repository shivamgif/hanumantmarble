'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, Printer } from 'lucide-react';
import { PageSkeleton } from '@/components/ui/skeleton';
import { computeInvoiceTotals, GST_STATES, isCharge, lineQty, lineUnit } from '@/lib/gst-invoice.mjs';
import { shipmentLines } from '@/lib/delivery.mjs';
import { formatRupees, useInvoiceText } from '../../components/invoice-form';
import { Paper } from '../../components/paper';
import { CLASSES, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '../../lib/stock-utils';

const CELL = 'border border-slate-300 px-1.5 py-1';
const load = (url) => fetch(url, { cache: 'no-store' }).then(async (res) => {
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || 'Failed to load');
  return json;
});

/** The paper that rides with one truck: its goods, and the invoice they belong to (GST Rule 55). */
export default function ChallanPage() {
  const { id } = useParams();
  const t = useInvoiceText();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const dispatchHref = `/stock?view=dispatches&entityType=outbound_shipment&entityId=${id}`;

  useEffect(() => {
    load(`/api/stock/outbound-shipments/${id}`)
      .then(async ({ shipment, items }) => {
        if (!shipment.sales_invoice_id) throw new Error(t('challanNeedsInvoice'));
        return { shipment, items, ...(await load(`/api/stock/sales-invoices/${shipment.sales_invoice_id}`)) };
      })
      .then(setData)
      .catch((err) => setError(err.message));
  }, [id]);

  if (error) {
    return (
      <div className={CLASSES.contentWrap}>
        <div role="alert" className={`${CLASSES.card} flex flex-col items-center gap-4 py-10 text-center`}>
          <p className="max-w-md text-sm text-muted-foreground">{error}</p>
          <Link href={dispatchHref} className={PILL_PRIMARY_BUTTON_CLASS}>{t('openDispatch')}</Link>
        </div>
      </div>
    );
  }
  if (!data) return <PageSkeleton />;

  const { shipment, invoice } = data;
  const business = data.seller?.business || {};
  // Names, HSN and GST come from the invoice; this truck's lines bring the quantities.
  const lines = shipmentLines(data.items).map((line) => {
    const billed = invoice.items.find((item) => !isCharge(item) && Number(item.itemId) === Number(line.itemId) && (item.sellUnit === 'piece') === (line.sellUnit === 'piece')) || {};
    return { ...billed, ...line, itemLabel: billed.itemLabel, hsnCode: billed.hsnCode, gstRate: billed.gstRate, ratePerUnit: billed.ratePerUnit ?? line.ratePerUnit };
  });
  const totals = computeInvoiceTotals(lines, business.stateCode, invoice.bill_to_state_code);

  return (
    <div className={`${CLASSES.contentWrap} print:max-w-none print:p-0`}>
      <style>{'@page { size: A4; margin: 10mm; }'}</style>
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href={dispatchHref} className={PILL_BUTTON_CLASS}><ArrowLeft className="h-3.5 w-3.5" /> {t('goBack')}</Link>
        <button type="button" onClick={() => window.print()} className={PILL_PRIMARY_BUTTON_CLASS}><Printer className="h-3.5 w-3.5" /> {t('print')}</button>
      </div>
      <Paper className="text-slate-900">
        <header className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-3">
          <div className="min-w-0">
            <h1 className="text-xl font-bold">{business.legalName}</h1>
            <p className="mt-1 whitespace-pre-line text-[12px] leading-snug">{business.address}</p>
            <p className="mt-1 text-[12px]"><b>GSTIN:</b> {business.gstin}</p>
          </div>
          <div className="text-right text-[12px]">
            <p className="text-lg font-bold uppercase tracking-wide">{t('challan')}</p>
            <p><b>DC-{shipment.id}</b> · {new Date(shipment.created_at).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }).replaceAll('/', '-')}</p>
            <p>{t('againstInvoice')}: <b>{shipment.invoice_number || invoice.invoice_number}</b></p>
            {shipment.ewb_no ? <p>{t('ewayBill')}: {shipment.ewb_no}</p> : null}
          </div>
        </header>
        <div className="mt-3 grid grid-cols-2 gap-3 text-[12px] leading-snug">
          <div className="border border-slate-300 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{t('shipToAddress')}</p>
            <b>{invoice.bill_to_name}</b>
            <p className="whitespace-pre-line">{invoice.ship_to_address || invoice.bill_to_address}</p>
            <p>{invoice.bill_to_phone}</p>
            <p>GSTIN: {invoice.bill_to_gstin || 'Unregistered'}</p>
            <p>{t('billToState')}: {GST_STATES[invoice.bill_to_state_code]}</p>
          </div>
          <div className="border border-slate-300 p-3">
            <p>{t('truckNo')}: <b>{shipment.truck_license_plate || shipment.truck_license_plate_snapshot || '—'}</b></p>
            <p>{t('driverName')}: {shipment.driver_name || shipment.driver_name_snapshot || '—'}</p>
          </div>
        </div>
        <table className="mt-3 w-full border-collapse text-[12px]">
          <thead>
            <tr className="bg-slate-100 text-left">
              <th className={CELL}>#</th><th className={CELL}>{t('description')}</th><th className={CELL}>{t('hsn')}</th>
              <th className={`${CELL} text-right`}>{t('qty')}</th><th className={`${CELL} text-right`}>{t('taxable')}</th><th className={`${CELL} text-right`}>{t('gst')}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={index}>
                <td className={CELL}>{index + 1}</td><td className={CELL}>{line.itemLabel}</td><td className={CELL}>{line.hsnCode}</td>
                <td className={`${CELL} text-right tabular-nums`}>{lineQty(line)} {lineUnit(line)}</td>
                <td className={`${CELL} text-right tabular-nums`}>{formatRupees(totals.lines[index].taxable)}</td>
                <td className={`${CELL} text-right tabular-nums`}>{totals.lines[index].gstRate}%</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-right text-[12px]">{t('goodsValue')}: <b>{formatRupees(totals.taxableTotal + totals.cgst + totals.sgst + totals.igst)}</b></p>
        <footer className="mt-12 flex justify-between text-[12px]">
          <p className="border-t border-slate-400 pt-1">{t('receivedBy')}</p>
          <p className="border-t border-slate-400 pt-1">For {business.legalName}</p>
        </footer>
      </Paper>
    </div>
  );
}
