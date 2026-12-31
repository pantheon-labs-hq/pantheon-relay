-- Who supports Pantheon (src/supporters.ts): one row for each payment that Ko-fi told the bot of. No amount, no
-- words, no e-mail address and no payment number: id is a hash, only so that the same notice doesn't count twice.
CREATE TABLE supporters (
  id TEXT PRIMARY KEY, name TEXT, monthly INTEGER NOT NULL,
  at INTEGER NOT NULL, until INTEGER NOT NULL, founding INTEGER NOT NULL DEFAULT 0, told INTEGER NOT NULL DEFAULT 0, channel_id TEXT, message_id TEXT
);
-- name: only when the supporter lets it show. until: how long this payment makes them an active supporter.
-- told: the thank-you was posted, or needs none (a monthly payment after the first).
-- founding: paid before the first goal was reached. Such a name stays on the website's wall until its owner wants it gone.
CREATE INDEX supporters_at ON supporters (at);
-- What the tips are for right now, in cents of US dollars. raised is one total: which payment brought how much is not kept.
-- said: the highest milestone (percent) that was posted. The first goal stands on Ko-fi since 2026-12-27, with $1 in it.
CREATE TABLE goals (id INTEGER PRIMARY KEY, title TEXT NOT NULL, target INTEGER NOT NULL, raised INTEGER NOT NULL DEFAULT 0, said INTEGER NOT NULL DEFAULT 0);
INSERT INTO goals (id, title, target, raised) VALUES (1, 'Pantheon''s seal: a year of signing the app, so you can see that it really comes from us', 12000, 100);
