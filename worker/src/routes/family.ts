import { Context, Hono } from 'hono';
import { Bindings, Variables } from '../types';
import { familyMemberLimitForTier } from '../config/plans';
import { groqChat } from '../services/ai/groq';

/**
 * Family-care feature (catalogue G01-G12, Workstream 5). Schema:
 * worker/migrations_app/0007_family_care.sql. Mounted at /api/family in index.ts, so it
 * inherits the global Better Auth session check (authMiddleware) like every other
 * /api/* route — c.get('userId') is a verified identity, never a client-supplied one.
 *
 * G07-G09 (recipe help, app guidance, health-report explanation) reuse groqChat exactly
 * as riva.ts already does for other assistant text generation, instead of building a
 * second LLM-calling path.
 */
const familyRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface FamilyMemberRow {
  id: string;
  owner_user_id: string;
  name: string;
  relationship: string | null;
  email: string | null;
  whatsapp_chat_name: string | null;
  language: string;
  status: string;
  invite_token: string;
  invited_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
  share_status: number;
  share_journal: number;
  share_memory: number;
  created_at: string;
  updated_at: string;
}

function memberToClient(row: FamilyMemberRow) {
  // invite_token is a bearer secret for /members/:id/accept - never echoed back except
  // from the create call itself (handled separately below), so a member list fetched
  // later can't be used to re-derive or re-share it.
  const { invite_token: _invite_token, ...rest } = row;
  return {
    ...rest,
    share_status: !!row.share_status,
    share_journal: !!row.share_journal,
    share_memory: !!row.share_memory,
  };
}

async function getTier(db: D1Database, userId: string): Promise<string> {
  const row = await db.prepare('SELECT tier FROM user_preferences WHERE user_id = ?').bind(userId).first<{ tier: string }>();
  return row?.tier ?? 'free';
}

// ───────────────────────────── G01/G02: invite, accept, revoke ─────────────────────────────

// POST /api/family/members  { name, relationship?, email?, whatsapp_chat_name?, language? }
// G01: records the invite and relationship; grants no access by itself (status stays
// 'invited' until /accept is called with the token this returns).
familyRoutes.post('/members', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json<{
    name?: string; relationship?: string; email?: string; whatsapp_chat_name?: string; language?: string;
  }>().catch(() => ({}) as Record<string, never>);

  if (!body.name || !body.name.trim()) {
    return c.json({ error: 'name is required' }, 400);
  }

  // G10: entitlement check, tied to the existing tier/plan system (user_preferences.tier),
  // not a new invented limit per invite target.
  const tier = await getTier(c.env.APP_DB, userId);
  const limit = familyMemberLimitForTier(tier);
  const { results: existing } = await c.env.APP_DB.prepare(
    "SELECT id FROM family_members WHERE owner_user_id = ? AND status != 'revoked'"
  ).bind(userId).all();
  if (existing.length >= limit) {
    return c.json({ error: `Family member limit reached for your plan (${limit}).`, tier, limit }, 403);
  }

  const id = crypto.randomUUID();
  const inviteToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
  const now = new Date().toISOString();

  await c.env.APP_DB.prepare(
    `INSERT INTO family_members
       (id, owner_user_id, name, relationship, email, whatsapp_chat_name, language, status,
        invite_token, invited_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'invited', ?, ?, ?, ?)`
  )
    .bind(id, userId, body.name.trim(), body.relationship ?? null, body.email ?? null,
      body.whatsapp_chat_name ?? null, body.language ?? 'en', inviteToken, now, now, now)
    .run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM family_members WHERE id = ?').bind(id).first<FamilyMemberRow>();
  // invite_token is returned ONLY here, once, for the owner to hand to the invitee
  // out-of-band (link/message) - this is the one legitimate exception to the redaction
  // in memberToClient.
  return c.json({ member: row ? memberToClient(row) : null, invite_token: inviteToken });
});

// GET /api/family/members
familyRoutes.get('/members', async (c) => {
  const userId = c.get('userId');
  const { results } = await c.env.APP_DB.prepare(
    'SELECT * FROM family_members WHERE owner_user_id = ? ORDER BY created_at DESC'
  ).bind(userId).all<FamilyMemberRow>();
  return c.json({ members: results.map(memberToClient) });
});

