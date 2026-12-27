-- Map tiles the owner looked at on the moderation page (2026-12-27). One row for each tile looked at. src: the SHA-256 of
-- the lines, walls and doors as a PC sent them, so that the page knows the tile again; nothing says which PC that was.
-- draft and live: {"tiles":[...],"was":{...}|null}, the right tiles (none: the piece is wrong) and the tile as it was sent,
-- when it was wrong. draft: as decided on the page ('' = taken back). live: what the weekly program reads, once sent on.
CREATE TABLE tile_reviews (name TEXT NOT NULL, src TEXT NOT NULL, draft TEXT NOT NULL, sum TEXT NOT NULL, live TEXT NOT NULL DEFAULT '',
  saved INTEGER NOT NULL, sent INTEGER, PRIMARY KEY (name, src)) WITHOUT ROWID;
