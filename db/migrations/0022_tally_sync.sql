-- Tally sync, Phase 1: store what Tally says, check it, and show a person what
-- needs a decision. Nothing here moves stock or changes dispatches/customers.
-- Plan: ~/.claude/plans/business-state-is-uttar-eager-squid-*.md (Phase 1).

-- One per Tally PC that pushes. Only the SHA-256 of its token is stored.
CREATE TABLE tally_sync_sources (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  business_id BIGINT NOT NULL REFERENCES stock_businesses(id),
  label TEXT NOT NULL,
  -- Global, not per tenant: the script has no tenant until its token names one.
  token_hash TEXT NOT NULL UNIQUE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at TIMESTAMPTZ,
  last_push_at TIMESTAMPTZ,
  company_open BOOLEAN,
  last_error TEXT,
  last_error_at TIMESTAMPTZ,
  created_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE tally_sync_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tally_sync_sources USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));

-- The one lookup before a tenant is known: which tenant an enabled source's
-- token belongs to. Everything after runs under that tenant's RLS.
CREATE FUNCTION tally_source_tenant(p_token_hash TEXT) RETURNS TABLE (tenant_id INT, source_id BIGINT)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT s.tenant_id, s.id FROM tally_sync_sources s WHERE s.token_hash = p_token_hash AND s.enabled $$;
REVOKE ALL ON FUNCTION tally_source_tenant(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tally_source_tenant(TEXT) TO app_rw;

-- A Tally company (a new one each financial year). Its vouchers are used only
-- once a person confirms it. The cursors are the app's: the script keeps a
-- copy only from the app's reply.
CREATE TABLE tally_companies (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  source_id BIGINT NOT NULL REFERENCES tally_sync_sources(id),
  name TEXT NOT NULL,
  guid TEXT NOT NULL,
  books_from DATE,
  fy_start DATE,
  fy_end DATE,
  alter_id_cursor BIGINT NOT NULL DEFAULT 0,
  last_master_id BIGINT NOT NULL DEFAULT 0,
  alt_vch_id BIGINT,
  confirmed_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, guid)
);
ALTER TABLE tally_companies ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tally_companies USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));
CREATE TRIGGER trg_audit_tally_companies AFTER INSERT OR DELETE ON tally_companies FOR EACH ROW EXECUTE FUNCTION audit_row_change();
-- Cursors move on every push: audit only what Tally renames or a person decides.
CREATE TRIGGER trg_audit_tally_companies_change AFTER UPDATE ON tally_companies FOR EACH ROW
  WHEN ((OLD.name, OLD.fy_start, OLD.fy_end, OLD.confirmed_by_user_id, OLD.confirmed_at)
        IS DISTINCT FROM (NEW.name, NEW.fy_start, NEW.fy_end, NEW.confirmed_by_user_id, NEW.confirmed_at))
  EXECUTE FUNCTION audit_row_change();

-- A Tally series and what it means in the app. proposed_kind comes from the
-- type's parent (lib/tally-validate.mjs proposeKind); kind is set only when a
-- person confirms. Until then its vouchers are held.
CREATE TABLE tally_voucher_types (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  company_id BIGINT NOT NULL REFERENCES tally_companies(id),
  name TEXT NOT NULL,
  parent TEXT,
  proposed_kind TEXT NOT NULL CHECK (proposed_kind IN ('sale', 'credit_note', 'transfer', 'ignore')),
  kind TEXT CHECK (kind IN ('sale', 'credit_note', 'transfer', 'ignore')),
  number_prefix TEXT,
  confirmed_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, name),
  CHECK ((kind IS NULL) = (confirmed_at IS NULL))
);
ALTER TABLE tally_voucher_types ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tally_voucher_types USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));
CREATE TRIGGER trg_audit_tally_voucher_types AFTER INSERT OR DELETE ON tally_voucher_types FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER trg_audit_tally_voucher_types_change AFTER UPDATE ON tally_voucher_types FOR EACH ROW
  WHEN ((OLD.name, OLD.parent, OLD.kind, OLD.number_prefix, OLD.confirmed_by_user_id, OLD.confirmed_at)
        IS DISTINCT FROM (NEW.name, NEW.parent, NEW.kind, NEW.number_prefix, NEW.confirmed_by_user_id, NEW.confirmed_at))
  EXECUTE FUNCTION audit_row_change();

