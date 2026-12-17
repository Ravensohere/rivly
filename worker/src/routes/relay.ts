import { Hono } from 'hono';
import { Bindings, Variables } from '../types';
import { createEmptyMemory, extractUserFacts, type UserMemory } from '../services/ai/groq';

/**
 * Phone-to-desktop control relay — Cloudflare-native (D1), no Supabase. Mounted at `/relay` in
 * index.ts, a separate prefix from `/api/*` specifically so it does NOT go through the global
 * Better Auth session check; this route group has its own device-secret auth instead (see
 * deviceAuth below). Schema: worker/migrations/0001_create_desktop_relay.sql. The memory-sync
 * endpoint below writes to APP_DB (riva_memory lives on the Better Auth profiles table, not the
 * relay's own D1 database) - everything else in this file stays on DESKTOP_RELAY_DB.
 *
 * Supersedes the earlier Supabase-backed version (worker/src/routes/desktop.ts, deleted) — see
 * MERGE_LOG.md for why.
 */
const relayRoutes = new Hono<{ Bindings: Bindings; Variables: Variables & { deviceId: string; deviceOwnerUserId: string | null } }>();

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// POST /relay/devices/register  { secret }  — self-registration bootstrap, no auth required (the
// caller is choosing their own secret, like generating an API key). Requires a reasonably long
// secret so a guessed/weak one can't be registered; the raw secret is hashed before storage and
// never returned or logged.
relayRoutes.post('/devices/register', async (c) => {
  const body = await c.req.json<{ secret?: string; label?: string }>().catch(() => ({}) as { secret?: string; label?: string });
  const secret = body.secret;
  if (!secret || typeof secret !== 'string' || secret.length < 32) {
    return c.json({ error: 'secret must be a string of at least 32 characters' }, 400);
  }
  const id = crypto.randomUUID();
  const secretHash = await sha256Hex(secret);
  await c.env.DESKTOP_RELAY_DB.prepare(
    'INSERT INTO desktop_devices (id, secret_hash, label) VALUES (?, ?, ?)',
  )
    .bind(id, secretHash, body.label ?? null)
    .run();
  return c.json({ device_id: id });
});

// Device-secret auth for every /devices/:deviceId/* route below: Authorization: Bearer <secret>,
// hashed and compared against the stored hash for that device id. Not constant-time compare —
// acceptable for this scope (a single-user personal device pair, not a public multi-tenant
// auth system); documented rather than silently assumed safe.
relayRoutes.use('/devices/:deviceId/*', async (c, next) => {
  const deviceId = c.req.param('deviceId');
  const authHeader = c.req.header('Authorization') ?? '';
  const secret = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!secret) return c.json({ error: 'missing bearer token' }, 401);

  const row = await c.env.DESKTOP_RELAY_DB.prepare('SELECT secret_hash, revoked_at, user_id FROM desktop_devices WHERE id = ?')
    .bind(deviceId)
    .first<{ secret_hash: string; revoked_at: string | null; user_id: string | null }>();
  if (!row) return c.json({ error: 'unknown device' }, 404);
  if (row.revoked_at) return c.json({ error: 'device access revoked' }, 403);

  const incomingHash = await sha256Hex(secret);
  if (incomingHash !== row.secret_hash) return c.json({ error: 'invalid secret' }, 401);

  c.set('deviceId', deviceId);
  c.set('deviceOwnerUserId', row.user_id);
  await next();
});

// GET /relay/devices/:deviceId — presence: seconds since the desktop agent last polled. The phone
// shows "online" when this is small. Computed in SQL so both timestamps share one clock.
relayRoutes.get('/devices/:deviceId', async (c) => {
  const deviceId = c.get('deviceId');
  const row = await c.env.DESKTOP_RELAY_DB.prepare(
    `SELECT label, last_seen_at,
            CAST((julianday('now') - julianday(last_seen_at)) * 86400 AS INTEGER) AS seconds_since_seen
       FROM desktop_devices WHERE id = ?`,
  )
    .bind(deviceId)
    .first<{ label: string | null; last_seen_at: string | null; seconds_since_seen: number | null }>();
  return c.json({ device_id: deviceId, ...row });
});

