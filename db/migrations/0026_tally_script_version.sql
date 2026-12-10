-- What each Tally PC reports with every push, for Settings → Tally:
--   script_version  which copy of tools/tally-sync/tally-sync.ps1 it runs (an old one is flagged);
--   pc_name         its Windows computer name;
--   tally_url       the Tally address that answered last (NULL: no Tally answering).
ALTER TABLE tally_sync_sources
  ADD COLUMN IF NOT EXISTS script_version TEXT,
  ADD COLUMN IF NOT EXISTS pc_name TEXT,
  ADD COLUMN IF NOT EXISTS tally_url TEXT;
