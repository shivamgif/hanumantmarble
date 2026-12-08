-- Stock per godown. stock_location_stock holds each item's balance at each
-- warehouse/yard; stock_items.current_* stays as the company total, kept equal
-- to the sum by a trigger, and nothing else may write it. Every stock change
-- goes through moveStock (lib/location-stock.js).
--
-- Run after hours and publish the matching deploy straight away: old code
-- fails against the guard, new code fails without the table.

-- The godown stock lands in when nothing else is named. One per company: its
-- oldest active warehouse or yard (Adhar Khera for Hanumant Marble, where the
-- trucks load), or a new "Main Godown" when it has none.
ALTER TABLE stock_locations ADD COLUMN is_stock_default BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX uq_stock_locations_stock_default ON stock_locations (tenant_id) WHERE is_stock_default;

INSERT INTO stock_locations (tenant_id, name, location_type, business_id)
SELECT t.id, 'Main Godown', 'warehouse', (SELECT MIN(b.id) FROM stock_businesses b WHERE b.tenant_id = t.id)
  FROM tenants t
 WHERE NOT EXISTS (SELECT 1 FROM stock_locations l
                    WHERE l.tenant_id = t.id AND l.is_active AND l.location_type IN ('warehouse', 'yard'));
UPDATE stock_locations SET is_stock_default = TRUE
 WHERE id IN (SELECT DISTINCT ON (tenant_id) id FROM stock_locations
               WHERE is_active AND location_type IN ('warehouse', 'yard') ORDER BY tenant_id, id);

CREATE TABLE stock_location_stock (
  tenant_id INT NOT NULL DEFAULT app_tenant() REFERENCES tenants(id),
  item_id BIGINT NOT NULL REFERENCES stock_items(id),
  location_id BIGINT NOT NULL REFERENCES stock_locations(id),
  whole_qty INT NOT NULL DEFAULT 0 CHECK (whole_qty >= 0),
  piece_remainder INT NOT NULL DEFAULT 0 CHECK (piece_remainder >= 0),
  broken_qty INT NOT NULL DEFAULT 0 CHECK (broken_qty >= 0),
  broken_piece_remainder INT NOT NULL DEFAULT 0 CHECK (broken_piece_remainder >= 0),
  sqft NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (sqft >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (item_id, location_id)
);
CREATE INDEX idx_stock_location_stock_location ON stock_location_stock (tenant_id, location_id);
ALTER TABLE stock_location_stock ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_location_stock USING (tenant_id = (SELECT app_tenant())) WITH CHECK (tenant_id = (SELECT app_tenant()));

-- Cut-over: everything on hand is at the default godown until it is split (scripts/split-opening-stock.mjs).
INSERT INTO stock_location_stock (tenant_id, item_id, location_id, whole_qty, piece_remainder, broken_qty, broken_piece_remainder, sqft)
SELECT i.tenant_id, i.id, l.id, i.current_whole_qty, i.current_piece_remainder, i.current_broken_qty, i.current_broken_piece_remainder, i.current_sqft
  FROM stock_items i
  JOIN stock_locations l ON l.tenant_id = i.tenant_id AND l.is_stock_default
 WHERE i.current_whole_qty > 0 OR i.current_piece_remainder > 0 OR i.current_broken_qty > 0
    OR i.current_broken_piece_remainder > 0 OR i.current_sqft > 0;

DO $$
DECLARE missing INT;
BEGIN
  SELECT COUNT(*) INTO missing FROM stock_items i
   WHERE (i.current_whole_qty > 0 OR i.current_piece_remainder > 0 OR i.current_broken_qty > 0
          OR i.current_broken_piece_remainder > 0 OR i.current_sqft > 0)
     AND NOT EXISTS (SELECT 1 FROM stock_location_stock s WHERE s.item_id = i.id);
  IF missing > 0 THEN RAISE EXCEPTION '% items with stock got no godown row', missing; END IF;
END $$;

-- Company total = sum over godowns, loose pieces rolled into boxes (perBox in lib/location-stock.mjs).
CREATE FUNCTION stock_location_rollup() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target BIGINT := COALESCE(NEW.item_id, OLD.item_id);
BEGIN
  UPDATE stock_items i
     SET current_whole_qty = s.whole + s.rem / s.size,
         current_piece_remainder = s.rem % s.size,
         current_broken_qty = s.broken + s.broken_rem / s.size,
         current_broken_piece_remainder = s.broken_rem % s.size,
         current_sqft = s.sqft,
         updated_at = NOW()
    FROM (SELECT COALESCE(SUM(ls.whole_qty), 0) AS whole, COALESCE(SUM(ls.piece_remainder), 0) AS rem,
                 COALESCE(SUM(ls.broken_qty), 0) AS broken, COALESCE(SUM(ls.broken_piece_remainder), 0) AS broken_rem,
                 COALESCE(SUM(ls.sqft), 0) AS sqft,
                 CASE WHEN it.unit_of_measure <> 'bag' AND it.pieces_per_box > 1 THEN it.pieces_per_box ELSE 1 END AS size
            FROM stock_items it LEFT JOIN stock_location_stock ls ON ls.item_id = it.id
           WHERE it.id = target GROUP BY it.id) s
   WHERE i.id = target;
  RETURN NULL;
END $$;
CREATE TRIGGER stock_location_rollup AFTER INSERT OR UPDATE OR DELETE ON stock_location_stock
  FOR EACH ROW EXECUTE FUNCTION stock_location_rollup();

-- Any other write to the totals is a code path that skipped moveStock: fail it.
CREATE FUNCTION stock_items_rollup_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.current_whole_qty = 0 AND NEW.current_piece_remainder = 0 AND NEW.current_broken_qty = 0
       AND NEW.current_broken_piece_remainder = 0 AND NEW.current_sqft = 0 THEN RETURN NEW; END IF;
  ELSIF (NEW.current_whole_qty, NEW.current_piece_remainder, NEW.current_broken_qty, NEW.current_broken_piece_remainder, NEW.current_sqft)
        IS NOT DISTINCT FROM
        (OLD.current_whole_qty, OLD.current_piece_remainder, OLD.current_broken_qty, OLD.current_broken_piece_remainder, OLD.current_sqft) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Stock quantities live in stock_location_stock: use lib/location-stock.js' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER stock_items_rollup_guard
  BEFORE INSERT OR UPDATE OF current_whole_qty, current_piece_remainder, current_broken_qty, current_broken_piece_remainder, current_sqft
  ON stock_items FOR EACH ROW EXECUTE FUNCTION stock_items_rollup_guard();

-- The godown a dispatch loads at. NULL on older rows = the company's default godown.
ALTER TABLE stock_outbound_shipments ADD COLUMN source_location_id BIGINT REFERENCES stock_locations(id);

-- New movements say which godown moved.
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_location_required CHECK (location_id IS NOT NULL) NOT VALID;

-- A move between godowns is a change request another person approves (app/api/stock/stock-transfers).
ALTER TABLE stock_change_requests DROP CONSTRAINT stock_change_requests_request_type_check;
ALTER TABLE stock_change_requests ADD CONSTRAINT stock_change_requests_request_type_check
  CHECK (request_type = ANY (ARRAY['create', 'update', 'delete', 'correct', 'approve', 'reject', 'reopen', 'adjust', 'transfer']));
