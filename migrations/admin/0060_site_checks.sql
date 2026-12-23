-- ADMIN_DB only. Website checks and the Friday report (Em, 2026-12-23).
-- One row per address the website checks on itself. No visitor or customer details are kept.
CREATE TABLE site_checks (
  url TEXT PRIMARY KEY NOT NULL,
  -- page = in the sitemap, link = linked from one of our pages, redirect = another address that must forward to kargodoorph.com
  kind TEXT NOT NULL CHECK(kind IN ('page','link','redirect')),
  found_on TEXT,
  seen_at TEXT NOT NULL,
  checked_at TEXT,
  problem TEXT,
  fails INTEGER NOT NULL DEFAULT 0,
  failed_since TEXT,
  alerted_at TEXT
);
CREATE INDEX idx_site_checks_checked ON site_checks(checked_at);

-- One row per Friday, so the report is never sent twice.
CREATE TABLE weekly_reports (
  week TEXT PRIMARY KEY NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('sending','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
