-- (Admin request id, 2026-12-23) A moderator's action is taken once. The page makes one request id when its action
-- window opens and sends it with each press (warn, limit, ban, unban); the relay keeps it on the action row, and a
-- request id it has seen is answered with that action's result and no second notice to the player. Rows from before
-- (and actions sent by an older page without an id) have none; an index on the ids only, unique.
ALTER TABLE actions ADD COLUMN req TEXT;
CREATE UNIQUE INDEX actions_req ON actions(req) WHERE req IS NOT NULL;
