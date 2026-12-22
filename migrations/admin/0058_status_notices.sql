-- Automatic customer emails and texts per shipment status (Em, 2026-12-22).
-- ADMIN_DB only. Nothing sends until a switch is turned on in Admin > Status Updates.
CREATE TABLE status_notice_settings (
  key TEXT PRIMARY KEY NOT NULL CHECK(key IN ('email','sms')),
  value TEXT NOT NULL CHECK(value IN ('on','off')),
  updated_at TEXT NOT NULL
);

-- One row per shipment and stage, so a stage is never announced twice.
-- baseline = already there before sending was on (never sent); superseded = changed again before it was sent.
CREATE TABLE status_notices (
  shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('waiting','done','baseline','superseded','expired')),
  noticed_at TEXT NOT NULL,
  email_status TEXT CHECK(email_status IS NULL OR email_status IN ('sending','sent','failed','none','off')),
  email_attempts INTEGER NOT NULL DEFAULT 0,
  email_at TEXT,
  sms_status TEXT CHECK(sms_status IS NULL OR sms_status IN ('sending','sent','failed','none','off')),
  sms_at TEXT,
  detail TEXT,
  PRIMARY KEY (shipment_id, stage)
);
CREATE INDEX idx_status_notices_state ON status_notices(state, noticed_at);
CREATE INDEX idx_status_notices_email_at ON status_notices(email_at);
