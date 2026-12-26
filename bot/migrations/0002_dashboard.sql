-- The owner's dashboard (src/dashboard.ts). Nothing here is about a player: the counts are totals without a name or id.
-- What the owner set in place of the bot's defaults (src/settings.ts). A setting without a row has its default.
CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
-- Written answers of /ask that the owner changed, hid or added (src/settings.ts), as JSON.
CREATE TABLE answers (id TEXT PRIMARY KEY, v TEXT NOT NULL);
-- How often something happened on a day (src/metrics.ts). Deleted after 400 days.
CREATE TABLE counts (day INTEGER NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, k)) WITHOUT ROWID;
-- The server's size, once an hour. Deleted after 400 days.
CREATE TABLE sizes (hour INTEGER PRIMARY KEY, members INTEGER NOT NULL, online INTEGER NOT NULL, boosts INTEGER NOT NULL);
-- One-time links and open sign-ins, as SHA-256 only: the real codes are never written down. Deleted when they end.
CREATE TABLE signins (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT NOT NULL, until INTEGER NOT NULL);
-- Everything done from the dashboard. Deleted after a year.
CREATE TABLE changes (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, what TEXT NOT NULL, old TEXT, new TEXT);
CREATE INDEX changes_at ON changes (at);
-- News posts written in the dashboard, so that they can be corrected there. The row goes after a year, the post stays.
CREATE TABLE news (once TEXT PRIMARY KEY, message_id TEXT, channel_id TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
