-- Automatic customer emails, booking expiry and inactive accounts (Em, 2026-12-04).
-- One row per email we send (or chose not to send), so nothing is sent twice.
CREATE TABLE customer_emails (
 id TEXT PRIMARY KEY NOT NULL,
 kind TEXT NOT NULL,
 ref_id TEXT NOT NULL,
 email TEXT,
 status TEXT NOT NULL CHECK(status IN ('sent','failed','skipped')),
 error TEXT,
 created_at TEXT NOT NULL,
 UNIQUE(kind, ref_id)
);

-- A booking whose supplier never sent anything in 30 days. Reopened by the client in one click.
ALTER TABLE bookings ADD COLUMN expired_at TEXT;
ALTER TABLE bookings ADD COLUMN reopened_at TEXT;

-- No shipment in 12 months: marked inactive (never deleted, KDOOR code kept); signing in clears it.
ALTER TABLE customers ADD COLUMN inactive_at TEXT;

-- Everything that happened before this migration counts as already emailed, so turning this on sends nothing old.
INSERT INTO customer_emails (id, kind, ref_id, status, created_at)
  SELECT lower(hex(randomblob(16))), 'status:' || status, id, 'skipped', strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM shipments;
INSERT INTO customer_emails (id, kind, ref_id, status, created_at)
  SELECT lower(hex(randomblob(16))), 'booking:' || status, id, 'skipped', strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM bookings;
INSERT INTO customer_emails (id, kind, ref_id, status, created_at)
  SELECT lower(hex(randomblob(16))), 'courier-reminder', id, 'skipped', strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM shipments;
