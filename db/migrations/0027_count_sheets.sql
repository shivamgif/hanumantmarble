-- Blind count sheets (Stock → Count sheets): a godown's products, counted by
-- several people over a day or two without seeing the app's figures. A
-- manager starts a sheet; each counted line is saved as it is typed, under the
-- counter's name; submitting turns the differences into an ordinary stock
-- count request (stock_change_requests, request_type 'adjust') that another
-- approver confirms. Rejecting it opens the sheet again for a recount.
CREATE TABLE stock_count_sheets (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  sheet_number TEXT NOT NULL,
  location_id BIGINT NOT NULL REFERENCES stock_locations(id),
  brand_id BIGINT REFERENCES stock_brands(id),
  type_id BIGINT REFERENCES stock_types(id),
  -- The products listed when the sheet was made; products found on the shelf are added to it.
  item_ids BIGINT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'approved', 'cancelled')),
  change_request_id BIGINT REFERENCES stock_change_requests(id) ON DELETE SET NULL,
  created_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  submitted_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, sheet_number)
);
CREATE INDEX idx_stock_count_sheets_status ON stock_count_sheets (tenant_id, status);
ALTER TABLE stock_count_sheets ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_count_sheets USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));
CREATE TRIGGER trg_audit_stock_count_sheets AFTER INSERT OR UPDATE OR DELETE ON stock_count_sheets FOR EACH ROW EXECUTE FUNCTION audit_row_change();

-- One counted product on a sheet: { whole, pieces, broken, sqft } as typed.
-- Not row-audited: every keystroke save would copy the row into the audit log;
-- the counter and time are on the row, and the submitted request keeps them.
CREATE TABLE stock_count_sheet_lines (
  sheet_id BIGINT NOT NULL REFERENCES stock_count_sheets(id) ON DELETE CASCADE,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  item_id BIGINT NOT NULL REFERENCES stock_items(id),
  counted JSONB NOT NULL,
  counted_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  counted_by_name TEXT,
  counted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (sheet_id, item_id)
);
CREATE INDEX idx_stock_count_sheet_lines_tenant ON stock_count_sheet_lines (tenant_id, sheet_id);
ALTER TABLE stock_count_sheet_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_count_sheet_lines USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));
