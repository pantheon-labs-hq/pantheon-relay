-- The voice bot on the owner's PC (src/voice.ts). No table holds a word anybody said: those stand only in the alert itself.
-- Alerts in the moderators' channel. The row and its message go after two weeks. state: open, busy (a warning is being given), done.
CREATE TABLE voice_alerts (
  id TEXT PRIMARY KEY, message_id TEXT NOT NULL, channel_id TEXT NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL,
  test INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'open', claimed_by TEXT, claimed_at INTEGER, at INTEGER NOT NULL
);
CREATE INDEX voice_alerts_at ON voice_alerts (at);
-- What the owner set for it: strictness, own words, quiet hours, whether it may speak or remind. "key" is the SHA-256 of the
-- key the PC signs in with; the key itself is never written down.
CREATE TABLE voice_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
