-- Book a Shipment rework (Em, 2026-12-04): the client picks an item type from our
-- item list ("What exactly is it?" stays in item_description) and answers the
-- restricted-goods question. Listed items with "No" are approved automatically.
ALTER TABLE bookings ADD COLUMN item_type TEXT;
ALTER TABLE bookings ADD COLUMN restricted_goods TEXT CHECK(restricted_goods IS NULL OR restricted_goods IN ('Yes','No'));
ALTER TABLE bookings ADD COLUMN auto_approved INTEGER NOT NULL DEFAULT 0 CHECK(auto_approved IN (0,1));