// POST /relay/devices/:deviceId/commands  { command_text, kind? } — either side (phone enqueues,
// or the desktop itself for testing) can call this; the shared secret is the only access control.
// kind 'command' (default) is a spoken/typed instruction shown in the history; kind 'rpc' is a
// remote-console call (list panes, git status, approve/deny) whose command_text is a JSON request
// — those are throwaway, so rows older than an hour are pruned on each insert.
relayRoutes.post('/devices/:deviceId/commands', async (c) => {
  const deviceId = c.get('deviceId');
  const body = await c.req
    .json<{ command_text?: string; kind?: string }>()
    .catch(() => ({}) as { command_text?: string; kind?: string });
  if (!body.command_text || !body.command_text.trim()) {
    return c.json({ error: 'command_text is required' }, 400);
  }
  const kind = body.kind ?? 'command';
  if (kind !== 'command' && kind !== 'rpc') {
    return c.json({ error: "kind must be 'command' or 'rpc'" }, 400);
  }
  const id = crypto.randomUUID();
  if (kind === 'rpc') {
    await c.env.DESKTOP_RELAY_DB.prepare(
      "DELETE FROM desktop_commands WHERE device_id = ? AND kind = 'rpc' AND created_at < datetime('now', '-1 hour')",
    )
      .bind(deviceId)
      .run();
  }
  await c.env.DESKTOP_RELAY_DB.prepare(
    'INSERT INTO desktop_commands (id, device_id, command_text, kind) VALUES (?, ?, ?, ?)',
  )
    .bind(id, deviceId, body.command_text.trim(), kind)
    .run();
  const command = await c.env.DESKTOP_RELAY_DB.prepare('SELECT * FROM desktop_commands WHERE id = ?')
    .bind(id)
    .first();
  return c.json({ command });
});

// A command the desktop claimed but never finished (crash, network drop on the final write) would
// otherwise sit at 'claimed' forever. Anything claimed more than 2 minutes ago is marked failed so
// the phone shows an honest outcome; a late genuine completion still overwrites it.
async function failStaleClaims(db: D1Database, deviceId: string) {
  await db
    .prepare(
      `UPDATE desktop_commands
         SET status = 'failed',
             result = '{"result":{"error":"desktop claimed this command but never reported a result"}}',
             completed_at = datetime('now'), updated_at = datetime('now')
       WHERE device_id = ? AND status = 'claimed' AND claimed_at < datetime('now', '-2 minutes')`,
    )
    .bind(deviceId)
    .run();
}

// GET /relay/devices/:deviceId/commands?status=&kind=&limit=&order= — used by the phone (watch
// history) and the desktop agent (poll for pending work, both kinds). order=desc + limit gives the
// newest N for the history view instead of an ever-growing full dump.
relayRoutes.get('/devices/:deviceId/commands', async (c) => {
  const deviceId = c.get('deviceId');
  if (c.req.header('X-Relay-Role') === 'desktop') {
    await c.env.DESKTOP_RELAY_DB.prepare("UPDATE desktop_devices SET last_seen_at = datetime('now') WHERE id = ?")
      .bind(deviceId)
      .run();
  }
  await failStaleClaims(c.env.DESKTOP_RELAY_DB, deviceId);
  const status = c.req.query('status');
  const kind = c.req.query('kind');
  const order = c.req.query('order') === 'desc' ? 'DESC' : 'ASC';
  const limitParam = Number(c.req.query('limit'));
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(Math.floor(limitParam), 200) : 200;

  const where = ['device_id = ?'];
  const binds: unknown[] = [deviceId];
  if (status) {
    where.push('status = ?');
    binds.push(status);
  }
  if (kind) {
    where.push('kind = ?');
    binds.push(kind);
  }
  const { results } = await c.env.DESKTOP_RELAY_DB.prepare(
    `SELECT * FROM desktop_commands WHERE ${where.join(' AND ')} ORDER BY created_at ${order}, rowid ${order} LIMIT ${limit}`,
  )
    .bind(...binds)
    .all();
  return c.json({ commands: results });
});

