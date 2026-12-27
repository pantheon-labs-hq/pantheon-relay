-- New players near their daily limit for messages (src/newcomers.ts): that they came near it, and the higher limit an
-- admin gave them. Counts and times only, never what was sent. Both go when the identity is deleted.
CREATE TABLE near_limit (
  fp TEXT NOT NULL,
  day TEXT NOT NULL,              -- the UTC day of the count
  t INTEGER NOT NULL,             -- when, unix ms
  n INTEGER NOT NULL,             -- messages sent that day by then
  max INTEGER NOT NULL,           -- the limit they had
  seen INTEGER,                   -- when an admin dealt with it
  PRIMARY KEY (fp, day)
);
CREATE INDEX near_limit_t ON near_limit(t);
CREATE TABLE grants (
  fp TEXT PRIMARY KEY,
  send INTEGER NOT NULL,          -- messages a day, in place of send_new, until the first week ends
  t INTEGER NOT NULL
);
