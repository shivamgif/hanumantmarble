-- Tally sync, Phase 2: what each Tally name means in the app.
-- A row is a decision a person confirmed (Settings → Tally → Names). Proposals
-- are worked out on the fly (lib/tally-links.mjs) and never stored, so nothing
-- is linked until someone confirms it. Tally's exact string is kept for
-- matching; the app's own names are what people see.
--
--   godown   → a stock location. meta.role: 'stock' (a warehouse/yard),
--              'display' (the showroom's display stock), 'broken' (Tally's
--              "Brakage": broken stock at the godown of the invoice's other
--              lines, so no target).
--   series   → the branch (location) a sale or credit-note series bills from.
--   salesman → the app user behind a "NAME (PHONE)" tag.
--   group, item, party → Phase 2 parts B and C.
CREATE TABLE tally_links (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  kind TEXT NOT NULL CHECK (kind IN ('godown', 'series', 'salesman', 'group', 'item', 'party')),
  tally_name TEXT NOT NULL,
  target_id BIGINT,
  meta JSONB NOT NULL DEFAULT '{}',
  confirmed_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, kind, tally_name),
  CHECK (target_id IS NOT NULL OR (kind = 'godown' AND meta->>'role' = 'broken'))
);
CREATE INDEX idx_tally_links_target ON tally_links (tenant_id, kind, target_id);
ALTER TABLE tally_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tally_links USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));
CREATE TRIGGER trg_audit_tally_links AFTER INSERT OR UPDATE OR DELETE ON tally_links FOR EACH ROW EXECUTE FUNCTION audit_row_change();

-- Spelling fixes for Tally words (part B), confirmed once and applied to every
-- name the app creates from Tally. fix NULL = the word is right as it is.
CREATE TABLE tally_word_fixes (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  word TEXT NOT NULL CHECK (word = upper(word)),
  fix TEXT,
  confirmed_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, word)
);
ALTER TABLE tally_word_fixes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tally_word_fixes USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));
CREATE TRIGGER trg_audit_tally_word_fixes AFTER INSERT OR UPDATE OR DELETE ON tally_word_fixes FOR EACH ROW EXECUTE FUNCTION audit_row_change();

-- Purchases are stored (no stock effect yet), ready for Ring Road's receiving.
ALTER TABLE tally_voucher_types DROP CONSTRAINT tally_voucher_types_proposed_kind_check,
  ADD CONSTRAINT tally_voucher_types_proposed_kind_check CHECK (proposed_kind IN ('sale', 'credit_note', 'transfer', 'purchase', 'ignore'));
ALTER TABLE tally_voucher_types DROP CONSTRAINT tally_voucher_types_kind_check,
  ADD CONSTRAINT tally_voucher_types_kind_check CHECK (kind IN ('sale', 'credit_note', 'transfer', 'purchase', 'ignore'));
ALTER TABLE tally_vouchers DROP CONSTRAINT tally_vouchers_kind_check,
  ADD CONSTRAINT tally_vouchers_kind_check CHECK (kind IN ('sale', 'credit_note', 'transfer', 'purchase', 'ignore'));
