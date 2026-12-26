-- 0007 belongs to the voice bot's alerts.
-- Tickets (src/tickets): somebody asked to talk to the staff. What is written in the room stays in Discord and is deleted
-- with it, a day after closing. The row is deleted a year after "at".
CREATE TABLE tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('report', 'appeal', 'private', 'staff')),
  room TEXT, alert_channel TEXT, alert_id TEXT,      -- the private room, and the message that told the staff
  staff_id TEXT, claimed INTEGER,                    -- who takes care of it, and since when
  reminded INTEGER NOT NULL DEFAULT 0,               -- 1: the staff were reminded, 2: the Admins were told
  at INTEGER NOT NULL, closed INTEGER, closed_by TEXT, outcome TEXT, room_gone INTEGER NOT NULL DEFAULT 0
);
-- One open ticket for each person.
CREATE UNIQUE INDEX tickets_open ON tickets (user_id) WHERE closed IS NULL;
CREATE INDEX tickets_room ON tickets (room);
-- People who can't open tickets for a while, because they misused them.
CREATE TABLE ticket_blocks (user_id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, until INTEGER NOT NULL);
-- Voice calls inside a ticket. state: asked, open, over. written: both agreed that the voice bot writes it down.
-- The transcript is only a message in a staff channel: note_* says where, so that it is deleted in time.
CREATE TABLE ticket_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL, asked_by TEXT NOT NULL, staff_id TEXT,
  written INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'asked', room TEXT, at INTEGER NOT NULL, opened INTEGER,
  warned INTEGER NOT NULL DEFAULT 0,                 -- 1: they were told that the voice bot stopped
  note_channel TEXT, note_id TEXT, note_at INTEGER
);
CREATE INDEX ticket_calls_state ON ticket_calls (state);
