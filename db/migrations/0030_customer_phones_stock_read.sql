-- Before Phase 4B: a customer's other numbers, and Tally's stock per godown.

-- Every number a customer is known by, as 10-digit keys (PHONE_KEY). `phone`
-- stays the main number. Filled from the invoices of the Tally party linked to
-- the customer (a number on two parties is left out), and matched by the
-- forms and the Tally customer screens alongside `phone`. Never unique: one
-- number can still hold several customers (customer identity rule).
ALTER TABLE stock_customers ADD COLUMN IF NOT EXISTS phones TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_stock_customers_phones ON stock_customers USING GIN (phones);

-- A read of Tally's closing stock per item and godown, done by the Tally PC
-- at its next start-up after a manager asks for one. Tally's data, not a
-- decision: no row audit. alt_vch_before/after are the company's voucher
-- counter around the read: different means Tally changed while it read.
CREATE TABLE tally_stock_reads (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'reading', 'done', 'stopped')),
  requested_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  alt_vch_before BIGINT,
  alt_vch_after BIGINT,
  items_read INT NOT NULL DEFAULT 0,
  -- Item names the script would not send (a " in the name), and why it stopped.
  skipped TEXT[] NOT NULL DEFAULT '{}',
  note TEXT
);
CREATE INDEX idx_tally_stock_reads_tenant ON tally_stock_reads (tenant_id, id DESC);
-- At most one read waiting or running.
CREATE UNIQUE INDEX uq_tally_stock_reads_open ON tally_stock_reads (tenant_id) WHERE status IN ('requested', 'reading');
ALTER TABLE tally_stock_reads ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tally_stock_reads USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));

-- One item's closing quantity at one godown in a read (Tally's exact names).
CREATE TABLE tally_stock_lines (
  read_id BIGINT NOT NULL REFERENCES tally_stock_reads(id) ON DELETE CASCADE,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  tally_item TEXT NOT NULL,
  godown TEXT NOT NULL,
  qty NUMERIC(14,3) NOT NULL,
  unit TEXT,
  PRIMARY KEY (read_id, tally_item, godown)
);
CREATE INDEX idx_tally_stock_lines_tenant ON tally_stock_lines (tenant_id, read_id);
ALTER TABLE tally_stock_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tally_stock_lines USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));

-- Items Tally shows below zero at a godown, kept to be counted later; never
-- copied into the app. hint: why it is likely negative ('renamed': another
-- Tally name of the same product is positive there; 'display': DISPLAY holds
-- it; 'other_godown': positive elsewhere). A row stays until it is counted
-- (its count sheet approved) or a person dismisses it with a note. Every read
-- touches these rows, so decisions go to the audit log (logAudit), not a row trigger.
CREATE TABLE tally_count_later (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  tally_item TEXT NOT NULL,
  godown TEXT NOT NULL,
  item_id BIGINT REFERENCES stock_items(id),
  location_id BIGINT REFERENCES stock_locations(id),
  tally_qty NUMERIC(14,3) NOT NULL,
  unit TEXT,
  hint TEXT CHECK (hint IN ('renamed', 'display', 'other_godown')),
  first_read_id BIGINT NOT NULL REFERENCES tally_stock_reads(id),
  last_read_id BIGINT NOT NULL REFERENCES tally_stock_reads(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'counted', 'dismissed')),
  count_sheet_id BIGINT REFERENCES stock_count_sheets(id) ON DELETE SET NULL,
  note TEXT,
  decided_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, tally_item, godown),
  CHECK (status <> 'dismissed' OR note IS NOT NULL)
);
CREATE INDEX idx_tally_count_later_open ON tally_count_later (tenant_id, location_id) WHERE status = 'open';
ALTER TABLE tally_count_later ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tally_count_later USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));
