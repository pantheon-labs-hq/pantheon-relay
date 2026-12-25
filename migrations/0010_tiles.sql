-- Map tiles (2026-12-25): the shapes of Warframe's rooms as players' Pantheons learned them, kept until a release's
-- library is built from them. Nothing here belongs to a relay identity.
-- The tilesets the relay takes. Only an admin adds one, so made-up names cannot fill the storage.
CREATE TABLE tile_sets (name TEXT PRIMARY KEY, open INTEGER NOT NULL, added INTEGER NOT NULL) WITHOUT ROWID;
-- One row for each PC and tileset. who: a hash of a tag the PC makes for this tileset alone. net: a scrambled form of the
-- first part of its network address, also for this tileset alone. The tiles are in R2, at tiles/<name>/<who>.
CREATE TABLE tile_samples (name TEXT NOT NULL, who TEXT NOT NULL, net TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL,
  size INTEGER NOT NULL, PRIMARY KEY (name, who)) WITHOUT ROWID;
