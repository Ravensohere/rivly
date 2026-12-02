-- Browser-assisted desktop pairing, binding a desktop_devices row to a verified Rivly
-- (Supabase) user_id. Additive only - no existing column or table is altered in a way
-- that could break current rows or callers.
--
-- NOTE on deployment: this repo's worker/migrations/ directory has no tracked history for
-- the original desktop_devices/desktop_commands schema (wrangler.toml configures
-- migrations_dir but no 0001 file exists - the live schema was applied directly at some
-- point, not through `wrangler d1 migrations apply`). Apply this file the same way, with
-- `wrangler d1 execute DESKTOP_RELAY_DB --remote --file=worker/migrations/0002_device_pairing.sql`,
-- not `migrations apply` - that command expects a tracked history this project doesn't have,
-- and forcing it to adopt one now risks it trying to replay an 0001 that doesn't match what's
-- actually live.
--
-- D1 (SQLite) has no stored procedures, so unlike the Postgres credit ledger there is no
-- DB-side atomic function here - the Worker route performs the check-then-write as a single
-- parameterized UPDATE ... WHERE (same atomic-conditional-update pattern as reserve_credits)
-- rather than a read-then-write pair.

-- user_id: NULL means unowned (every existing desktop_devices row predates this column,
-- since pairing didn't exist before). Do not guess ownership for these - the relay's
-- authorization check (added alongside this migration) treats NULL as "not usable for
-- memory sync or any account-scoped action" until the device is paired through the flow
-- below.
--
-- revoked_at: NULL = active. Set by the owning user to revoke access; checked on every
-- device-secret-authenticated request.
ALTER TABLE desktop_devices ADD COLUMN user_id TEXT;
ALTER TABLE desktop_devices ADD COLUMN revoked_at TEXT;

-- One row per in-progress or completed pairing attempt. code_hash/poll_token_hash store only
-- SHA-256 hashes, same discipline as desktop_devices.secret_hash - the raw code and poll
-- token are never persisted.
--
-- status: 'pending' -> 'approved' (single transition, enforced by the UPDATE...WHERE in the
-- approve handler, not by application-level re-checking after a separate read).
--
-- A code is usable until expires_at regardless of status, so an already-approved code cannot
-- be "approved again" by a different user (the UPDATE's WHERE clause requires
-- status = 'pending', so a second approval attempt affects zero rows).
CREATE TABLE IF NOT EXISTS device_pairings (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES desktop_devices(id),
  code_hash TEXT NOT NULL,
  poll_token_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
  approved_by_user_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_device_pairings_code_hash ON device_pairings(code_hash);
CREATE UNIQUE INDEX IF NOT EXISTS idx_device_pairings_poll_token_hash ON device_pairings(poll_token_hash);
CREATE INDEX IF NOT EXISTS idx_device_pairings_device_id ON device_pairings(device_id);
