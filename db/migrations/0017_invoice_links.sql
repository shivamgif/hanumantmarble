-- Invoice links a customer opens from WhatsApp without logging in. Only the
-- SHA-256 of each link's secret is stored: a copy of this table opens nothing.
-- A link lasts 30 days and can be revoked; it shows one invoice, read-only.
CREATE TABLE stock_invoice_links (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  sales_invoice_id BIGINT NOT NULL REFERENCES stock_sales_invoices(id) ON DELETE CASCADE,
  -- Global, not per tenant: a visitor has no tenant until the link names one.
  token_hash TEXT NOT NULL UNIQUE,
  created_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '30 days',
  revoked_at TIMESTAMPTZ,
  view_count INT NOT NULL DEFAULT 0,
  last_viewed_at TIMESTAMPTZ
);
CREATE INDEX idx_stock_invoice_links_invoice ON stock_invoice_links (tenant_id, sales_invoice_id);
ALTER TABLE stock_invoice_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_invoice_links USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));

-- The one lookup that runs before a tenant is known: which tenant a live link
-- belongs to. It returns nothing else; the invoice itself is then read under
-- that tenant's RLS, like any other request.
CREATE FUNCTION invoice_link_tenant(p_token_hash TEXT) RETURNS INT
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
  AS $$ SELECT tenant_id FROM stock_invoice_links
         WHERE token_hash = p_token_hash AND revoked_at IS NULL AND expires_at > NOW() $$;
REVOKE ALL ON FUNCTION invoice_link_tenant(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION invoice_link_tenant(TEXT) TO app_rw;

-- Every message sent to a customer on WhatsApp. Shaped for the Cloud API from
-- day one: a template name plus its {{n}} values, so switching delivery from
-- 'manual' (staff press send in WhatsApp) to 'cloud_api' changes no rows.
-- status: 'opened_in_whatsapp' for manual; the API later writes
-- sent / delivered / read / failed, keyed by provider_message_id.
CREATE TABLE stock_whatsapp_messages (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  sales_invoice_id BIGINT REFERENCES stock_sales_invoices(id) ON DELETE CASCADE,
  link_id BIGINT REFERENCES stock_invoice_links(id) ON DELETE SET NULL,
  to_phone TEXT NOT NULL CHECK (to_phone ~ '^[1-9][0-9]{7,14}$'),
  template_name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  params JSONB NOT NULL DEFAULT '[]',
  channel TEXT NOT NULL CHECK (channel IN ('manual', 'cloud_api')),
  status TEXT NOT NULL,
  provider_message_id TEXT,
  error TEXT,
  created_by_user_id BIGINT REFERENCES stock_app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_stock_whatsapp_messages_invoice ON stock_whatsapp_messages (tenant_id, sales_invoice_id, created_at DESC);
ALTER TABLE stock_whatsapp_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_whatsapp_messages USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));
