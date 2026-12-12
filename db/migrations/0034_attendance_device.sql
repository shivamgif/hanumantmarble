-- Attendance device (ESP32 with fingerprint sensor + card reader). A punch is
-- finger first, then card: the finger names the person, the card must be theirs.
-- The finger template lives on the sensor; the app only keeps its slot number.
ALTER TABLE stock_app_users ADD COLUMN IF NOT EXISTS attendance_card_uid TEXT;
ALTER TABLE stock_app_users ADD COLUMN IF NOT EXISTS attendance_finger_slot INTEGER
  CHECK (attendance_finger_slot BETWEEN 1 AND 1000);
-- ponytail: slots are per tenant, which assumes one sensor per business. Key
-- them by device when a second device is installed.
CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_card_uid
  ON stock_app_users (tenant_id, attendance_card_uid) WHERE attendance_card_uid IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_finger_slot
  ON stock_app_users (tenant_id, attendance_finger_slot) WHERE attendance_finger_slot IS NOT NULL;

-- Enrollment is picked in the app (the device has no buttons) and run at the
-- device after a manager taps their card. One pending enrollment per device.
ALTER TABLE stock_kiosk_devices ADD COLUMN IF NOT EXISTS enroll_user_id BIGINT
  REFERENCES stock_app_users(id) ON DELETE SET NULL;
ALTER TABLE stock_kiosk_devices ADD COLUMN IF NOT EXISTS enroll_kind TEXT
  CHECK (enroll_kind IN ('both', 'card'));
ALTER TABLE stock_kiosk_devices ADD COLUMN IF NOT EXISTS enroll_expires_at TIMESTAMP;
