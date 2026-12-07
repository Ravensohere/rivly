-- Application tables migrated off Supabase Postgres, column-for-column matched
-- against the live production schema (inspected directly via the Supabase
-- Management API this session, not assumed). D1/SQLite has no native uuid,
-- timestamp, boolean, jsonb, or array types: uuid/timestamp -> TEXT (ISO 8601
-- strings, same convention already used for user/session/account above),
-- boolean -> INTEGER (0/1), jsonb/array -> TEXT (JSON-encoded).
--
-- user_id columns reference user(id) from 0001_better_auth_core.sql instead of
-- Supabase's auth.users(id) - the identity boundary this data hangs off of has
-- moved with the auth migration.

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES user(id) ON DELETE CASCADE,
  name TEXT,
  avatar_url TEXT,
  calendar_connected INTEGER NOT NULL DEFAULT 0,
  calendar_last_sync TEXT,
  credits_balance INTEGER NOT NULL DEFAULT 0,
  subscription_tier TEXT,
  last_credit_reset TEXT,
  riva_memory TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_profiles_user_id ON profiles(user_id);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT,
  priority TEXT,
  due_date TEXT,
  estimated_duration INTEGER,
  actual_duration INTEGER,
  tags TEXT NOT NULL DEFAULT '[]',
  linked_block_id TEXT,
  tag TEXT,
  reminder TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_user_id ON tasks(user_id);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT,
  all_day INTEGER NOT NULL DEFAULT 0,
  category TEXT,
  notes TEXT,
  reminder_option TEXT,
  recurring_yearly INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_user_id ON events(user_id);

CREATE TABLE IF NOT EXISTS focus_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  duration_minutes INTEGER,
  outcome TEXT,
  started_at TEXT,
  ended_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_focus_sessions_user_id ON focus_sessions(user_id);

CREATE TABLE IF NOT EXISTS waitlist (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  motivation TEXT,
  user_type TEXT,
  phone TEXT,
  joined_at TEXT NOT NULL,
  user_id TEXT REFERENCES user(id) ON DELETE SET NULL,
  approved_by TEXT,
  approved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_waitlist_email ON waitlist(email);
CREATE INDEX IF NOT EXISTS idx_waitlist_status ON waitlist(status);

-- Credit ledger: D1 has no stored procedures, so reserve/settle/refund (the
-- atomic Postgres functions in supabase/migrations/20261203000000_atomic_credit_ledger.sql)
-- become plain application code in worker/src/services/credits.ts, using D1's
-- batch() API for atomicity instead of a single-statement UPDATE...WHERE...RETURNING
-- (D1 batch() is all-or-nothing but not interactively conditional - the
-- insufficient-balance check happens in a read within the same batch sequence,
-- same constraint the Better Auth team documents for D1 itself).
CREATE TABLE IF NOT EXISTS credit_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  transaction_type TEXT,
  credits_used REAL,
  cost_inr REAL,
  feature_used TEXT,
  model_used TEXT,
  idempotency_key TEXT,
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'settled', 'refunded')),
  result_text TEXT,
  settled_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_credit_transactions_user ON credit_transactions(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_transactions_idempotency_key
  ON credit_transactions(idempotency_key)
  WHERE idempotency_key IS NOT NULL;
