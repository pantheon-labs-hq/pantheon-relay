-- What the two people of a written call say was written down wrongly (src/tickets/fixes.ts). Deleted with the call's text.
CREATE TABLE call_fixes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, call_id INTEGER NOT NULL, line INTEGER NOT NULL,
  user_id TEXT NOT NULL, name TEXT NOT NULL, words TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX call_fixes_call ON call_fixes (call_id);
-- The same text in the ticket's room: the message, or '' when the room was gone before it came.
ALTER TABLE ticket_calls ADD COLUMN room_note TEXT;
-- 1: the voice bot's summary of the call is in the staff's message. (written = 2: they also agreed to a summary.)
ALTER TABLE ticket_calls ADD COLUMN summed INTEGER NOT NULL DEFAULT 0;
-- Staff meetings that are written down (src/staff/meetings.ts). channel: where it was started, and where the notes come.
-- The text is only a file on the message note_id. It goes after 30 days, with these rows; the message stays a year.
CREATE TABLE meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, message_id TEXT, by TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open', at INTEGER NOT NULL, warned INTEGER NOT NULL DEFAULT 0,
  leader TEXT,                                       -- chosen by hand; otherwise the highest role of those who agreed
  note_id TEXT, note_at INTEGER,
  summary TEXT                                       -- as the voice bot sent it, to write it anew for another leader; '' when none came
);
CREATE UNIQUE INDEX meetings_open ON meetings (state) WHERE state = 'open';   -- one at a time
CREATE TABLE meeting_people (
  meeting_id INTEGER NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, rank INTEGER NOT NULL,
  gone INTEGER NOT NULL DEFAULT 0,                   -- 1: no longer written down
  PRIMARY KEY (meeting_id, user_id)
);
