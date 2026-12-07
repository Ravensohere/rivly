-- Tables for features whose frontend code (apps/web/src/hooks/*) already called
-- Supabase tables that were CONFIRMED NOT TO EXIST on production this session
-- (parked_thoughts, morning_bridge_settings, morning_bridge_steps,
-- google_calendar_connections, focus_rooms, plus the join_focus_room/
-- leave_focus_room RPCs). These are greenfield builds, not data migrations -
-- there is no source data to preserve because the feature never actually
-- worked in production; every call to it threw and was silently caught,
-- falling back to localStorage (parked thoughts) or hardcoded seed data
-- (focus rooms). Schemas below are reverse-engineered from exactly how each
-- hook uses its table, not guessed.

CREATE TABLE IF NOT EXISTS parked_thoughts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'converted')),
  linked_task_id TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_parked_thoughts_user_id ON parked_thoughts(user_id);

CREATE TABLE IF NOT EXISTS morning_bridge_settings (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  is_enabled INTEGER NOT NULL DEFAULT 0,
  window_start TEXT,
  window_end TEXT
);

CREATE TABLE IF NOT EXISTS morning_bridge_steps (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subtitle TEXT,
  step_type TEXT NOT NULL DEFAULT 'suggested' CHECK (step_type IN ('suggested', 'custom')),
  duration_minutes INTEGER NOT NULL DEFAULT 2,
  action_kind TEXT NOT NULL DEFAULT 'none',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_morning_bridge_steps_user_id ON morning_bridge_steps(user_id);

-- Holds Google OAuth tokens for the Calendar integration specifically - distinct
-- from the Better Auth `account` table's Google sign-in tokens (different scopes,
-- different lifecycle: this one is revoked independently when the user
-- disconnects Calendar, sign-in is not affected).
CREATE TABLE IF NOT EXISTS google_calendar_connections (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'google',
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  expires_at TEXT,
  email TEXT
);

CREATE TABLE IF NOT EXISTS focus_rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL,
  description TEXT,
  timer_end_at TEXT
);

-- active_users on focus_rooms was a raw Postgres RPC-managed counter
-- (join_focus_room/leave_focus_room), which never existed either. A counter
-- with no membership record drifts forever if a client disconnects without
-- calling leave. This tracks real membership rows instead; active_users is
-- COUNT(*) of non-stale rows (last_seen_at within the heartbeat window),
-- computed at read time in worker/src/routes/focusRooms.ts.
CREATE TABLE IF NOT EXISTS focus_room_members (
  room_id TEXT NOT NULL REFERENCES focus_rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_focus_room_members_user ON focus_room_members(user_id);

INSERT OR IGNORE INTO focus_rooms (id, name, emoji, description) VALUES
  ('deep-work', 'Deep Work', '🧠', 'Intense focus.'),
  ('study-hall', 'Study Hall', '📚', 'Reading and learning.'),
  ('morning-focus', 'Morning Focus', '🌅', 'Start your day strong.'),
  ('evening-wind-down', 'Evening Wind-Down', '🌙', 'Calm evening work.'),
  ('flow-state', 'Flow State', '🌊', 'Get in the zone.');
