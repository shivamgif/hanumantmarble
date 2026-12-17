-- Two attendance switches, both starting as things work today.
-- device_needs_card: off = a finger alone punches at the attendance device
--   (until everyone has an ID card).
-- phone_punch: off = no clocking in or out from the app on a phone. Breaks stay
--   there, since the device cannot record them.
ALTER TABLE stock_attendance_settings
  ADD COLUMN IF NOT EXISTS device_needs_card BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS phone_punch BOOLEAN NOT NULL DEFAULT TRUE;

-- 'finger': enroll a finger now, the card later ("Add card").
ALTER TABLE stock_kiosk_devices DROP CONSTRAINT IF EXISTS stock_kiosk_devices_enroll_kind_check;
ALTER TABLE stock_kiosk_devices ADD CONSTRAINT stock_kiosk_devices_enroll_kind_check
  CHECK (enroll_kind IN ('both', 'card', 'finger'));
