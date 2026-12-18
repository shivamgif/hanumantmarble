-- Off unless turned on: punching at the attendance device needs the app to have
-- been opened in the last 7 days (a login session used then), so staff keep
-- reading what is sent to them in the app.
ALTER TABLE stock_attendance_settings
  ADD COLUMN IF NOT EXISTS require_recent_app BOOLEAN NOT NULL DEFAULT FALSE;
