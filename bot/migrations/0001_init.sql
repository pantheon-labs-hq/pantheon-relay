-- The Discord bot's database. No table holds what anyone wrote in the server, except a staff member's own reasons.
-- What the staff did: one row each. Deleted a year after "at" (src/watch.ts).
CREATE TABLE cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, staff_id TEXT NOT NULL,
  kind TEXT NOT NULL, reason TEXT NOT NULL, until INTEGER, at INTEGER NOT NULL, void INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX cases_user ON cases (user_id, at);
CREATE INDEX cases_at ON cases (at);
-- Bans that end by themselves.
CREATE TABLE bans (user_id TEXT PRIMARY KEY, case_id INTEGER NOT NULL, until INTEGER NOT NULL);
CREATE INDEX bans_until ON bans (until);
-- Known problems shown by /status, written by the staff.
CREATE TABLE known (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, at INTEGER NOT NULL);
-- The newest release seen, the server's state, the registered commands' hash.
CREATE TABLE state (k TEXT PRIMARY KEY, v TEXT NOT NULL);
-- How many reports a member sent today, so nobody can flood the staff. Deleted after two days.
CREATE TABLE uses (k TEXT NOT NULL, day INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (k, day));
-- The bot's own messages in the two staff channels, so that they can be deleted after a year.
CREATE TABLE posts (message_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX posts_at ON posts (at);
