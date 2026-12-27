-- The posts page (posts.pantheon-labs-hq.com, src/posts): the browsers a player has let read posts. Nothing here can
-- sign anyone in or open a post if it leaks: the link's code and the sign-in are kept only as SHA-256, and "box" (which
-- friends and which keys) is sealed to a key that only that browser holds. Times are unix ms.
CREATE TABLE browsers (
  id TEXT PRIMARY KEY,            -- random, made by the player's Pantheon (b64u, 16 bytes)
  fp TEXT NOT NULL,               -- whose
  dev TEXT NOT NULL,              -- the PC that let it in: removing that PC ends it
  code TEXT,                      -- the link's code (SHA-256), until the link is used
  sess TEXT,                      -- the browser's sign-in (SHA-256), once it is
  pub TEXT,                       -- the browser's own public key, once it has opened the link
  mac TEXT,                       -- made with the link's key: shows Pantheon that this key is that browser's
  box TEXT,                       -- sealed; none until the player has let this browser in
  parts TEXT,                     -- { a player's fingerprint: [the parts it may be given] }, set with the box
  about TEXT,                     -- such as "Chrome on Android", for the player's list
  made INTEGER NOT NULL,
  seen INTEGER,                   -- the last visit, to the hour
  exp INTEGER NOT NULL            -- the link's end, 10 minutes more to be let in, then 30 days after the last visit, 90 at most
);
CREATE INDEX browsers_fp ON browsers(fp);
CREATE INDEX browsers_exp ON browsers(exp);
CREATE UNIQUE INDEX browsers_code ON browsers(code) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX browsers_sess ON browsers(sess) WHERE sess IS NOT NULL;
