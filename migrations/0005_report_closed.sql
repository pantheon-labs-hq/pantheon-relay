-- (Moderation, 2026-12-22) When a report was closed (dismissed, actioned or abuse): the privacy notice keeps a report
-- until it is closed, then a year. Open reports have none and stay. Reports closed before this column existed get the
-- time this migration runs, so their year starts now.
ALTER TABLE reports ADD COLUMN closed INTEGER;
UPDATE reports SET closed = CAST(strftime('%s', 'now') AS INTEGER) * 1000 WHERE state != 'open';
CREATE INDEX reports_closed ON reports(closed) WHERE closed IS NOT NULL;
