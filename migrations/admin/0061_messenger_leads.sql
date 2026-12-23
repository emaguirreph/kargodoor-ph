-- ADMIN_DB only. New Messenger chats become Leads (Em, 2026-12-23).
-- Off until Em turns it on in FB Posts (messenger_settings key 'messenger_leads').

-- One lead per chat. psid = the customer's Page-scoped id from Meta.
CREATE TABLE messenger_leads (
  page_id TEXT NOT NULL,
  psid TEXT NOT NULL,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (page_id, psid)
);
CREATE INDEX idx_messenger_leads_lead ON messenger_leads(lead_id);

-- What the customer wrote, shown on the lead page. Only the first messages of a chat are kept,
-- and deleting the lead deletes them too.
CREATE TABLE messenger_lead_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  sent_at INTEGER NOT NULL
);
CREATE INDEX idx_messenger_lead_messages_lead ON messenger_lead_messages(lead_id, id);

-- When the customer wrote STOP (Unix ms). No automatic follow-up goes to this chat again.
ALTER TABLE messenger_threads ADD COLUMN stopped_at INTEGER;
