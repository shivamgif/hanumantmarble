// Purchase and dispatch IDs belong to different tables. Keep the kind with each row.
export function approvalQueue(arrivals, dispatches, query = '', newest = false) {
  const needle = query.trim().toLowerCase();
  function entry(item, kind) {
    const inbound = kind === 'arrival';
    const submitted = item.submitted_at || (inbound ? item.created_at : item.dispatch_date);
    return {
      kind, item, key: kind + '-' + item.id,
      party: inbound ? item.supplier_name : item.customer_name,
      date: (inbound ? item.arrival_date : item.invoice_date) || submitted,
      submitted,
      time: Date.parse(submitted),
    };
  }
  return [
    ...arrivals.map((item) => entry(item, 'arrival')),
    ...dispatches.map((item) => entry(item, 'dispatch')),
  ].filter(({ item, party }) => !needle || [party, item.shipment_number, item.truck_license_plate, item.driver_name, item.maintainer_name]
    .some((field) => field?.toLowerCase().includes(needle)))
    .sort((a, b) => {
      if (!Number.isFinite(a.time)) return Number.isFinite(b.time) ? 1 : 0;
      if (!Number.isFinite(b.time)) return -1;
      return newest ? b.time - a.time : a.time - b.time;
    });
}
