-- For the staff. 0002 belongs to the dashboard.
-- The staff's handbook and the made-up training cases. Their words stay out of this public repository: they are only here.
CREATE TABLE staff_docs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('sop', 'training')), title TEXT NOT NULL,
  covers TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, choices TEXT NOT NULL DEFAULT '[]', position INTEGER NOT NULL DEFAULT 0
);
-- Posts in the cases forum. The row and its post are deleted a year after "at" (src/staff/reminders.ts).
CREATE TABLE open_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, user_id TEXT NOT NULL, staff_id TEXT NOT NULL,
  at INTEGER NOT NULL, closed INTEGER
);
-- Bans for good that wait for a second staff member, and emergency bans that wait for a look. state: open, busy, done.
CREATE TABLE ban_asks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK (kind IN ('ask', 'review')), user_id TEXT NOT NULL,
  staff_id TEXT NOT NULL, reason TEXT NOT NULL, drop_seconds INTEGER NOT NULL DEFAULT 0, until INTEGER,
  at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'open'
);
-- One request at a time for each person.
CREATE UNIQUE INDEX ban_asks_open ON ban_asks (user_id) WHERE kind = 'ask' AND state <> 'done';
