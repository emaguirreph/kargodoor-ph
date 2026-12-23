-- ADMIN_DB only. Where each inquiry came from (Em, 2026-12-23).
-- One row per lead, booking or sign-up. No IP address, click ID or browser details are kept.
-- A record without a row is older than this change and shows as "Not recorded".
-- This is NOT customers.client_source, which decides the partner profit split.
CREATE TABLE inquiry_sources (
  record_type TEXT NOT NULL CHECK(record_type IN ('lead','booking','signup')),
  record_id TEXT NOT NULL,
  channel TEXT NOT NULL,          -- latest known source before the inquiry
  first_channel TEXT,             -- how they first found the website
  campaign TEXT,
  medium TEXT,
  referrer_host TEXT,
  landing_path TEXT,
  referral_code TEXT,
  -- auto = seen by the website, customer = picked on the sign-up form, staff = typed in admin
  set_by TEXT NOT NULL CHECK(set_by IN ('auto','customer','staff')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (record_type, record_id)
);
CREATE INDEX idx_inquiry_sources_channel ON inquiry_sources(channel, created_at);

-- Which lead a quotation was made from, so a paid shipment can be followed back to its inquiry.
ALTER TABLE quotations ADD COLUMN lead_id TEXT REFERENCES leads(id) ON DELETE SET NULL;
CREATE INDEX idx_quotations_lead ON quotations(lead_id);
