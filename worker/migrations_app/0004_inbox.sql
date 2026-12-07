-- Inbox Radar tables. Like 0003's tables, these never existed on production
-- Supabase either (confirmed via direct inspection) - the feature has always
-- run in a broken/empty state. Schemas reverse-engineered from exactly how
-- worker/src/routes/inbox.ts and services/inboxScan.ts use them.

CREATE TABLE IF NOT EXISTS inbox_scan_state (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  last_scanned_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 0,
  categories TEXT
);

CREATE TABLE IF NOT EXISTS task_suggestions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT,
  due_at TEXT,
  amount REAL,
  snippet TEXT,
  sender TEXT,
  confidence REAL,
  meeting_url TEXT,
  starts_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_task_suggestions_user ON task_suggestions(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_suggestions_user_source ON task_suggestions(user_id, source_ref);
