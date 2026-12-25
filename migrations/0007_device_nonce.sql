-- (Device nonce, 2026-12-23) The nonces of device-signed requests (X-Pnth-Auth: opening a session, the card, the
-- device list, the name, Forget me) the relay has taken, so a captured one cannot be sent again inside its 5-minute
-- window: a replayed session open would hand its sender a day-long session. A row is written only after the signature
-- checks; the hourly cron deletes rows older than twice the window. No index on t: the table holds about an hour of
-- such requests, so the delete reads it whole and each request costs one row written, not two.
CREATE TABLE device_nonce (
  nonce TEXT PRIMARY KEY,         -- the header's 16-byte nonce, as hex of its bytes
  t INTEGER NOT NULL              -- when the relay took it (ms)
) WITHOUT ROWID;