// GET /relay/devices/:deviceId/commands/:id — the phone polls one rpc call until it completes.
relayRoutes.get('/devices/:deviceId/commands/:id', async (c) => {
  const deviceId = c.get('deviceId');
  const command = await c.env.DESKTOP_RELAY_DB.prepare(
    'SELECT * FROM desktop_commands WHERE id = ? AND device_id = ?',
  )
    .bind(c.req.param('id'), deviceId)
    .first();
  if (!command) return c.json({ error: 'no such command' }, 404);
  return c.json({ command });
});

// PATCH /relay/devices/:deviceId/commands/:id  { status, result? } — desktop agent claims then
// completes/fails a command.
relayRoutes.patch('/devices/:deviceId/commands/:id', async (c) => {
  const deviceId = c.get('deviceId');
  const id = c.req.param('id');
  const body = await c.req
    .json<{ status?: string; result?: unknown }>()
    .catch(() => ({}) as { status?: string; result?: unknown });

  const allowedStatuses = ['claimed', 'completed', 'failed'];
  if (body.status && !allowedStatuses.includes(body.status)) {
    return c.json({ error: `status must be one of ${allowedStatuses.join(', ')}` }, 400);
  }

  const sets: string[] = ['updated_at = datetime(\'now\')'];
  const values: unknown[] = [];
  if (body.status) {
    sets.push('status = ?');
    values.push(body.status);
  }
  if (body.result !== undefined) {
    sets.push('result = ?');
    values.push(JSON.stringify(body.result));
  }
  if (body.status === 'claimed') sets.push('claimed_at = datetime(\'now\')');
  if (body.status === 'completed' || body.status === 'failed') sets.push('completed_at = datetime(\'now\')');

  values.push(id, deviceId);
  const result = await c.env.DESKTOP_RELAY_DB.prepare(
    `UPDATE desktop_commands SET ${sets.join(', ')} WHERE id = ? AND device_id = ?`,
  )
    .bind(...values)
    .run();
  if (result.meta.changes === 0) return c.json({ error: 'no such command' }, 404);

  const command = await c.env.DESKTOP_RELAY_DB.prepare('SELECT * FROM desktop_commands WHERE id = ?')
    .bind(id)
    .first();
  return c.json({ command });
});

// POST /relay/devices/:deviceId/memory  { transcript }  — the authenticated desktop-side
// half of memory sync (section 5). Authenticates via the same device-secret middleware as
// every other /devices/:deviceId/* route above - deviceOwnerUserId comes from that
// middleware's own desktop_devices lookup, never from anything the desktop asserts. A
// device that was never paired to an account (deviceOwnerUserId null) cannot sync memory -
// that's what "Connect to Rivly" (routes/pairing.ts) is for.
//
// Reuses extractUserFacts/createEmptyMemory (services/ai/groq.ts) exactly as riva-live.ts's
// saveSpokenFacts already does for the voice path - same deterministic regex extraction,
// same UserMemory shape, so a fact learned on desktop or by voice merges into the one
// profiles.riva_memory row the same way either direction.
//
// Unlike saveSpokenFacts (a plain read-then-write - a real, pre-existing race, not touched
// here since it's out of this feature's scope), this uses a bounded compare-and-swap retry:
// read, compute, write conditioned on riva_memory still matching what was just read. A
// concurrent writer (the phone speaking a fact at the same moment) makes the conditional
// update affect 0 rows instead of silently clobbering it - this route re-reads and retries
// rather than losing either update.
const MEMORY_SYNC_MAX_ATTEMPTS = 3;

