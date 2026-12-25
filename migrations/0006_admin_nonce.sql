-- (Admin nonce, 2026-12-23) The nonces of admin and moderator requests the relay has taken, so a captured request
-- cannot be sent again inside its 5-minute window. A row is written only after the signature checks; the hourly cron
-- deletes rows older than twice the window. Admin calls are few, so the table stays a handful of rows.
CREATE TABLE admin_nonce (
  nonce TEXT PRIMARY KEY,         -- the header's 16-byte nonce, as hex of its bytes
  pub TEXT NOT NULL,              -- the admin or moderator public key that signed it
  t INTEGER NOT NULL              -- when the relay took it (ms)
);
CREATE INDEX admin_nonce_t ON admin_nonce(t);
