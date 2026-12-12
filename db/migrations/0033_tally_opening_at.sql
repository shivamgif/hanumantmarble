-- A godown whose opening came from a Tally stock read follows Tally from that
-- read, not from a date: a Tally bill the app stored after the read moves its
-- stock (even a late entry dated earlier), one stored before is already in the
-- opening. Set when "Opening from Tally…" makes the sheet; null for an opening
-- counted on the shelves, which keeps the start date (a late bill's goods were
-- already gone when counted).
ALTER TABLE stock_locations ADD COLUMN IF NOT EXISTS tally_opening_at TIMESTAMPTZ;
