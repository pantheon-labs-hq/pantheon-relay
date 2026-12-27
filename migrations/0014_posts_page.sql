-- The posts page (posts.pantheon-labs-hq.com, src/posts): the browsers a player has let read posts. Nothing here can
-- sign anyone in or open a post if it leaks: the link's code and the sign-in are kept only as SHA-256, and "box" (which
-- friends and which keys) is sealed with a key that only the player's Pantheon and that browser hold. Times are unix ms.
CREATE TABLE browsers (
  id TEXT PRIMARY KEY,            -- random, made by the player's Pantheon (b64u, 16 bytes)
  fp TEXT NOT NULL,               -- whose
  dev TEXT NOT NULL,              -- the PC that let it in: removing that PC ends it
  code TEXT,                      -- the link's code (SHA-256), until the link is used
  sess TEXT,                      -- the browser's sign-in (SHA-256), once it is
  box TEXT,                       -- sealed; none until the player has let this browser in
  number TEXT,                    -- shown there and in Pantheon, to compare
  about TEXT,                     -- such as "Chrome on Android", for the player's list
  made INTEGER NOT NULL,
  seen INTEGER,                   -- the last visit, to the hour
  exp INTEGER NOT NULL            -- the link's end, 10 minutes more to be let in, then 30 days after the last visit
);
CREATE INDEX browsers_fp ON browsers(fp);
CREATE UNIQUE INDEX browsers_code ON browsers(code) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX browsers_sess ON browsers(sess) WHERE sess IS NOT NULL;
