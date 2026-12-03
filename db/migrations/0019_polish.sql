-- Price list, stock counts, part deliveries, purchase orders, evening summary.
-- Additive except for one index: an invoice may now leave on several trucks.

-- Price list, GST included, per box / bag / sqft. Not selling_price: every
-- purchase overwrites that one, usually with nothing.
ALTER TABLE stock_items
  ADD COLUMN list_rate NUMERIC(12,2),
  ADD COLUMN min_rate NUMERIC(12,2),
  -- Set by hand: purchases stop recalculating it.
  ADD COLUMN reorder_locked BOOLEAN NOT NULL DEFAULT FALSE;

-- One live dispatch per invoice becomes many. The app locks the invoice row
-- and checks quantities, so two trucks cannot take the same boxes.
DROP INDEX uq_outbound_live_sales_invoice;
CREATE INDEX idx_outbound_sales_invoice ON stock_outbound_shipments (sales_invoice_id) WHERE sales_invoice_id IS NOT NULL;
-- An approver said nothing more will be sent (cut short, or it left on a dispatch that was never linked).
ALTER TABLE stock_sales_invoices ADD COLUMN delivery_closed_at TIMESTAMPTZ;

-- Orders to suppliers. What arrived is worked out from the purchases linked by purchase_order_id.
ALTER TABLE stock_purchase_orders ADD COLUMN items JSONB NOT NULL DEFAULT '[]';
COMMENT ON TABLE stock_purchase_orders IS 'Orders to suppliers (0019). Received quantities come from linked purchases.';

-- The evening summary runs for every company; app_rw sees none without a tenant.
CREATE FUNCTION active_tenant_ids() RETURNS SETOF INT
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT id FROM tenants WHERE status <> 'suspended' ORDER BY id $$;
REVOKE ALL ON FUNCTION active_tenant_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION active_tenant_ids() TO app_rw;
