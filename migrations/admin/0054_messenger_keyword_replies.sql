-- Messenger keyword auto-replies (Em, 2026-12-05). A customer types "magkano", "how long", …
-- in a Messenger chat and the Page answers once with the approved FAQ text.
-- Times are Unix milliseconds. psid = the customer's Page-scoped id from Meta (not a phone/name).

-- On/off switch (key 'keyword_replies', value 'on' | 'off'). Off until Em turns it on in FB Posts.
CREATE TABLE messenger_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Last customer message and last staff reply per chat (staff replies pause keyword answers).
CREATE TABLE messenger_threads (
  page_id TEXT NOT NULL,
  psid TEXT NOT NULL,
  last_customer_at INTEGER,
  last_admin_at INTEGER,
  PRIMARY KEY (page_id, psid)
);

-- When each keyword was last answered in each chat: by us ('bot') or by Meta's FAQ ('faq').
CREATE TABLE messenger_keyword_sends (
  page_id TEXT NOT NULL,
  psid TEXT NOT NULL,
  rule TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('bot','faq')),
  PRIMARY KEY (page_id, psid, rule)
);

-- Message ids already handled, so Meta's webhook retries never send twice. Pruned after 3 days.
CREATE TABLE messenger_seen_messages (
  mid TEXT PRIMARY KEY NOT NULL,
  seen_at INTEGER NOT NULL
);

-- Every keyword reply we tried, shown in admin FB Posts.
CREATE TABLE messenger_reply_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id TEXT NOT NULL,
  psid TEXT NOT NULL,
  rule TEXT NOT NULL,
  ok INTEGER NOT NULL,
  result TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
