-- Tally sync, Phase 2 part B: Tally's item list, so people can link each item
-- to an app product (Settings → Tally → Products). Sent by the Tally PC once a
-- day at start-up when Tally's masters changed (or imported once from a saved
-- reply, scripts/import-tally-items.mjs). Tally's data, not a decision: no
-- row audit. Names are Tally's exact strings; a name is one item for the
-- tenant across the yearly companies.
CREATE TABLE tally_items (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  company_id BIGINT NOT NULL REFERENCES tally_companies(id),
  name TEXT NOT NULL,
  stock_group TEXT,
  unit TEXT,
  master_id BIGINT,
  closing_qty NUMERIC(14,3),
  -- FALSE once the latest list from its company no longer has it (renamed or deleted in Tally).
  in_tally BOOLEAN NOT NULL DEFAULT TRUE,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name)
);
CREATE INDEX idx_tally_items_group ON tally_items (tenant_id, stock_group, unit) WHERE in_tally;
ALTER TABLE tally_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tally_items USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));

-- The company's AltMstId when its item list was last stored: the script sends
-- the list again only when Tally's masters have changed since.
ALTER TABLE tally_companies ADD COLUMN items_alt_mst_id BIGINT;