relayRoutes.post('/devices/:deviceId/memory', async (c) => {
  const ownerUserId = c.get('deviceOwnerUserId');
  if (!ownerUserId) {
    return c.json({ error: 'This desktop is not connected to a Rivly account yet. Use "Connect to Rivly" first.' }, 403);
  }

  const body = await c.req.json<{ transcript?: string }>().catch(() => ({}) as { transcript?: string });
  const transcript = (body.transcript || '').trim();
  if (!transcript) return c.json({ saved: false, reason: 'empty transcript' });

  for (let attempt = 0; attempt < MEMORY_SYNC_MAX_ATTEMPTS; attempt++) {
    const row = await c.env.APP_DB.prepare('SELECT riva_memory FROM profiles WHERE user_id = ?').bind(ownerUserId).first<{ riva_memory: string }>();
    const beforeJson = row?.riva_memory ?? JSON.stringify(createEmptyMemory());
    const parsed = row?.riva_memory ? JSON.parse(row.riva_memory) : null;
    const before: UserMemory = parsed && typeof parsed === 'object' ? parsed : createEmptyMemory();
    const after = extractUserFacts(before, transcript);
    const afterJson = JSON.stringify(after);

    if (afterJson === JSON.stringify(before)) {
      return c.json({ saved: false, reason: 'nothing new extracted' });
    }

    let result;
    try {
      result = await c.env.APP_DB.prepare('UPDATE profiles SET riva_memory = ? WHERE user_id = ? AND riva_memory = ?')
        .bind(afterJson, ownerUserId, beforeJson)
        .run();
    } catch (error) {
      console.error('[Relay] memory sync update error:', error);
      return c.json({ saved: false, reason: 'storage error' }, 500);
    }
    if (result.meta.changes > 0) {
      // A write that matched zero rows is not a successful save - only
      // changes > 0 means the CAS condition held and the row actually changed.
      return c.json({ saved: true });
    }
    // Someone else wrote riva_memory between our read and write - retry with a fresh read.
  }

  return c.json({ saved: false, reason: 'too many concurrent writers, try again' }, 409);
});

// ───────────────────────────────────────────────────────────────────────────
// Family-care escalation sweep (G01-G12 / O02 restart-safe scheduler) — device-facing half.
// family.ts's /occurrences and /occurrences/:occId/escalate-check are real but only reachable
// via the global Better Auth session middleware (authMiddleware, c.get('userId')), which a
// background desktop process never has. This route reuses the exact same device-secret auth as
// /devices/:deviceId/memory above (deviceOwnerUserId resolved from desktop_devices, never from
// anything the caller asserts) so Nova's scheduler.py can call ONE endpoint on an interval
// instead of needing a user session or needing to track every reminder/occurrence id itself.
// It performs the same two operations family.ts's per-id endpoints do, just batched across all
// of this owner's reminders/occurrences: create any occurrence that's newly due today, then run
// the identical dedup+consent escalation check (UNIQUE(occurrence_id) is still what prevents a
// double escalation — this doesn't bypass that, it just triggers the same insert attempt).
// ───────────────────────────────────────────────────────────────────────────

interface SweepReminderRow {
  id: string;
  schedule_time: string;
  schedule_days: string;
  timezone: string;
}

function zonedParts(tz: string, date: Date) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'long',
  });
  const parts = Object.fromEntries(dtf.formatToParts(date).map((p) => [p.type, p.value])) as Record<string, string>;
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute),
    weekday: parts.weekday.toLowerCase(),
  };
}

