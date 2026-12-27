-- How often each public version of Pantheon was downloaded, as GitHub's own running totals (src/downloads.ts). What was added
-- on which day stands in counts. Nothing here is about a person: GitHub gives a number, not who.
CREATE TABLE releases (tag TEXT PRIMARY KEY, at INTEGER NOT NULL, zips INTEGER NOT NULL, checks INTEGER NOT NULL);
-- at: when it was published. zips: downloads of the app. checks: downloads of its checksum or signature file.
