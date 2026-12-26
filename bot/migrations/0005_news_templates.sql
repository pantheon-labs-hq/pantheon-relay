-- The dashboard's News page (src/templates.ts): message templates the owner changed or added, and posts not yet sent, as JSON.
-- A template stays until the owner removes it. A draft goes when its post is sent, or after a year untouched.
CREATE TABLE news_kept (id TEXT PRIMARY KEY, kind TEXT NOT NULL, v TEXT NOT NULL, at INTEGER NOT NULL);
-- A sent post's figure and the name of its picture, so that changing the words leaves both as they were.
ALTER TABLE news ADD COLUMN figure TEXT NOT NULL DEFAULT 'hermes';
ALTER TABLE news ADD COLUMN picture TEXT;
