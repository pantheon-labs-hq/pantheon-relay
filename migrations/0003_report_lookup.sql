-- (Cost pass, 2026-12-20) A new report asks whether the same network already has an open report on the target; that
-- read the whole reports table (200 rows read per report on the test population, growing with every report kept).
CREATE INDEX reports_target ON reports(target, ip_day);
