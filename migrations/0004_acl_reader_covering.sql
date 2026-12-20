-- (Cost pass, 2026-12-20) Which scopes a reader may see of one owner: acl_reader had (reader, owner) only, so SQLite
-- preferred the primary key (owner, scope, reader), which holds scope, and read all of the owner's readers (51 rows for
-- one friend's feed). With scope in it, acl_reader answers alone: as many rows as the reader's scopes. Same number of
-- indexes, so no extra writes.
DROP INDEX acl_reader;
CREATE INDEX acl_reader ON acl(reader, owner, scope);
