-- Phase 4A: Tally invoices become "To load" dispatches at the godowns that
-- load trucks in the app.
--
-- A To load item is a dispatch with approval_status 'draft': status 'draft'
-- while it waits, 'cancelled' once a manager closes it ("Won't load here",
-- the reason in approval_notes). It never moves stock and no count, queue or
-- invoice total reads it. Loading it sends it for approval like any dispatch.
ALTER TABLE stock_outbound_shipments DROP CONSTRAINT IF EXISTS stock_outbound_shipments_approval_status_check;
ALTER TABLE stock_outbound_shipments ADD CONSTRAINT stock_outbound_shipments_approval_status_check
  CHECK (approval_status IN ('draft', 'pending', 'reviewed', 'approved', 'rejected', 'changes_requested'));

-- Tally's goods on the invoice when this dispatch was sent for approval
-- (tally_vouchers.goods_hash). A later Tally edit with other goods lists it
-- under "Changed in Tally after loading" until a person marks it fine.
ALTER TABLE stock_outbound_shipments ADD COLUMN IF NOT EXISTS tally_goods_hash TEXT;

-- One open To load item per Tally invoice and godown: a retried push can't make two.
CREATE UNIQUE INDEX IF NOT EXISTS uq_outbound_tally_to_load
  ON stock_outbound_shipments (tenant_id, tally_voucher_id, source_location_id)
  WHERE approval_status = 'draft' AND status = 'draft';

-- Trucks load here in the app: Tally sales from this godown become To load
-- items. Switched on by a person in Settings → Branches.
ALTER TABLE stock_locations ADD COLUMN IF NOT EXISTS loads_in_app BOOLEAN NOT NULL DEFAULT FALSE;

-- The day To load items start from is tenants.settings.tally.loadFrom (no schema change).
