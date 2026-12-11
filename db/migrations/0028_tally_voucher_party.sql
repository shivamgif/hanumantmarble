-- The party as analytics reads it, worked out once when a voucher is stored
-- instead of on every page load (the text parsing was most of the cost of
-- every sales figure). Generated columns: Postgres fills them for the rows
-- already there and keeps them in step on every insert and update, so the
-- Tally sync needs no change.
--
-- Tally's party ledger is the name, 2+ spaces, then the area:
-- "MEERA JOSHI        GREEN PARK".
--   party_name     "Meera Joshi" (NULL when blank)
--   party_area     "Green Park" (NULL when none)
--   customer_key   "MEERA JOSHI|9000000131": name + the first valid mobile,
--                  the same key app customers get (lib/stock-analytics-sql.mjs)
--   party_pincode  the party's 6-digit PIN, NULL when missing or malformed
ALTER TABLE tally_vouchers
  ADD COLUMN IF NOT EXISTS party_name TEXT GENERATED ALWAYS AS (
    NULLIF(INITCAP(TRIM(REGEXP_REPLACE(
      SPLIT_PART(REGEXP_REPLACE(TRIM(party_ledger), '\s{2,}', CHR(1)), CHR(1), 1), '\s+', ' ', 'g'))), '')
  ) STORED,
  ADD COLUMN IF NOT EXISTS party_area TEXT GENERATED ALWAYS AS (
    NULLIF(INITCAP(TRIM(REGEXP_REPLACE(
      SPLIT_PART(REGEXP_REPLACE(TRIM(party_ledger), '\s{2,}', CHR(1)), CHR(1), 2), '\s+', ' ', 'g'))), '')
  ) STORED,
  ADD COLUMN IF NOT EXISTS customer_key TEXT GENERATED ALWAYS AS (
    UPPER(TRIM(REGEXP_REPLACE(
      COALESCE(SPLIT_PART(REGEXP_REPLACE(TRIM(party_ledger), '\s{2,}', CHR(1)), CHR(1), 1), ''), '\s+', ' ', 'g')))
    || '|' || RIGHT(REGEXP_REPLACE(COALESCE(data->'phones'->'valid'->>0, ''), '\D', '', 'g'), 10)
  ) STORED,
  ADD COLUMN IF NOT EXISTS party_pincode TEXT GENERATED ALWAYS AS (
    CASE WHEN data->>'pincode' ~ '^\d{6}$' THEN data->>'pincode' END
  ) STORED;
