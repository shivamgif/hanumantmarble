-- Phase 4B: godowns that don't load in the app follow Tally.

-- From this day, the godown's Tally sales leave its stock on sync (and its
-- Tally purchases enter). Null: stored only (or trucks load in the app).
-- Set by a person in Settings → Tally → Godowns, after its opening stock.
ALTER TABLE stock_locations ADD COLUMN IF NOT EXISTS tally_start_date DATE;

-- One live issued record per Tally invoice and godown: a retried push can't take stock out twice.
CREATE UNIQUE INDEX IF NOT EXISTS uq_outbound_tally_issue
  ON stock_outbound_shipments (tenant_id, tally_voucher_id, source_location_id)
  WHERE created_by = 'tally-issue' AND status <> 'cancelled';

-- A Tally purchase entered on sync (part 3), once per godown.
ALTER TABLE stock_inbound_shipments ADD COLUMN IF NOT EXISTS tally_voucher_id BIGINT REFERENCES tally_vouchers(id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inbound_tally_issue
  ON stock_inbound_shipments (tenant_id, tally_voucher_id, destination_location_id)
  WHERE created_by = 'tally-issue' AND status <> 'cancelled';