// POST /api/family/members/:id/accept  { token }
// G02: verified acceptance - only a request carrying the exact invite_token flips
// status to 'accepted'. Re-accepting an already-accepted invite is a no-op, not an error,
// so a double-tap on a confirmation link doesn't fail oddly.
familyRoutes.post('/members/:id/accept', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const body = await c.req.json<{ token?: string }>().catch(() => ({}) as { token?: string });

  const existing = await c.env.APP_DB.prepare('SELECT * FROM family_members WHERE id = ? AND owner_user_id = ?')
    .bind(id, userId).first<FamilyMemberRow>();
  if (!existing) return c.json({ error: 'Not found' }, 404);
  if (existing.status === 'revoked') return c.json({ error: 'This invite was revoked.' }, 409);
  if (existing.status === 'accepted') {
    return c.json({ member: memberToClient(existing) });
  }
  if (!body.token || body.token !== existing.invite_token) {
    return c.json({ error: 'Invalid invite token' }, 403);
  }

  const now = new Date().toISOString();
  await c.env.APP_DB.prepare("UPDATE family_members SET status = 'accepted', accepted_at = ?, updated_at = ? WHERE id = ?")
    .bind(now, now, id).run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM family_members WHERE id = ?').bind(id).first<FamilyMemberRow>();
  return c.json({ member: row ? memberToClient(row) : null });
});

// POST /api/family/members/:id/revoke — G02's revoke/leave half. Revoking does not
// delete history (reminders/occurrences stay for the overview's honesty), it only
// blocks the member from being targeted by new reminders/escalations going forward.
familyRoutes.post('/members/:id/revoke', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const now = new Date().toISOString();

  const result = await c.env.APP_DB.prepare(
    "UPDATE family_members SET status = 'revoked', revoked_at = ?, updated_at = ? WHERE id = ? AND owner_user_id = ? AND status != 'revoked'"
  ).bind(now, now, id, userId).run();
  if (!result.meta.changes) return c.json({ error: 'Not found or already revoked' }, 404);

  const row = await c.env.APP_DB.prepare('SELECT * FROM family_members WHERE id = ?').bind(id).first<FamilyMemberRow>();
  return c.json({ member: row ? memberToClient(row) : null });
});

// PATCH /api/family/members/:id/permissions  { share_status?, share_journal?, share_memory? }
// G12: explicit per-member sharing toggles. No endpoint anywhere grants journal/memory
// access as a side effect of anything else - this is the only write path for those two
// columns.
familyRoutes.patch('/members/:id/permissions', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const body = await c.req.json<{ share_status?: boolean; share_journal?: boolean; share_memory?: boolean }>()
    .catch(() => ({}) as Record<string, never>);

  const existing = await c.env.APP_DB.prepare('SELECT * FROM family_members WHERE id = ? AND owner_user_id = ?')
    .bind(id, userId).first<FamilyMemberRow>();
  if (!existing) return c.json({ error: 'Not found' }, 404);

  const merged = {
    share_status: body.share_status !== undefined ? (body.share_status ? 1 : 0) : existing.share_status,
    share_journal: body.share_journal !== undefined ? (body.share_journal ? 1 : 0) : existing.share_journal,
    share_memory: body.share_memory !== undefined ? (body.share_memory ? 1 : 0) : existing.share_memory,
  };
  await c.env.APP_DB.prepare(
    'UPDATE family_members SET share_status = ?, share_journal = ?, share_memory = ?, updated_at = ? WHERE id = ?'
  ).bind(merged.share_status, merged.share_journal, merged.share_memory, new Date().toISOString(), id).run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM family_members WHERE id = ?').bind(id).first<FamilyMemberRow>();
  return c.json({ member: row ? memberToClient(row) : null });
});

// ───────────────────────────── G03-G06: medicine reminders ─────────────────────────────

interface ReminderRow {
  id: string;
  owner_user_id: string;
  family_member_id: string | null;
  label: string;
  dosage_instructions: string;
  schedule_time: string;
  schedule_days: string;
  timezone: string;
  escalate_after_minutes: number | null;
  escalation_contact_id: string | null;
  active: number;
  created_at: string;
  updated_at: string;
}