// Converts a wall-clock date/time *as read inside `tz`* to the UTC instant it represents, via
// a double-pass offset probe (correct across DST since it samples the offset near the target
// instant itself, not just "now").
function zonedWallTimeToUtcMs(tz: string, year: number, month: number, day: number, hour: number, minute: number): number {
  const asIfUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  const probeInTz = zonedParts(tz, new Date(asIfUtc));
  const probeAsIfUtc = Date.UTC(probeInTz.year, probeInTz.month - 1, probeInTz.day, probeInTz.hour, probeInTz.minute, 0);
  const offset = probeAsIfUtc - asIfUtc; // tz wall clock minus UTC wall clock, at that instant
  return asIfUtc - offset;
}

relayRoutes.post('/devices/:deviceId/family/sweep', async (c) => {
  const ownerUserId = c.get('deviceOwnerUserId');
  if (!ownerUserId) {
    return c.json({ error: 'This desktop is not connected to a Rivly account yet. Use "Connect to Rivly" first.' }, 403);
  }

  const now = new Date();
  const { results: reminders } = await c.env.APP_DB.prepare(
    'SELECT id, schedule_time, schedule_days, timezone FROM medicine_reminders WHERE owner_user_id = ? AND active = 1'
  ).bind(ownerUserId).all<SweepReminderRow>();

  let occurrencesCreated = 0;
  for (const reminder of reminders) {
    const [schedH, schedM] = (reminder.schedule_time || '').split(':').map((n) => parseInt(n, 10));
    if (Number.isNaN(schedH) || Number.isNaN(schedM)) continue; // unparseable schedule: never fires, same stance as Nova's own scheduler.py
    const tz = reminder.timezone || 'UTC';
    let days: string[] = [];
    try { days = JSON.parse(reminder.schedule_days || '[]'); } catch { days = []; }
    const nowInTz = zonedParts(tz, now);
    if (days.length && !days.map((d) => d.toLowerCase()).includes(nowInTz.weekday)) continue;
    const scheduledMs = zonedWallTimeToUtcMs(tz, nowInTz.year, nowInTz.month, nowInTz.day, schedH, schedM);
    if (scheduledMs > now.getTime()) continue; // today's dose time hasn't arrived yet in this reminder's own timezone

    // Idempotent via the table's UNIQUE(reminder_id, scheduled_for) — a sweep that runs every
    // few minutes only actually inserts once per reminder per day, same "fire once, not every
    // tick" guarantee scheduler.py's catch-up policy gives on the Nova side.
    const result = await c.env.APP_DB.prepare(
      'INSERT OR IGNORE INTO medicine_occurrences (id, reminder_id, scheduled_for, created_at) VALUES (?, ?, ?, ?)'
    ).bind(crypto.randomUUID(), reminder.id, new Date(scheduledMs).toISOString(), now.toISOString()).run();
    if (result.meta.changes) occurrencesCreated++;
  }

  const { results: dueEscalations } = await c.env.APP_DB.prepare(
    `SELECT o.id as occurrence_id, o.scheduled_for, r.escalate_after_minutes, r.escalation_contact_id
       FROM medicine_occurrences o JOIN medicine_reminders r ON r.id = o.reminder_id
       WHERE r.owner_user_id = ? AND o.status = 'pending'
         AND r.escalate_after_minutes IS NOT NULL AND r.escalation_contact_id IS NOT NULL`
  ).bind(ownerUserId).all<{ occurrence_id: string; scheduled_for: string; escalate_after_minutes: number; escalation_contact_id: string }>();

  let escalationsCreated = 0;
  for (const row of dueEscalations) {
    const dueAt = new Date(row.scheduled_for).getTime() + row.escalate_after_minutes * 60_000;
    if (now.getTime() < dueAt) continue;
    const contact = await c.env.APP_DB.prepare('SELECT status FROM family_members WHERE id = ? AND owner_user_id = ?')
      .bind(row.escalation_contact_id, ownerUserId).first<{ status: string }>();
    if (!contact || contact.status !== 'accepted') continue;
    try {
      await c.env.APP_DB.prepare(
        'INSERT INTO medicine_escalations (id, occurrence_id, contact_family_member_id, created_at) VALUES (?, ?, ?, ?)'
      ).bind(crypto.randomUUID(), row.occurrence_id, row.escalation_contact_id, now.toISOString()).run();
      escalationsCreated++;
    } catch {
      // UNIQUE(occurrence_id) violation — already escalated by a previous sweep or the manual
      // per-occurrence endpoint. Deduped, not an error (identical stance to escalate-check above).
    }
  }

  return c.json({ occurrences_created: occurrencesCreated, escalations_created: escalationsCreated });
});

