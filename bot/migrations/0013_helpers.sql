-- Players who helped Pantheon: what the staff thanked them for (src/thanks.ts). A row goes after a year.
-- "used" is set once the update post that names it is out.
CREATE TABLE helpers (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, what TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
CREATE INDEX helpers_user ON helpers (user_id);
-- The name somebody chose to be thanked by. Without a row here, nobody may be named.
CREATE TABLE helper_names (user_id TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL);
