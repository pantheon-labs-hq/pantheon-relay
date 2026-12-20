-- Pantheon relay, schema v1 (social step 2). Friends only: no public tables (those wait for step 5).
-- Keys and hashes are lower-case hex text; envelopes are their canonical JSON text. Times are unix ms.
-- What is here: cards, device lists, names, sessions (hashed), sealed envelopes, hashes. Never readable content.

CREATE TABLE keys (
  fp TEXT PRIMARY KEY,            -- SHA-256 of the recovery public key
  code_prefix TEXT NOT NULL,      -- the friend code's 15 Crockford characters (75 bits of fp)
  rec_pub TEXT NOT NULL,          -- recovery public key (b64u)
  box_pub TEXT,                   -- current box key (b64u), from the card
  card TEXT,                      -- the key card, JSON
  seq INTEGER NOT NULL DEFAULT 0, -- the card's seq
  devlist TEXT NOT NULL,          -- the device list, JSON
  dl_seq INTEGER NOT NULL,
  made INTEGER NOT NULL,          -- first seen by this relay
  seen INTEGER,                   -- last session opened (day precision)
  state TEXT NOT NULL DEFAULT 'ok',      -- ok | banned
  moved_to TEXT,
  standing TEXT NOT NULL DEFAULT 'good', -- good | warned | limited | banned
  standing_until INTEGER,
  cool_until INTEGER,             -- 72-hour cooling-off after a new device list
  listed INTEGER NOT NULL DEFAULT 1,     -- 0: "Don't list my name"
  req_policy TEXT NOT NULL DEFAULT 'any', -- any | none (the relay refuses all requests)
  log_n INTEGER                   -- this key's newest position in the transparency log
);
CREATE INDEX keys_code ON keys(code_prefix);
CREATE INDEX keys_box ON keys(box_pub);

CREATE TABLE devices (fp TEXT, dev TEXT, added INTEGER, removed INTEGER, PRIMARY KEY (fp, dev));
-- The box keys a key has used, so mail to the old one still arrives for 30 days after a change.
CREATE TABLE boxes (box_pub TEXT PRIMARY KEY, fp TEXT NOT NULL, until INTEGER);

CREATE TABLE sessions (tok_hash TEXT PRIMARY KEY, fp TEXT NOT NULL, dev TEXT NOT NULL, made INTEGER, exp INTEGER);
CREATE INDEX sessions_fp ON sessions(fp);

CREATE TABLE names (name_key TEXT, name TEXT, fp TEXT, since INTEGER, PRIMARY KEY (name_key, fp));
CREATE INDEX names_fp ON names(fp);

CREATE TABLE mail (
  to_fp TEXT, id TEXT, from_fp TEXT, rt INTEGER, exp INTEGER, size INTEGER,
  body TEXT,                      -- the envelope's JSON when 4 KB or less
  r2 TEXT,                        -- else its R2 key (content-addressed)
  hash TEXT,                      -- SHA-256 of the envelope's canonical JSON
  is_req INTEGER NOT NULL DEFAULT 0,
  filtered INTEGER NOT NULL DEFAULT 0,  -- a limited key's request: goes to the recipient's "Filtered"
  sys INTEGER NOT NULL DEFAULT 0,       -- a notice from the relay itself (device.notice, mod.notice), not an envelope
  PRIMARY KEY (to_fp, id)
);
CREATE INDEX mail_to ON mail(to_fp, rt, id);
CREATE INDEX mail_exp ON mail(exp);
-- Which devices have taken each piece of mail; it goes when every current device has.
CREATE TABLE mail_ack (to_fp TEXT, id TEXT, dev TEXT, PRIMARY KEY (to_fp, id, dev));

CREATE TABLE feed (
  owner TEXT, id TEXT, scope TEXT, epoch INTEGER, slot TEXT, rt INTEGER, exp INTEGER, size INTEGER,
  body TEXT, r2 TEXT, hash TEXT, deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner, id)
);
CREATE INDEX feed_owner ON feed(owner, rt, id);
CREATE UNIQUE INDEX feed_slot ON feed(owner, slot) WHERE slot IS NOT NULL;
CREATE INDEX feed_exp ON feed(exp);

CREATE TABLE acl (owner TEXT, scope TEXT, reader TEXT, PRIMARY KEY (owner, scope, reader));
CREATE INDEX acl_reader ON acl(reader, owner);

CREATE TABLE sendlog (env_hash TEXT PRIMARY KEY, fp TEXT, dev TEXT, sess TEXT, rt INTEGER, keep_until INTEGER);
CREATE INDEX sendlog_keep ON sendlog(keep_until);

CREATE TABLE klog (n INTEGER PRIMARY KEY, prev TEXT, kind TEXT, entry TEXT, rt INTEGER, hash TEXT);
CREATE TABLE heads (n INTEGER PRIMARY KEY, hash TEXT, sig TEXT, rt INTEGER);

CREATE TABLE link (id TEXT PRIMARY KEY, owner TEXT, msgs TEXT NOT NULL DEFAULT '[]', exp INTEGER);

CREATE TABLE refuse (owner TEXT, fp TEXT, PRIMARY KEY (owner, fp));

CREATE TABLE reports (
  id INTEGER PRIMARY KEY, target TEXT, by_fp TEXT, reason TEXT, lane TEXT, note TEXT,
  env_hash TEXT, evidence TEXT, record TEXT, t INTEGER, state TEXT NOT NULL DEFAULT 'open', weight REAL,
  ip_day TEXT
);
CREATE INDEX reports_state ON reports(state, lane, t);

CREATE TABLE actions (id INTEGER PRIMARY KEY, fp TEXT, what TEXT, reason TEXT, since INTEGER, until INTEGER, by TEXT,
                      notice TEXT, report INTEGER);
CREATE INDEX actions_fp ON actions(fp, since);

CREATE TABLE counts (day TEXT, who TEXT, what TEXT, n INTEGER, bytes INTEGER, PRIMARY KEY (day, who, what));
CREATE TABLE usage (day TEXT PRIMARY KEY, requests INTEGER NOT NULL DEFAULT 0);
CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT);