// ───────────────────────────────────────────────────────────────────────────
// Browser-assisted pairing — desktop-facing half. The browser-facing approval
// endpoints (which need a verified Better Auth identity) live in routes/pairing.ts,
// mounted under /api/pair so they inherit the global authMiddleware; these two
// stay unauthenticated like /devices/register, since the desktop has no Supabase
// session. See 0002_device_pairing.sql for the schema and the accepted trust
// model (codes/poll tokens are bearer secrets, not constant-time compared -
// same documented acceptance as /devices/register above).
// ───────────────────────────────────────────────────────────────────────────

const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L - typed by hand
function randomPairingCode(length = 8): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => PAIRING_CODE_ALPHABET[b % PAIRING_CODE_ALPHABET.length]).join('');
}

// POST /relay/pair/start  { device_id }  — the desktop must already be registered
// (POST /devices/register) before pairing. Generates a short human-typeable code for
// the browser page and a separate long poll_token for the desktop's own polling, 10
// minute TTL. Returns both in plaintext once; only their hashes are ever stored.
relayRoutes.post('/pair/start', async (c) => {
  const body = await c.req.json<{ device_id?: string }>().catch(() => ({}) as { device_id?: string });
  const deviceId = body.device_id;
  if (!deviceId) return c.json({ error: 'device_id required' }, 400);

  const device = await c.env.DESKTOP_RELAY_DB.prepare('SELECT id FROM desktop_devices WHERE id = ?')
    .bind(deviceId)
    .first();
  if (!device) return c.json({ error: 'unknown device - register it first' }, 404);

  const code = randomPairingCode();
  const pollToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
  const codeHash = await sha256Hex(code);
  const pollTokenHash = await sha256Hex(pollToken);
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  await c.env.DESKTOP_RELAY_DB.prepare(
    'INSERT INTO device_pairings (id, device_id, code_hash, poll_token_hash, status, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(id, deviceId, codeHash, pollTokenHash, 'pending', expiresAt)
    .run();

  const frontend = (c.env.FRONTEND_URL || 'https://rivly.in').replace(/\/$/, '');
  return c.json({ code, poll_token: pollToken, expires_at: expiresAt, approve_url: `${frontend}/pair?code=${code}` });
});

// GET /relay/pair/poll?poll_token=...  — the desktop polls this (no auth beyond the
// poll_token itself) until status flips to 'approved'. Never returns a secret - the
// desktop already holds its own device secret from /devices/register; this just tells
// it when it's safe to start using it.
relayRoutes.get('/pair/poll', async (c) => {
  const pollToken = c.req.query('poll_token');
  if (!pollToken) return c.json({ error: 'poll_token required' }, 400);

  const pollTokenHash = await sha256Hex(pollToken);
  const row = await c.env.DESKTOP_RELAY_DB.prepare(
    'SELECT status, expires_at FROM device_pairings WHERE poll_token_hash = ?',
  )
    .bind(pollTokenHash)
    .first<{ status: string; expires_at: string }>();

  if (!row) return c.json({ status: 'unknown' }, 404);
  if (row.status === 'pending' && new Date(row.expires_at).getTime() < Date.now()) {
    return c.json({ status: 'expired' });
  }
  return c.json({ status: row.status });
});

export default relayRoutes;
