-- The server's own posts (src/posts.ts): the banner and words at the top of a channel, and the "Read me first" of a forum.
-- A title makes it a forum post, locked and pinned. picture is a file in assets/posts: new art needs a new name, or the
-- change isn't seen. was is the fingerprint of what stands on the server, message_id where it stands.
CREATE TABLE server_posts (
  id TEXT PRIMARY KEY, position INTEGER NOT NULL, channel TEXT NOT NULL, title TEXT, picture TEXT, text TEXT NOT NULL,
  message_id TEXT, was TEXT, pinned INTEGER NOT NULL DEFAULT 0
);
