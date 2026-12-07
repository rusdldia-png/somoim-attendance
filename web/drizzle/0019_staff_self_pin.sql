-- Track the last PIN supplied by the PC so an unchanged resend cannot undo a web change.
ALTER TABLE staff_accounts ADD COLUMN sync_pin_fingerprint TEXT NOT NULL DEFAULT '';
