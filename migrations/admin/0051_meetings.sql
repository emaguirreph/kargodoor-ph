-- ADMIN_DB only. Team meetings on the Dashboard (Em, 2026-12-02): replaces the single Team note.
-- Topics with meeting_id NULL wait for the next meeting. Tasks agreed stay open until ticked done.
CREATE TABLE meetings (
 id TEXT PRIMARY KEY NOT NULL,
 meeting_date TEXT NOT NULL CHECK(meeting_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
 meeting_time TEXT NOT NULL DEFAULT '' CHECK(length(meeting_time) <= 5),
 place TEXT NOT NULL DEFAULT '' CHECK(length(place) <= 120),
 attendees TEXT NOT NULL DEFAULT '' CHECK(length(attendees) <= 200),
 status TEXT NOT NULL DEFAULT 'Set' CHECK(status IN ('Set','Held')),
 minutes TEXT NOT NULL DEFAULT '' CHECK(length(minutes) <= 8000),
 created_by_admin_user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE RESTRICT,
 minutes_by_admin_user_id TEXT REFERENCES admin_users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX meetings_status_date ON meetings(status, meeting_date);

CREATE TABLE meeting_topics (
 id TEXT PRIMARY KEY NOT NULL,
 meeting_id TEXT REFERENCES meetings(id) ON DELETE SET NULL,
 topic TEXT NOT NULL CHECK(length(topic) BETWEEN 1 AND 160),
 description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 4000),
 department TEXT NOT NULL DEFAULT '' CHECK(length(department) <= 40),
 discussed INTEGER NOT NULL DEFAULT 0 CHECK(discussed IN (0,1)),
 added_by_admin_user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL
);
CREATE INDEX meeting_topics_meeting ON meeting_topics(meeting_id, created_at);

CREATE TABLE meeting_tasks (
 id TEXT PRIMARY KEY NOT NULL,
 meeting_id TEXT REFERENCES meetings(id) ON DELETE SET NULL,
 task TEXT NOT NULL CHECK(length(task) BETWEEN 1 AND 160),
 purpose TEXT NOT NULL DEFAULT '' CHECK(length(purpose) <= 500),
 department TEXT NOT NULL DEFAULT '' CHECK(length(department) <= 40),
 owner_name TEXT NOT NULL DEFAULT '' CHECK(length(owner_name) <= 80),
 deadline TEXT CHECK(deadline IS NULL OR deadline GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
 priority TEXT NOT NULL DEFAULT 'Normal' CHECK(priority IN ('Normal','High')),
 done_at TEXT,
 done_by_admin_user_id TEXT REFERENCES admin_users(id) ON DELETE RESTRICT,
 created_by_admin_user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE RESTRICT,
 created_at TEXT NOT NULL
);
CREATE INDEX meeting_tasks_open ON meeting_tasks(done_at, deadline);

-- Keep the old Team note: it becomes a topic for the next meeting.
-- The staff_follow_up table itself is left in place, untouched, so the note stays recoverable.
INSERT INTO meeting_topics (id, meeting_id, topic, description, department, discussed, added_by_admin_user_id, created_at)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))),
 NULL, 'Old team note', substr(note, 1, 4000), '', 0, updated_by_admin_user_id, updated_at
FROM staff_follow_up WHERE id = 1 AND trim(note) != '';
