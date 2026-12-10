-- Which copy of tools/tally-sync/tally-sync.ps1 a Tally PC runs: sent with every
-- push, so Settings → Tally can say when the PC needs the newer script.
ALTER TABLE tally_sync_sources ADD COLUMN script_version TEXT;
