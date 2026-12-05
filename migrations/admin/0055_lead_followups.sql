-- Lead follow-ups (Em, 2026-12-05): day 1, 3, 7 and 14 after a lead is contacted
-- or quoted, a ready Taglish follow-up shows on the Leads page. Em sends it from
-- her own WhatsApp/Messenger and taps Sent. Nothing is sent automatically.
ALTER TABLE leads ADD COLUMN followup_started_at TEXT;
ALTER TABLE leads ADD COLUMN followup_step INTEGER NOT NULL DEFAULT 0 CHECK(followup_step BETWEEN 0 AND 4);
ALTER TABLE leads ADD COLUMN followup_last_at TEXT;
ALTER TABLE leads ADD COLUMN followup_stopped_at TEXT;
ALTER TABLE leads ADD COLUMN followup_stop_reason TEXT;

-- Leads already contacted or quoted start their clock from their last update, so
-- quiet leads from before this change get one follow-up (the latest step due),
-- not a burst of four.
UPDATE leads SET followup_started_at = updated_at
WHERE archived_at IS NULL
  AND lead_status = 'Active'
  AND sales_status IN ('New','Contacted','Quotation Sent')
  AND (contacted_status = 'Yes' OR sales_status IN ('Contacted','Quotation Sent'));

CREATE INDEX idx_leads_followup ON leads(followup_started_at) WHERE followup_started_at IS NOT NULL AND followup_stopped_at IS NULL AND archived_at IS NULL;

-- 20-hour Messenger nudge (Em, 2026-12-05): one row per chat, when the nudge was
-- last sent and for which customer message (so each quiet chat gets it once).
-- Uses messenger_threads / messenger_settings from migration 0054.
CREATE TABLE messenger_nudges (
  page_id TEXT NOT NULL,
  psid TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  for_customer_at INTEGER NOT NULL,
  PRIMARY KEY (page_id, psid)
);
