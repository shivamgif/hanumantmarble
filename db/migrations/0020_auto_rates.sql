-- Selling rates follow purchase prices (lib/price-update.js).
-- Typed by hand: purchases leave the item's rates alone. Clearing both turns it off again.
ALTER TABLE stock_items ADD COLUMN rates_locked BOOLEAN NOT NULL DEFAULT FALSE;

-- Percent above the purchase price, for the list rate and the lowest allowed.
-- Only companies with this setting are re-priced.
UPDATE tenants SET settings = settings || '{"markup": {"list": 25, "min": 15}}'::jsonb WHERE id = 1;
