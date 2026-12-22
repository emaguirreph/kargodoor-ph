-- Automatic lead emails (Em, 2026-12-22): one row per lead and email kind, claimed
-- before sending so an email can never go out twice. Until this table exists the
-- website sends no lead emails. Leads from before this change have no row, so they
-- never get the day 3 email either.
CREATE TABLE lead_emails (
  lead_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('inquiry','day3')),
  email TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('sending','sent','failed')),
  error TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (lead_id, kind)
);
CREATE INDEX idx_lead_emails_kind ON lead_emails(kind, status, created_at);
CREATE INDEX idx_lead_emails_email ON lead_emails(email, kind, created_at);
