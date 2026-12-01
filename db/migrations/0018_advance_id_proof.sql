-- Optional PAN or Aadhaar of the customer paying a large advance (over ₹50,000).
-- PAN is kept as typed; Aadhaar only as XXXXXXXX + its last four digits, never in full.
ALTER TABLE stock_sales_invoices ADD COLUMN advance_id_proof TEXT;
