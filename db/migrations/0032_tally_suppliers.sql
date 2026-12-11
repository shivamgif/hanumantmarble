-- Phase 4B part 3: Tally purchases at godowns that follow Tally.

-- A Tally supplier ledger (exact name) is one app supplier, linked by a
-- person (Settings → Tally → Suppliers), like a party ledger is one customer.
ALTER TABLE tally_links DROP CONSTRAINT tally_links_kind_check;
ALTER TABLE tally_links ADD CONSTRAINT tally_links_kind_check
  CHECK (kind IN ('godown', 'series', 'salesman', 'group', 'item', 'party', 'supplier'));

-- Tally's goods on the purchase when it entered stock: a different hash later
-- lists it under "Changed in Tally after entry" for a person to apply.
ALTER TABLE stock_inbound_shipments ADD COLUMN IF NOT EXISTS tally_goods_hash TEXT;
