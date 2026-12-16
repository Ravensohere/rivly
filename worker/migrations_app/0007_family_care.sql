-- Family-care feature (catalogue G01-G12, Workstream 5). Greenfield: nothing in this
-- area existed in either repo before this migration. Follows the same conventions as
-- 0003_revived_features.sql — TEXT ids/timestamps (ISO 8601), INTEGER 0/1 booleans,
-- JSON-encoded TEXT for lists — and hangs off user(id) from 0001_better_auth_core.sql
-- exactly like tasks/events/profiles already do.

-- G01/G02: inviting a family member is a separate identity/consent record, not an
-- address-book entry that grants access. Adding a row here grants nothing by itself -
-- status must reach 'accepted' (the invite_token round trip) before any sharing or
-- reminder can target this member, and G12's permission columns default to the most
-- restrictive setting (no journal/memory access) rather than defaulting to open.
CREATE TABLE IF NOT EXISTS family_members (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relationship TEXT,
  email TEXT,
  whatsapp_chat_name TEXT,
  language TEXT NOT NULL DEFAULT 'en',
  status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'accepted', 'revoked')),
  invite_token TEXT NOT NULL UNIQUE,
  invited_at TEXT NOT NULL,
  accepted_at TEXT,
  revoked_at TEXT,
  -- G12: separate per-member sharing permissions. share_status (confirmed/unconfirmed/
  -- failed-delivery reminder state) defaults on since that's the whole point of inviting
  -- someone to family-care; journal and memory default OFF - an invite never implies
  -- access to either, consistent with the master doc's explicit boundary.
  share_status INTEGER NOT NULL DEFAULT 1,
  share_journal INTEGER NOT NULL DEFAULT 0,
  share_memory INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_family_members_owner ON family_members(owner_user_id);

-- G03: medicine reminders store exactly what the user typed (label + dosage_instructions)
-- - nothing here is ever rewritten by the assistant. family_member_id is nullable: a
-- reminder with no family member is for the owner themself.
CREATE TABLE IF NOT EXISTS medicine_reminders (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  family_member_id TEXT REFERENCES family_members(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  dosage_instructions TEXT NOT NULL,
  schedule_time TEXT NOT NULL,
  schedule_days TEXT NOT NULL DEFAULT '["mon","tue","wed","thu","fri","sat","sun"]',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  -- G05: escalation is opt-in per reminder, not a global default. A null
  -- escalate_after_minutes or escalation_contact_id means escalation is simply off for
  -- this reminder.
  escalate_after_minutes INTEGER,
  escalation_contact_id TEXT REFERENCES family_members(id),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_medicine_reminders_owner ON medicine_reminders(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_medicine_reminders_member ON medicine_reminders(family_member_id);

-- G04/G06: one row per scheduled occurrence of a reminder. Acknowledging a reminder
-- acknowledges THIS row, identified by id - never a reminder-wide "yes" that could
-- apply to the wrong occurrence or the wrong medicine. status is the one source of
-- truth G06's overview reads 'confirmed' / 'unconfirmed' / 'failed_delivery' from;
-- nothing infers ingestion from anything else.
CREATE TABLE IF NOT EXISTS medicine_occurrences (
  id TEXT PRIMARY KEY,
  reminder_id TEXT NOT NULL REFERENCES medicine_reminders(id) ON DELETE CASCADE,
  scheduled_for TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'unconfirmed', 'failed_delivery')),
  acknowledgement_text TEXT,
  confirmed_at TEXT,
  delivery_failed_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(reminder_id, scheduled_for)
);
CREATE INDEX IF NOT EXISTS idx_medicine_occurrences_reminder ON medicine_occurrences(reminder_id);

-- G05: one escalation per occurrence, enforced by the UNIQUE constraint itself (the
-- dedup mechanism, not an application-level check that could race) - a second escalate
-- attempt on the same occurrence is a no-op insert failure, not a duplicate alert.
-- Acknowledging the occurrence (medicine_occurrences.status -> 'confirmed') cancels any
-- still-pending escalation for it.
CREATE TABLE IF NOT EXISTS medicine_escalations (
  id TEXT PRIMARY KEY,
  occurrence_id TEXT NOT NULL UNIQUE REFERENCES medicine_occurrences(id) ON DELETE CASCADE,
  contact_family_member_id TEXT NOT NULL REFERENCES family_members(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'cancelled')),
  sent_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_medicine_escalations_occurrence ON medicine_escalations(occurrence_id);