-- One row per Tally voucher of a synced kind. Identity is the GUID: numbers can
-- be reused after a delete. No row audit (every Tally edit would copy the whole
-- row into the log); decisions are logged with logAudit instead.
--   state: ok | held (a person must decide) | accepted (held, a person accepted it)
--          | ignored (a person, or V7) | history (header only, from the year import)
--   goods_hash: an edit with the same goods changes nothing downstream.
CREATE TABLE tally_vouchers (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  company_id BIGINT NOT NULL REFERENCES tally_companies(id),
  guid TEXT NOT NULL,
  master_id BIGINT,
  alter_id BIGINT,
  kind TEXT CHECK (kind IN ('sale', 'credit_note', 'transfer', 'ignore')),
  voucher_type TEXT NOT NULL,
  voucher_number TEXT NOT NULL,
  voucher_date DATE,
  party_ledger TEXT,
  party_gstin TEXT,
  place_of_supply TEXT,
  vehicle TEXT,
  salesman_raw TEXT,
  reference TEXT,
  taxable NUMERIC(14,2),
  grand_total NUMERIC(14,2),
  is_cancelled BOOLEAN NOT NULL DEFAULT FALSE,
  state TEXT NOT NULL CHECK (state IN ('ok', 'held', 'accepted', 'ignored', 'history')),
  problems JSONB NOT NULL DEFAULT '[]',
  not_linked JSONB,
  goods_hash TEXT,
  lines_loaded BOOLEAN NOT NULL DEFAULT FALSE,
  data JSONB,
  decided_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  missing_since TIMESTAMPTZ,
  deleted_in_tally_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, guid),
  CHECK (state <> 'accepted' OR (decided_by_user_id IS NOT NULL AND decision_note IS NOT NULL))
);
CREATE INDEX idx_tally_vouchers_number ON tally_vouchers (tenant_id, kind, voucher_type, voucher_number);
CREATE INDEX idx_tally_vouchers_state ON tally_vouchers (tenant_id, state) WHERE state IN ('held', 'ok');
CREATE INDEX idx_tally_vouchers_date ON tally_vouchers (tenant_id, voucher_date);
CREATE INDEX idx_tally_vouchers_master ON tally_vouchers (tenant_id, company_id, master_id);
ALTER TABLE tally_vouchers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tally_vouchers USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));

-- One row per godown allocation of a voucher line, with Tally's exact strings.
-- Replaced as a whole when a newer copy of the voucher arrives.
CREATE TABLE tally_voucher_lines (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  voucher_id BIGINT NOT NULL REFERENCES tally_vouchers(id) ON DELETE CASCADE,
  line_no INT NOT NULL,
  batch_no INT NOT NULL DEFAULT 1,
  direction TEXT NOT NULL DEFAULT '' CHECK (direction IN ('', 'in', 'out')),
  tally_item TEXT NOT NULL,
  qty NUMERIC(14,3),
  unit TEXT,
  rate NUMERIC(14,4),
  amount NUMERIC(14,2),
  hsn TEXT,
  gst_rate NUMERIC(5,2),
  godown TEXT,
  dest_godown TEXT
);
CREATE INDEX idx_tally_voucher_lines_voucher ON tally_voucher_lines (tenant_id, voucher_id);
ALTER TABLE tally_voucher_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tally_voucher_lines USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));

-- The confirmed back-link of an app dispatch to its Tally invoice. Set only
-- when a person confirms it (Settings → Tally → Dispatch links). A part load
-- links several dispatches to one voucher.
ALTER TABLE stock_outbound_shipments ADD COLUMN tally_voucher_id BIGINT REFERENCES tally_vouchers(id) ON DELETE SET NULL;
CREATE INDEX idx_stock_outbound_shipments_tally ON stock_outbound_shipments (tenant_id, tally_voucher_id) WHERE tally_voucher_id IS NOT NULL;
