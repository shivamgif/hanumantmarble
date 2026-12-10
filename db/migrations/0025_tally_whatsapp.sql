-- A Tally invoice sent to a customer on WhatsApp, like an app invoice: the
-- 30-day link and the message log name either an app invoice or a Tally
-- voucher, never both. Only a sale whose items have arrived is sent
-- (lib/tally-invoices.js tallySendProblem).
ALTER TABLE stock_invoice_links
  ALTER COLUMN sales_invoice_id DROP NOT NULL,
  ADD COLUMN tally_voucher_id BIGINT REFERENCES tally_vouchers(id) ON DELETE CASCADE,
  ADD CONSTRAINT stock_invoice_links_one_invoice CHECK (num_nonnulls(sales_invoice_id, tally_voucher_id) = 1);
CREATE INDEX idx_stock_invoice_links_tally ON stock_invoice_links (tenant_id, tally_voucher_id) WHERE tally_voucher_id IS NOT NULL;

ALTER TABLE stock_whatsapp_messages
  ADD COLUMN tally_voucher_id BIGINT REFERENCES tally_vouchers(id) ON DELETE CASCADE,
  ADD CONSTRAINT stock_whatsapp_messages_one_invoice CHECK (num_nonnulls(sales_invoice_id, tally_voucher_id) <= 1);
CREATE INDEX idx_stock_whatsapp_messages_tally ON stock_whatsapp_messages (tenant_id, tally_voucher_id, created_at DESC) WHERE tally_voucher_id IS NOT NULL;
