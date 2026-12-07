-- Minimal real event log, for the two admin-analytics measurements that have
-- NO existing signal anywhere else (voice/command usage, errors) - every
-- other analytics number in worker/src/routes/admin.ts is computed directly
-- from real tables (user, tasks, events, focus_sessions, credit_transactions,
-- waitlist) that already exist, not from this table. The OLD events_ledger
-- this replaced never existed on production Supabase either (confirmed via
-- direct inspection) - every one of the 8 analytics endpoints has always
-- returned zero/empty in production. This table starts real, going-forward
-- tracking from the moment this migration is applied - see
-- ACTIVITY_TRACKING_STARTED in worker/src/config/constants.ts.
CREATE TABLE IF NOT EXISTS activity_events (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES user(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  metadata TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_activity_events_user ON activity_events(user_id);
CREATE INDEX IF NOT EXISTS idx_activity_events_type_created ON activity_events(event_type, created_at);

-- Admin-editable override for which real model each AI task uses
-- (worker/src/config/constants.ts's MODEL_FOR_TASK is the hardcoded default;
-- a row here for a given task_name overrides it at runtime). task_name is
-- validated against the real MODEL_FOR_TASK keys and model against the real
-- AI_MODELS catalog server-side - this is not a free-text field a client can
-- point at an unsupported model id.
CREATE TABLE IF NOT EXISTS model_config_overrides (
  task_name TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
