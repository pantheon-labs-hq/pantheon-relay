-- Public posts (src/routes/public.ts): posts a player chose to show to every signed-in player. Unlike everything friends
-- share, the relay can read them. Text only. A row goes when its writer deletes it, when a moderator removes it, when the
-- writer is banned, erased or forgotten, and 90 days after it was written. Times are unix ms.
CREATE TABLE public_posts (
  n INTEGER PRIMARY KEY AUTOINCREMENT,   -- the order
  id TEXT NOT NULL UNIQUE,               -- random, made by the writer's Pantheon (b64u, 16 bytes)
  fp TEXT NOT NULL,
  text TEXT NOT NULL,                    -- at most 500 characters
  tag TEXT NOT NULL,                     -- '' or one of a fixed list
  t INTEGER NOT NULL,
  exp INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,     -- 1: reported, waits for a moderator, and only its writer sees it
  checked INTEGER NOT NULL DEFAULT 0     -- 1: a moderator found nothing wrong; it takes more reports to hide it again
);
CREATE INDEX public_posts_fp ON public_posts(fp);
CREATE INDEX public_posts_exp ON public_posts(exp);
-- Whose public posts a player doesn't want to see (at most 500), beside those they blocked in Pantheon (refuse).
CREATE TABLE public_hides (owner TEXT NOT NULL, fp TEXT NOT NULL, PRIMARY KEY (owner, fp)) WITHOUT ROWID;
CREATE INDEX public_hides_fp ON public_hides(fp);
-- The public post a report is about; its words are in the report's record.
ALTER TABLE reports ADD COLUMN post TEXT;
CREATE INDEX reports_post ON reports(post) WHERE post IS NOT NULL;
