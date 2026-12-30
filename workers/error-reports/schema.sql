-- Desktop error reports (OPS-010): one row per UTC day and combination, nothing per user.
CREATE TABLE IF NOT EXISTS daily_reports (
  day TEXT NOT NULL,
  app_version TEXT NOT NULL,
  os TEXT NOT NULL,
  arch TEXT NOT NULL,
  event TEXT NOT NULL,
  step TEXT NOT NULL,
  -- Text so "no exit code" ('') is part of the primary key; SQLite treats NULLs as distinct.
  exit_code TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, app_version, os, arch, event, step, exit_code)
);

-- Weekly device counts of Desktop and CLI (OPS-018): one row per ISO week (UTC) and combination, nothing per device.
-- Rows are kept, because the total of new installs is the sum of every week.
CREATE TABLE IF NOT EXISTS weekly_usage (
  week TEXT NOT NULL,
  app TEXT NOT NULL,
  app_version TEXT NOT NULL,
  os TEXT NOT NULL,
  active INTEGER NOT NULL,
  new_installs INTEGER NOT NULL,
  PRIMARY KEY (week, app, app_version, os)
);
