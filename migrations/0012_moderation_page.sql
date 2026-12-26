-- The moderation page (mod.pantheon-labs-hq.com, src/mod): who may use it, their passkeys, their sign-ins and what they
-- did. Nothing here can sign anyone in if it leaks: a passkey's private half never leaves its owner's device, and codes
-- and sessions are kept only as SHA-256. Times are unix ms.
CREATE TABLE mod_staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,             -- what the owner calls them; shown to moderators only
  role TEXT NOT NULL,             -- admin | mod
  handle TEXT NOT NULL,           -- the random user id a passkey is made for (b64u)
  made INTEGER NOT NULL,
  ended INTEGER                   -- when their access was taken away; the row goes when the log no longer names them
);
CREATE TABLE mod_passkeys (
  id TEXT PRIMARY KEY,            -- the credential id (b64u)
  staff INTEGER NOT NULL,
  label TEXT NOT NULL,            -- which device, in the owner's words
  alg INTEGER NOT NULL,           -- COSE: -7 ES256, -257 RS256, -8 Ed25519
  pub TEXT NOT NULL,              -- the public key, SPKI (b64u)
  count INTEGER NOT NULL DEFAULT 0,
  made INTEGER NOT NULL,
  used INTEGER
);
CREATE INDEX mod_passkeys_staff ON mod_passkeys(staff);
-- One-time values: door (a link that adds a device), act (the challenge for one step), used (a sign-in challenge taken).
CREATE TABLE mod_codes (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, staff INTEGER, sess TEXT, what TEXT, exp INTEGER NOT NULL);
CREATE TABLE mod_sessions (hash TEXT PRIMARY KEY, staff INTEGER NOT NULL, passkey TEXT NOT NULL, made INTEGER NOT NULL,
  seen INTEGER NOT NULL,          -- the last request, to the minute
  touched INTEGER NOT NULL);      -- the last time the passkey itself was used
CREATE TABLE mod_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, staff INTEGER, what TEXT NOT NULL,
  fp TEXT, report INTEGER, detail TEXT,
  done INTEGER NOT NULL DEFAULT 0 -- 0: started, and the answer never came
);
CREATE INDEX mod_log_t ON mod_log(t);
CREATE INDEX mod_log_fp ON mod_log(fp) WHERE fp IS NOT NULL;