function reminderToClient(row: ReminderRow) {
  return { ...row, schedule_days: JSON.parse(row.schedule_days || '[]'), active: !!row.active };
}

// POST /api/family/reminders
// G03: stores exactly the schedule_time/dosage_instructions text the user entered -
// nothing here infers or adjusts a dosage. An escalation_contact_id, if given, must
// already be an accepted family member (consent before it can be used to escalate to
// them, G05).
familyRoutes.post('/reminders', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json<{
    family_member_id?: string; label?: string; dosage_instructions?: string; schedule_time?: string;
    schedule_days?: string[]; timezone?: string; escalate_after_minutes?: number; escalation_contact_id?: string;
  }>().catch(() => ({}) as Record<string, never>);

  if (!body.label?.trim() || !body.dosage_instructions?.trim() || !body.schedule_time?.trim()) {
    return c.json({ error: 'label, dosage_instructions and schedule_time are required' }, 400);
  }

  if (body.family_member_id) {
    const member = await c.env.APP_DB.prepare("SELECT status FROM family_members WHERE id = ? AND owner_user_id = ?")
      .bind(body.family_member_id, userId).first<{ status: string }>();
    if (!member) return c.json({ error: 'family_member_id not found' }, 404);
    if (member.status !== 'accepted') return c.json({ error: 'That family member has not accepted their invite yet.' }, 409);
  }
  if (body.escalation_contact_id) {
    const contact = await c.env.APP_DB.prepare("SELECT status FROM family_members WHERE id = ? AND owner_user_id = ?")
      .bind(body.escalation_contact_id, userId).first<{ status: string }>();
    if (!contact) return c.json({ error: 'escalation_contact_id not found' }, 404);
    if (contact.status !== 'accepted') return c.json({ error: 'The escalation contact has not accepted their invite yet.' }, 409);
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await c.env.APP_DB.prepare(
    `INSERT INTO medicine_reminders
       (id, owner_user_id, family_member_id, label, dosage_instructions, schedule_time, schedule_days,
        timezone, escalate_after_minutes, escalation_contact_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, userId, body.family_member_id ?? null, body.label.trim(), body.dosage_instructions.trim(),
      body.schedule_time.trim(), JSON.stringify(body.schedule_days ?? []), body.timezone ?? 'UTC',
      body.escalate_after_minutes ?? null, body.escalation_contact_id ?? null, now, now)
    .run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM medicine_reminders WHERE id = ?').bind(id).first<ReminderRow>();
  return c.json({ reminder: row ? reminderToClient(row) : null });
});

// GET /api/family/reminders
familyRoutes.get('/reminders', async (c) => {
  const userId = c.get('userId');
  const { results } = await c.env.APP_DB.prepare(
    'SELECT * FROM medicine_reminders WHERE owner_user_id = ? ORDER BY created_at DESC'
  ).bind(userId).all<ReminderRow>();
  return c.json({ reminders: results.map(reminderToClient) });
});

interface OccurrenceRow {
  id: string;
  reminder_id: string;
  scheduled_for: string;
  status: string;
  acknowledgement_text: string | null;
  confirmed_at: string | null;
  delivery_failed_at: string | null;
  created_at: string;
}

async function loadOwnedReminder(db: D1Database, reminderId: string, userId: string): Promise<ReminderRow | null> {
  return db.prepare('SELECT * FROM medicine_reminders WHERE id = ? AND owner_user_id = ?')
    .bind(reminderId, userId).first<ReminderRow>();
}

// POST /api/family/reminders/:id/occurrences  { scheduled_for }
// Creates (idempotently - reminder_id+scheduled_for is UNIQUE) the occurrence a real
// scheduler would fire at schedule_time. No cron/push infrastructure exists in this
// Worker yet, so nothing calls this automatically - see IMPLEMENTATION_STATUS.md. This
// endpoint is what that scheduler would call, and what a manual "mark due now" action
// or a test can call meanwhile.
familyRoutes.post('/reminders/:id/occurrences', async (c) => {
  const userId = c.get('userId');
  const reminderId = c.req.param('id');
  const reminder = await loadOwnedReminder(c.env.APP_DB, reminderId, userId);
  if (!reminder) return c.json({ error: 'Not found' }, 404);

  const body = await c.req.json<{ scheduled_for?: string }>().catch(() => ({}) as { scheduled_for?: string });
  const scheduledFor = body.scheduled_for || new Date().toISOString();

  const existing = await c.env.APP_DB.prepare(
    'SELECT * FROM medicine_occurrences WHERE reminder_id = ? AND scheduled_for = ?'
  ).bind(reminderId, scheduledFor).first<OccurrenceRow>();
  if (existing) return c.json({ occurrence: existing });

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await c.env.APP_DB.prepare(
    'INSERT INTO medicine_occurrences (id, reminder_id, scheduled_for, created_at) VALUES (?, ?, ?, ?)'
  ).bind(id, reminderId, scheduledFor, now).run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM medicine_occurrences WHERE id = ?').bind(id).first<OccurrenceRow>();
  return c.json({ occurrence: row });
});

// POST /api/family/reminders/:id/occurrences/:occId/ack  { acknowledgement_text? }
// G04: this is the ONLY acknowledgement path, and it targets one occurrence id. A
// generic "yes" reaching Riva through voice/chat is matched by the caller to the single
// outstanding occurrence it names before calling this - this endpoint itself has no
// "ack the latest pending one" fallback, so a stray "yes" can never confirm the wrong
// medicine or the wrong day's dose.
familyRoutes.post('/reminders/:id/occurrences/:occId/ack', async (c) => {
  const userId = c.get('userId');
  const reminderId = c.req.param('id');
  const occId = c.req.param('occId');
  const reminder = await loadOwnedReminder(c.env.APP_DB, reminderId, userId);
  if (!reminder) return c.json({ error: 'Not found' }, 404);

  const body = await c.req.json<{ acknowledgement_text?: string }>().catch(() => ({}) as { acknowledgement_text?: string });
  const now = new Date().toISOString();

  const result = await c.env.APP_DB.prepare(
    `UPDATE medicine_occurrences SET status = 'confirmed', confirmed_at = ?, acknowledgement_text = ?
       WHERE id = ? AND reminder_id = ?`
  ).bind(now, body.acknowledgement_text ?? null, occId, reminderId).run();
  if (!result.meta.changes) return c.json({ error: 'Occurrence not found for this reminder' }, 404);

  // G05: cancel-on-ack. Only a still-pending escalation is cancelled - one already sent
  // stays 'sent' (it already reached the contact; that's a fact, not something an ack
  // can retroactively undo).
  await c.env.APP_DB.prepare(
    "UPDATE medicine_escalations SET status = 'cancelled', cancelled_at = ? WHERE occurrence_id = ? AND status = 'pending'"
  ).bind(now, occId).run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM medicine_occurrences WHERE id = ?').bind(occId).first<OccurrenceRow>();
  return c.json({ occurrence: row });
});

// POST /api/family/reminders/:id/occurrences/:occId/fail-delivery — the delivery channel
// (push/WhatsApp/whatever eventually sends the reminder) reports it could not reach the
// member. Recorded honestly as 'failed_delivery', distinct from 'unconfirmed' (delivered,
// no reply yet) - G06 depends on this distinction being real, not inferred.
familyRoutes.post('/reminders/:id/occurrences/:occId/fail-delivery', async (c) => {
  const userId = c.get('userId');
  const reminderId = c.req.param('id');
  const occId = c.req.param('occId');
  const reminder = await loadOwnedReminder(c.env.APP_DB, reminderId, userId);
  if (!reminder) return c.json({ error: 'Not found' }, 404);

  const now = new Date().toISOString();
  const result = await c.env.APP_DB.prepare(
    "UPDATE medicine_occurrences SET status = 'failed_delivery', delivery_failed_at = ? WHERE id = ? AND reminder_id = ? AND status = 'pending'"
  ).bind(now, occId, reminderId).run();
  if (!result.meta.changes) return c.json({ error: 'Occurrence not found, not for this reminder, or already resolved' }, 404);

  const row = await c.env.APP_DB.prepare('SELECT * FROM medicine_occurrences WHERE id = ?').bind(occId).first<OccurrenceRow>();
  return c.json({ occurrence: row });
});

// POST /api/family/occurrences/:occId/escalate-check
// G05: user-configured interval + dedup + consent. Dedup is enforced by the table's own
// UNIQUE(occurrence_id) constraint (a second insert for the same occurrence fails, it is
// not merely "checked first then inserted" which could race) - the INSERT's failure IS
// the dedup. No cron exists to call this on a timer yet (same gap as /occurrences above);
// this is the computation + effect that a scheduler would trigger.
familyRoutes.post('/occurrences/:occId/escalate-check', async (c) => {
  const userId = c.get('userId');
  const occId = c.req.param('occId');

  const row = await c.env.APP_DB.prepare(
    `SELECT o.*, r.owner_user_id, r.escalate_after_minutes, r.escalation_contact_id
       FROM medicine_occurrences o JOIN medicine_reminders r ON r.id = o.reminder_id
       WHERE o.id = ?`
  ).bind(occId).first<OccurrenceRow & { owner_user_id: string; escalate_after_minutes: number | null; escalation_contact_id: string | null }>();
  if (!row || row.owner_user_id !== userId) return c.json({ error: 'Not found' }, 404);

  if (!row.escalate_after_minutes || !row.escalation_contact_id) {
    return c.json({ escalated: false, reason: 'No escalation configured for this reminder' });
  }
  if (row.status !== 'pending') {
    return c.json({ escalated: false, reason: `Occurrence already ${row.status}` });
  }
  const dueAt = new Date(row.scheduled_for).getTime() + row.escalate_after_minutes * 60_000;
  if (Date.now() < dueAt) {
    return c.json({ escalated: false, reason: 'Escalation interval has not elapsed yet' });
  }

  const contact = await c.env.APP_DB.prepare("SELECT status FROM family_members WHERE id = ? AND owner_user_id = ?")
    .bind(row.escalation_contact_id, userId).first<{ status: string }>();
  if (!contact || contact.status !== 'accepted') {
    return c.json({ escalated: false, reason: 'Escalation contact is not an accepted family member' });
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await c.env.APP_DB.prepare(
      'INSERT INTO medicine_escalations (id, occurrence_id, contact_family_member_id, created_at) VALUES (?, ?, ?, ?)'
    ).bind(id, occId, row.escalation_contact_id, now).run();
  } catch {
    // UNIQUE(occurrence_id) violation - already escalated. Deduped, not an error.
    const existing = await c.env.APP_DB.prepare('SELECT * FROM medicine_escalations WHERE occurrence_id = ?').bind(occId).first();
    return c.json({ escalated: false, reason: 'Already escalated', escalation: existing });
  }

  // G11: best-effort WhatsApp delivery notice, only if K's verified route can actually
  // reach this contact - see routes/family.ts module doc / IMPLEMENTATION_STATUS.md for
  // why this is NOT wired to the relay's desktop command queue yet (no reliable way from
  // here to resolve "this owner's paired, currently-online desktop device" and confirm
  // the desktop's /whatsapp/send RPC contract without a live desktop to verify against -
  // left honestly unimplemented rather than guessed).
  const escalation = await c.env.APP_DB.prepare('SELECT * FROM medicine_escalations WHERE id = ?').bind(id).first();
  return c.json({ escalated: true, escalation });
});

// GET /api/family/overview
// G06: the ONLY place "confirmed / unconfirmed / failed delivery" is summarized. Nothing
// here infers a confirmation from anything but medicine_occurrences.status = 'confirmed'
// written by the /ack endpoint above.
familyRoutes.get('/overview', async (c) => {
  const userId = c.get('userId');
  const { results } = await c.env.APP_DB.prepare(
    `SELECT r.id as reminder_id, r.label, r.family_member_id, m.name as family_member_name,
            o.id as occurrence_id, o.scheduled_for, o.status, o.confirmed_at
       FROM medicine_reminders r
       LEFT JOIN family_members m ON m.id = r.family_member_id
       LEFT JOIN medicine_occurrences o ON o.reminder_id = r.id
       WHERE r.owner_user_id = ?
       ORDER BY o.scheduled_for DESC`
  ).bind(userId).all();

  return c.json({ overview: results });
});

// ───────────────────────────── G07-G09: assistant help (text-only) ─────────────────────────────

async function assist(c: Context<{ Bindings: Bindings; Variables: Variables }>, system: string, user: string) {
  if (!c.env.GROQ_API_KEY) return c.json({ error: 'AI provider not configured' }, 503);
  try {
    const text = await groqChat(c.env.GROQ_API_KEY, [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ], { max_tokens: 500, temperature: 0.4 });
    return c.json({ response: text });
  } catch (e) {
    console.error('[family] assist error:', e);
    return c.json({ error: 'Could not generate a response right now.' }, 502);
  }
}

// POST /api/family/assist/recipe  { query, family_member_id? }
// G07: recipe help in the member's preferred language if a family_member_id is given.
familyRoutes.post('/assist/recipe', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json<{ query?: string; family_member_id?: string }>().catch(() => ({}) as { query?: string; family_member_id?: string });
  if (!body.query?.trim()) return c.json({ error: 'query is required' }, 400);

  let language = 'en';
  if (body.family_member_id) {
    const member = await c.env.APP_DB.prepare('SELECT language FROM family_members WHERE id = ? AND owner_user_id = ?')
      .bind(body.family_member_id, userId).first<{ language: string }>();
    if (member) language = member.language;
  }

  return assist(
    c,
    `You are a cooking helper. Reply in language code "${language}". Give a clear recipe with ` +
      `ingredients and steps. Units and preferences (spice level, substitutions) are editable - note where ` +
      `the user can adjust them. Do not assume dietary restrictions you were not told.`,
    body.query
  );
});

// POST /api/family/assist/app-guidance  { query }
// G08: step-by-step guidance for less-technical members. Explicitly never tells the
// assistant to perform the action itself - sensitive transactions stay the user's own
// explicit action.
familyRoutes.post('/assist/app-guidance', async (c) => {
  const body = await c.req.json<{ query?: string }>().catch(() => ({}) as { query?: string });
  if (!body.query?.trim()) return c.json({ error: 'query is required' }, 400);

  return assist(
    c,
    'You help a less-technical person use an app or website. Give short, numbered, concrete steps ' +
      '("tap the button that says...", "look near the top of the screen for..."). Never claim you performed ' +
      'an action yourself. For anything involving money, passwords, or personal data, explicitly tell the ' +
      'person this is a step they must do themselves and double-check before confirming.',
    body.query
  );
});

// POST /api/family/assist/health-explain  { report_text }
// G09: explains uploaded health-report TEXT (no OCR/upload pipeline exists yet - see
// IMPLEMENTATION_STATUS.md; this endpoint takes plain text, not a file). Must read the
// source text accurately and keep explanation separate from diagnosis/prescribing -
// enforced both in the system prompt and with an appended disclaimer that is not
// something the model can omit.
familyRoutes.post('/assist/health-explain', async (c) => {
  const body = await c.req.json<{ report_text?: string }>().catch(() => ({}) as { report_text?: string });
  if (!body.report_text?.trim()) return c.json({ error: 'report_text is required' }, 400);

  const res = await assist(
    c,
    'You explain health-related text and lab/medical reports in plain language. Quote or closely ' +
      'paraphrase only what is actually in the text given to you - never add findings that are not there. ' +
      'You explain what terms and values mean; you do NOT diagnose, you do NOT recommend or adjust any ' +
      'medication or dosage, and you do NOT tell the person what treatment to take. If the text suggests ' +
      'something concerning, say it is worth discussing with a doctor rather than stating a diagnosis.',
    body.report_text
  );
  if (res.status !== 200) return res;
  const data = await res.json() as { response: string };
  return c.json({
    response: data.response,
    disclaimer: 'This is a plain-language explanation of the text you provided, not a medical diagnosis or prescription. Discuss results with a qualified clinician.',
  });
});

// ───────────────────────────── G10: entitlements ─────────────────────────────

// GET /api/family/entitlements
familyRoutes.get('/entitlements', async (c) => {
  const userId = c.get('userId');
  const tier = await getTier(c.env.APP_DB, userId);
  const limit = familyMemberLimitForTier(tier);
  const { results } = await c.env.APP_DB.prepare(
    "SELECT id FROM family_members WHERE owner_user_id = ? AND status != 'revoked'"
  ).bind(userId).all();
  return c.json({ tier, limit, used: results.length, remaining: Math.max(0, limit - results.length) });
});

export default familyRoutes;
