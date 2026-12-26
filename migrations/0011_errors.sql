-- Error reports (2026-12-26): what went wrong in players' Pantheons, grouped by kind, so it can be patched. Nothing here
-- says which player or PC a report came from, or that two reports came from the same one.
-- One row for each kind of error. id: a hash of where it happened and its text without numbers. state: open, fixed (in
-- the version named by fixed) or ignored.
CREATE TABLE errors (id TEXT PRIMARY KEY, src TEXT NOT NULL, step TEXT NOT NULL, type TEXT NOT NULL, msg TEXT NOT NULL,
  stack TEXT NOT NULL, first_day TEXT NOT NULL, last_day TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open', fixed TEXT) WITHOUT ROWID;
CREATE INDEX errors_state ON errors (state, last_day);
CREATE INDEX errors_last ON errors (last_day);
-- How often, for each version of Pantheon and Windows. pcs: how many PCs said it was their first report of it.
CREATE TABLE error_counts (id TEXT NOT NULL, app TEXT NOT NULL, win TEXT NOT NULL, n INTEGER NOT NULL, pcs INTEGER NOT NULL,
  last_day TEXT NOT NULL, PRIMARY KEY (id, app, win)) WITHOUT ROWID;
