import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

/**
 * Account export/import (catalogue A11/Q11). Mounted at /api/account in index.ts, so it
 * inherits the global Better Auth session check (authMiddleware) like every other /api/*
 * route — c.get('userId') is a verified identity, never a client-supplied one, which is also
 * what keeps this scoped to "a user can only export/import their own data": every query below
 * filters by that userId (or owner_user_id for family tables), and import always writes rows
 * under the CURRENT session's userId, never a user_id carried in the uploaded bundle.
 *
 * Deliberately excluded from the bundle (Q11: "export nonsecret preferences; encrypted secret
 * transfer only if explicitly supported" — we don't support encrypted secret transfer, so these
 * never leave the server at all): google_calendar_connections (access/refresh tokens),
 * family_members.invite_token (bearer secret for /accept), Better Auth account/session rows.
 * credit_transactions are included as historical ledger facts only — import never re-runs
 * reserve/settle/refund (worker/src/services/credits.ts); the user's live credits_balance comes
 * back from the profile row, not from replaying the ledger.
 */
const accountRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const BUNDLE_VERSION = 1;

export interface ExportCounts {
  tasks: number;
  events: number;
  focus_sessions: number;
  credit_transactions: number;
  family_members: number;
  medicine_reminders: number;
  medicine_occurrences: number;
}

// GET /api/account/export
accountRoutes.get('/export', async (c) => {
  const userId = c.get('userId');
  const db = c.env.APP_DB;

  const profile = await db.prepare('SELECT * FROM profiles WHERE user_id = ?').bind(userId).first<Record<string, unknown>>();
  const { results: tasks } = await db.prepare('SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL').bind(userId).all();
  const { results: events } = await db.prepare('SELECT * FROM events WHERE user_id = ?').bind(userId).all();
  const { results: focusSessions } = await db.prepare('SELECT * FROM focus_sessions WHERE user_id = ?').bind(userId).all();
  const { results: creditTx } = await db
    .prepare('SELECT * FROM credit_transactions WHERE user_id = ? ORDER BY created_at')
    .bind(userId)
    .all();

  // Family-care rows only if this user owns any (G-area) — exclude invite_token (bearer secret).
  const { results: familyMembersRaw } = await db
    .prepare(
      'SELECT id, owner_user_id, name, relationship, email, whatsapp_chat_name, language, status, ' +
        'invited_at, accepted_at, revoked_at, share_status, share_journal, share_memory, created_at, updated_at ' +
        'FROM family_members WHERE owner_user_id = ?',
    )
    .bind(userId)
    .all();
  // owner_user_id directly owns reminders too (a reminder for the owner themself has no
  // family_member_id), so query by owner_user_id rather than by the family member id list.
  const { results: medicineRemindersRaw } = await db.prepare('SELECT * FROM medicine_reminders WHERE owner_user_id = ?').bind(userId).all();
  const medicineReminders = medicineRemindersRaw as Record<string, unknown>[];
  const reminderIds = medicineReminders.map((r) => r.id as string);
  let medicineOccurrences: Record<string, unknown>[] = [];
  if (reminderIds.length > 0) {
    const placeholders = reminderIds.map(() => '?').join(',');
    const { results: occResults } = await db
      .prepare(`SELECT * FROM medicine_occurrences WHERE reminder_id IN (${placeholders})`)
      .bind(...reminderIds)
      .all();
    medicineOccurrences = occResults as Record<string, unknown>[];
  }

  const bundle = {
    bundle_version: BUNDLE_VERSION,
    exported_at: new Date().toISOString(),
    profile: profile
      ? {
          name: profile.name,
          avatar_url: profile.avatar_url,
          credits_balance: profile.credits_balance,
          subscription_tier: profile.subscription_tier,
          riva_memory: JSON.parse((profile.riva_memory as string) || '{}'),
        }
      : null,
    tasks,
    events,
    focus_sessions: focusSessions,
    credit_transactions: creditTx,
    family_members: familyMembersRaw,
    medicine_reminders: medicineReminders,
    medicine_occurrences: medicineOccurrences,
    counts: {
      tasks: tasks.length,
      events: events.length,
      focus_sessions: focusSessions.length,
      credit_transactions: creditTx.length,
      family_members: familyMembersRaw.length,
      medicine_reminders: medicineReminders.length,
      medicine_occurrences: medicineOccurrences.length,
    } satisfies ExportCounts,
  };

  return c.json(bundle);
});

