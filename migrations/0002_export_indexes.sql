-- (Cost pass, 2026-12-20) "Export my data" and "Forget me" read a key's send log and pairing boxes by its
-- fingerprint, which had no index: on 1,000 keys each export or forget read 1.74M rows (a third of the free plan's
-- 5M rows read a day). The send log is now kept by (sender, envelope hash) in a WITHOUT ROWID table: a key's entries
-- are one range, a report (which names its target) finds an entry with one look-up, and each entry costs 2 rows
-- written to add and 2 to delete instead of 3 and 3 (no rowid table with its separate key index).
-- Counts need no index: those routes ask for each day key a key can still have (limits.ts countKeys).
CREATE TABLE sendlog_new (
  fp TEXT NOT NULL, env_hash TEXT NOT NULL, dev TEXT, sess TEXT, rt INTEGER, keep_until INTEGER,
  PRIMARY KEY (fp, env_hash)
) WITHOUT ROWID;
INSERT OR IGNORE INTO sendlog_new (fp, env_hash, dev, sess, rt, keep_until) SELECT fp, env_hash, dev, sess, rt, keep_until FROM sendlog WHERE fp IS NOT NULL;
DROP TABLE sendlog;
ALTER TABLE sendlog_new RENAME TO sendlog;
CREATE INDEX sendlog_keep ON sendlog(keep_until);
CREATE INDEX boxes_fp ON boxes(fp);
