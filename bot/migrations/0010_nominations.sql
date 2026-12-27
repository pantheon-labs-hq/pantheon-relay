-- Words and phrases the bots missed, nominated by the staff (src/staff/nominate.ts). Who nominated one stands only on its
-- message in the moderators' channel. A declined one is deleted; an approved one stays until it is taken out again.
CREATE TABLE nominations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, word TEXT NOT NULL, k TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL, place TEXT NOT NULL CHECK (place IN ('voice', 'chat', 'both')),
  state TEXT NOT NULL DEFAULT 'open', at INTEGER NOT NULL
);
-- k: the word in small letters, so that nothing is in it twice. state: open, yes.