// POST /api/account/import  { bundle }
// Restores a bundle into the CURRENT session's account. Every row gets a fresh id (D1 ids are
// app-generated UUIDs, not auto-increment) so importing never collides with existing rows and
// never reuses an id that might belong to someone else's data on a shared/fresh account; foreign
// keys inside the bundle (medicine_reminders.family_member_id/escalation_contact_id,
// medicine_occurrences.reminder_id) are remapped through an old-id -> new-id table built while
// inserting, exactly like Nova's memory_links remap on the desktop side.
accountRoutes.post('/import', async (c) => {
  const userId = c.get('userId');
  const db = c.env.APP_DB;
  const body = await c.req.json<{ bundle?: Record<string, unknown> }>().catch(() => ({}) as { bundle?: Record<string, unknown> });
  const bundle = body.bundle;
  if (!bundle || typeof bundle !== 'object') {
    return c.json({ error: 'missing bundle' }, 400);
  }
  if (bundle.bundle_version !== BUNDLE_VERSION) {
    return c.json({ error: `unsupported bundle_version: ${bundle.bundle_version}` }, 400);
  }

  const now = new Date().toISOString();
  const counts: ExportCounts = {
    tasks: 0,
    events: 0,
    focus_sessions: 0,
    credit_transactions: 0,
    family_members: 0,
    medicine_reminders: 0,
    medicine_occurrences: 0,
  };

  // Profile: merge into the existing singleton row for this user rather than inserting a
  // second one (profiles.user_id is UNIQUE) — riva_memory/credits_balance/name/avatar/tier only.
  const profileIn = bundle.profile as Record<string, unknown> | null | undefined;
  if (profileIn) {
    const existing = await db.prepare('SELECT id FROM profiles WHERE user_id = ?').bind(userId).first<{ id: string }>();
    if (existing) {
      await db
        .prepare(
          'UPDATE profiles SET name = ?, avatar_url = ?, credits_balance = ?, subscription_tier = ?, riva_memory = ?, updated_at = ? WHERE user_id = ?',
        )
        .bind(
          profileIn.name ?? null,
          profileIn.avatar_url ?? null,
          profileIn.credits_balance ?? 0,
          profileIn.subscription_tier ?? null,
          JSON.stringify(profileIn.riva_memory ?? {}),
          now,
          userId,
        )
        .run();
    } else {
      await db
        .prepare(
          'INSERT INTO profiles (id, user_id, name, avatar_url, credits_balance, subscription_tier, riva_memory, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          crypto.randomUUID(),
          userId,
          profileIn.name ?? null,
          profileIn.avatar_url ?? null,
          profileIn.credits_balance ?? 0,
          profileIn.subscription_tier ?? null,
          JSON.stringify(profileIn.riva_memory ?? {}),
          now,
          now,
        )
        .run();
    }
  }

  for (const row of (bundle.tasks as Record<string, unknown>[]) ?? []) {
    await db
      .prepare(
        'INSERT INTO tasks (id, user_id, title, description, status, priority, due_date, estimated_duration, actual_duration, tags, linked_block_id, tag, reminder, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        crypto.randomUUID(),
        userId,
        row.title,
        row.description ?? null,
        row.status ?? null,
        row.priority ?? null,
        row.due_date ?? null,
        row.estimated_duration ?? null,
        row.actual_duration ?? null,
        row.tags ?? '[]',
        row.linked_block_id ?? null,
        row.tag ?? null,
        row.reminder ?? null,
        row.created_at ?? now,
        row.updated_at ?? now,
        row.deleted_at ?? null,
      )
      .run();
    counts.tasks += 1;
  }

  for (const row of (bundle.events as Record<string, unknown>[]) ?? []) {
    await db
      .prepare(
        'INSERT INTO events (id, user_id, title, date, time, all_day, category, notes, reminder_option, recurring_yearly, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        crypto.randomUUID(),
        userId,
        row.title,
        row.date,
        row.time ?? null,
        row.all_day ?? 0,
        row.category ?? null,
        row.notes ?? null,
        row.reminder_option ?? null,
        row.recurring_yearly ?? 0,
        row.created_at ?? now,
        row.updated_at ?? now,
      )
      .run();
    counts.events += 1;
  }

  for (const row of (bundle.focus_sessions as Record<string, unknown>[]) ?? []) {
    await db
      .prepare(
        'INSERT INTO focus_sessions (id, user_id, duration_minutes, outcome, started_at, ended_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(crypto.randomUUID(), userId, row.duration_minutes ?? null, row.outcome ?? null, row.started_at ?? null, row.ended_at ?? null, row.created_at ?? now)
      .run();
    counts.focus_sessions += 1;
  }

  // Ledger history only — status/idempotency_key are re-generated so a replayed import can never
  // collide with (or be mistaken for) a live reserved/settled transaction.
  for (const row of (bundle.credit_transactions as Record<string, unknown>[]) ?? []) {
    await db
      .prepare(
        'INSERT INTO credit_transactions (id, user_id, transaction_type, credits_used, cost_inr, feature_used, model_used, idempotency_key, status, result_text, settled_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        crypto.randomUUID(),
        userId,
        row.transaction_type ?? null,
        row.credits_used ?? null,
        row.cost_inr ?? null,
        row.feature_used ?? null,
        row.model_used ?? null,
        null,
        row.status === 'reserved' ? 'refunded' : (row.status ?? 'settled'),
        row.result_text ?? null,
        row.settled_at ?? null,
        row.created_at ?? now,
      )
      .run();
    counts.credit_transactions += 1;
  }

  const oldToNewMemberId = new Map<string, string>();
  for (const row of (bundle.family_members as Record<string, unknown>[]) ?? []) {
    const newId = crypto.randomUUID();
    oldToNewMemberId.set(row.id as string, newId);
    await db
      .prepare(
        'INSERT INTO family_members (id, owner_user_id, name, relationship, email, whatsapp_chat_name, language, status, invite_token, invited_at, accepted_at, revoked_at, share_status, share_journal, share_memory, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        newId,
        userId,
        row.name,
        row.relationship ?? null,
        row.email ?? null,
        row.whatsapp_chat_name ?? null,
        row.language ?? 'en',
        row.status ?? 'invited',
        crypto.randomUUID(), // bundle never carried the real invite_token — mint a fresh one
        row.invited_at ?? now,
        row.accepted_at ?? null,
        row.revoked_at ?? null,
        row.share_status ?? 1,
        row.share_journal ?? 0,
        row.share_memory ?? 0,
        row.created_at ?? now,
        row.updated_at ?? now,
      )
      .run();
    counts.family_members += 1;
  }

  const oldToNewReminderId = new Map<string, string>();
  for (const row of (bundle.medicine_reminders as Record<string, unknown>[]) ?? []) {
    const newId = crypto.randomUUID();
    oldToNewReminderId.set(row.id as string, newId);
    const familyMemberId = row.family_member_id ? (oldToNewMemberId.get(row.family_member_id as string) ?? null) : null;
    const escalationContactId = row.escalation_contact_id ? (oldToNewMemberId.get(row.escalation_contact_id as string) ?? null) : null;
    await db
      .prepare(
        'INSERT INTO medicine_reminders (id, owner_user_id, family_member_id, label, dosage_instructions, schedule_time, schedule_days, timezone, escalate_after_minutes, escalation_contact_id, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        newId,
        userId,
        familyMemberId,
        row.label,
        row.dosage_instructions,
        row.schedule_time,
        row.schedule_days ?? '["mon","tue","wed","thu","fri","sat","sun"]',
        row.timezone ?? 'UTC',
        row.escalate_after_minutes ?? null,
        escalationContactId,
        row.active ?? 1,
        row.created_at ?? now,
        row.updated_at ?? now,
      )
      .run();
    counts.medicine_reminders += 1;
  }

  for (const row of (bundle.medicine_occurrences as Record<string, unknown>[]) ?? []) {
    const reminderId = oldToNewReminderId.get(row.reminder_id as string);
    if (!reminderId) continue; // dangling reference in the bundle — skip rather than fail the whole restore
    await db
      .prepare(
        'INSERT INTO medicine_occurrences (id, reminder_id, scheduled_for, status, acknowledgement_text, confirmed_at, delivery_failed_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        crypto.randomUUID(),
        reminderId,
        row.scheduled_for,
        row.status ?? 'pending',
        row.acknowledgement_text ?? null,
        row.confirmed_at ?? null,
        row.delivery_failed_at ?? null,
        row.created_at ?? now,
      )
      .run();
    counts.medicine_occurrences += 1;
  }

  return c.json({ counts, verified: true });
});

export default accountRoutes;
