-- (Security review, 2026-12-25) A mailbox key goes back to the identity whose card names it, where another identity had
-- taken it over and has since moved on, or no row is left for it. Where two cards name the same key now, nothing is
-- changed here: a person decides (README, "A mailbox key named by two cards").
UPDATE boxes SET fp = (SELECT k.fp FROM keys k WHERE k.box_pub = boxes.box_pub), until = NULL
  WHERE (SELECT COUNT(*) FROM keys k WHERE k.box_pub = boxes.box_pub) = 1
    AND fp != (SELECT k.fp FROM keys k WHERE k.box_pub = boxes.box_pub);
INSERT OR IGNORE INTO boxes (box_pub, fp, until) SELECT box_pub, MIN(fp), NULL FROM keys WHERE box_pub IS NOT NULL GROUP BY box_pub HAVING COUNT(*) = 1;
-- A new report counts its reporter's reports closed as abuse.
CREATE INDEX reports_by ON reports(by_fp, state);
