import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { Variables } from '../types';
import accountRoutes, { type ExportCounts } from './account';

interface ExportBundle {
  bundle_version: number;
  profile: { name: string; riva_memory: Record<string, unknown> } | null;
  tasks: Array<Record<string, unknown>>;
  counts: ExportCounts;
}

interface ImportResult {
  verified: boolean;
  counts: ExportCounts;
}

/**
 * Purpose-built in-memory D1 stand-in for exactly the SQL shapes account.ts issues (same
 * pragmatic approach as family.test.ts's fake, scoped to this route file's own queries):
 * SELECT [cols|*] FROM table WHERE col = ? [AND col IS NULL] [ORDER BY col], an IN (...) clause,
 * INSERT INTO table (cols) VALUES (?,...), and UPDATE table SET col=?,... WHERE col = ?.
 */
type Row = Record<string, unknown>;

function createFakeD1(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = seed;

  function parseEqWhere(whereStr: string, params: unknown[], pi: { i: number }) {
    const conds = whereStr.split(/\s+AND\s+/i);
    const preds = conds.map((cond) => {
      let m: RegExpExecArray | null;
      if ((m = /^(\w+)\s*=\s*\?$/.exec(cond.trim()))) {
        const col = m[1];
        const val = params[pi.i++];
        return (row: Row) => row[col] === val;
      }
      if ((m = /^(\w+)\s+IS\s+NULL$/i.exec(cond.trim()))) {
        const col = m[1];
        return (row: Row) => row[col] === null || row[col] === undefined;
      }
      if ((m = /^(\w+)\s+IN\s*\(([^)]+)\)$/i.exec(cond.trim()))) {
        const col = m[1];
        const n = m[2].split(',').length;
        const vals = params.slice(pi.i, pi.i + n);
        pi.i += n;
        return (row: Row) => vals.includes(row[col]);
      }
      throw new Error(`fakeD1: unhandled WHERE condition: ${cond}`);
    });
    return (row: Row) => preds.every((p) => p(row));
  }

  function runInsert(sql: string, params: unknown[]) {
    const m = /INSERT INTO (\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i.exec(sql);
    if (!m) throw new Error(`fakeD1: unparsable INSERT: ${sql}`);
    const table = m[1];
    const cols = m[2].split(',').map((s) => s.trim());
    const row: Row = {};
    let pi = 0;
    for (const col of cols) {
      row[col] = params[pi++];
    }
    (tables[table] ??= []).push(row);
    return 1;
  }

  function runUpdate(sql: string, params: unknown[]) {
    const m = /UPDATE (\w+)\s+SET\s+([\s\S]+?)\s+WHERE\s+([\s\S]+)$/i.exec(sql);
    if (!m) throw new Error(`fakeD1: unparsable UPDATE: ${sql}`);
    const table = m[1];
    const pi = { i: 0 };
    const setters = m[2].split(',').map((assign) => {
      const am = /^\s*(\w+)\s*=\s*\?\s*$/.exec(assign);
      if (!am) throw new Error(`fakeD1: unparsable SET: ${assign}`);
      const col = am[1];
      return (row: Row) => {
        row[col] = params[pi.i++];
      };
    });
    const predicate = parseEqWhere(m[3].trim(), params, pi);
    let changes = 0;
    for (const row of tables[table] ?? []) {
      if (predicate(row)) {
        setters.forEach((s) => s(row));
        changes++;
      }
    }
    return changes;
  }

  function runSelect(sql: string, params: unknown[]): Row[] {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    const stripped = normalized.replace(/\s+ORDER BY[\s\S]*$/i, '');
    const sm = /^SELECT ([\s\S]+?) FROM (\w+)/i.exec(stripped);
    if (!sm) throw new Error(`fakeD1: unparsable SELECT: ${sql}`);
    const colsStr = sm[1].trim();
    const table = sm[2];
    const wm = /WHERE ([\s\S]+)$/i.exec(stripped);
    const pi = { i: 0 };
    const predicate = wm ? parseEqWhere(wm[1].trim(), params, pi) : () => true;
    const rows = (tables[table] ?? []).filter(predicate).map((r) => ({ ...r }));
    if (colsStr === '*') return rows;
    const cols = colsStr.split(',').map((c) => c.trim());
    return rows.map((r) => {
      const projected: Row = {};
      for (const c of cols) projected[c] = r[c];
      return projected;
    });
  }

  return {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return {
            async first<T>(): Promise<T | null> {
              const rows = runSelect(sql, params);
              return (rows[0] as T) ?? null;
            },
            async all<T>() {
              return { results: runSelect(sql, params) as T[], success: true, meta: {} };
            },
            async run() {
              const changes = /^\s*INSERT/i.test(sql) ? runInsert(sql, params) : runUpdate(sql, params);
              return { success: true, meta: { changes, last_row_id: 0 } };
            },
          };
        },
      };
    },
    _tables: tables,
  };
}

function buildApp(db: ReturnType<typeof createFakeD1>, userId: string) {
  const app = new Hono<{ Bindings: { APP_DB: D1Database }; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('userId', userId);
    await next();
  });
  app.route('/account', accountRoutes);
  return { app, env: { APP_DB: db } };
}

describe('account export/import', () => {
  let db: ReturnType<typeof createFakeD1>;
  const userId = 'user-1';
  const otherUserId = 'user-2';

  beforeEach(() => {
    db = createFakeD1({
      profiles: [
        { id: 'p1', user_id: userId, name: 'Alice', avatar_url: null, credits_balance: 42, subscription_tier: 'pro', riva_memory: '{"likes":"tea"}' },
        { id: 'p2', user_id: otherUserId, name: 'Bob', avatar_url: null, credits_balance: 999, subscription_tier: 'free', riva_memory: '{}' },
      ],
      tasks: [
        { id: 't1', user_id: userId, title: 'Write report', description: null, status: 'open', priority: 'high', due_date: '2026-12-20', estimated_duration: null, actual_duration: null, tags: '[]', linked_block_id: null, tag: null, reminder: null, created_at: '2026-12-01', updated_at: '2026-12-01', deleted_at: null },
        { id: 't2', user_id: otherUserId, title: 'Not mine', description: null, status: 'open', priority: 'low', due_date: null, estimated_duration: null, actual_duration: null, tags: '[]', linked_block_id: null, tag: null, reminder: null, created_at: '2026-12-01', updated_at: '2026-12-01', deleted_at: null },
      ],
      events: [],
      focus_sessions: [],
      credit_transactions: [
        { id: 'c1', user_id: userId, transaction_type: 'debit', credits_used: 5, cost_inr: 1, feature_used: 'chat', model_used: 'x', idempotency_key: 'k1', status: 'settled', result_text: null, settled_at: '2026-12-01', created_at: '2026-12-01' },
      ],
      family_members: [
        { id: 'fm1', owner_user_id: userId, name: 'Mom', relationship: 'mother', email: null, whatsapp_chat_name: null, language: 'en', status: 'accepted', invite_token: 'SECRET-TOKEN', invited_at: '2026-01-01', accepted_at: '2026-01-02', revoked_at: null, share_status: 1, share_journal: 0, share_memory: 0, created_at: '2026-01-01', updated_at: '2026-01-01' },
      ],
      medicine_reminders: [
        { id: 'mr1', owner_user_id: userId, family_member_id: 'fm1', label: 'Aspirin', dosage_instructions: '1 pill', schedule_time: '08:00', schedule_days: '["mon"]', timezone: 'UTC', escalate_after_minutes: 30, escalation_contact_id: 'fm1', active: 1, created_at: '2026-01-01', updated_at: '2026-01-01' },
      ],
      medicine_occurrences: [
        { id: 'mo1', reminder_id: 'mr1', scheduled_for: '2026-12-16T08:00:00Z', status: 'confirmed', acknowledgement_text: 'took it', confirmed_at: '2026-12-16T08:05:00Z', delivery_failed_at: null, created_at: '2026-12-16T08:00:00Z' },
      ],
    });
  });

  it('exports only the authenticated user\'s own rows, with secrets excluded', async () => {
    const { app, env } = buildApp(db, userId);
    const res = await app.request('/account/export', {}, env);
    expect(res.status).toBe(200);
    const bundle = (await res.json()) as ExportBundle;

    expect(bundle.bundle_version).toBe(1);
    expect(bundle.profile.name).toBe('Alice');
    expect(bundle.profile.riva_memory).toEqual({ likes: 'tea' });
    expect(bundle.tasks).toHaveLength(1);
    expect(bundle.tasks[0].title).toBe('Write report');
    // Never the other user's row, under any key.
    expect(JSON.stringify(bundle)).not.toContain('Not mine');
    expect(JSON.stringify(bundle)).not.toContain('Bob');
    // Never the family invite bearer secret.
    expect(JSON.stringify(bundle)).not.toContain('SECRET-TOKEN');

    expect(bundle.counts).toEqual({
      tasks: 1, events: 0, focus_sessions: 0, credit_transactions: 1,
      family_members: 1, medicine_reminders: 1, medicine_occurrences: 1,
    });
  });

  it('round-trips export -> import into a fresh account with matching counts and remapped ids', async () => {
    const { app, env } = buildApp(db, userId);
    const exportRes = await app.request('/account/export', {}, env);
    const bundle = (await exportRes.json()) as ExportBundle;

    // Fresh account: empty tables, different user id.
    const freshDb = createFakeD1({ profiles: [], tasks: [], events: [], focus_sessions: [], credit_transactions: [], family_members: [], medicine_reminders: [], medicine_occurrences: [] });
    const freshUserId = 'user-fresh';
    const { app: freshApp, env: freshEnv } = buildApp(freshDb, freshUserId);

    const importRes = await freshApp.request('/account/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bundle }),
    }, freshEnv);
    expect(importRes.status).toBe(200);
    const result = (await importRes.json()) as ImportResult;

    expect(result.verified).toBe(true);
    expect(result.counts).toEqual(bundle.counts);

    // Rows land under the NEW account's user id, not whatever was in the bundle.
    const importedTasks = freshDb._tables.tasks;
    expect(importedTasks).toHaveLength(1);
    expect(importedTasks[0].user_id).toBe(freshUserId);
    expect(importedTasks[0].id).not.toBe('t1'); // fresh id, not reused across accounts

    const importedMembers = freshDb._tables.family_members;
    expect(importedMembers[0].owner_user_id).toBe(freshUserId);
    expect(importedMembers[0].invite_token).not.toBe('SECRET-TOKEN'); // never carried the real secret

    // Foreign keys inside the bundle were remapped to the new ids, not left pointing at the old ones.
    const importedReminder = freshDb._tables.medicine_reminders[0];
    expect(importedReminder.family_member_id).toBe(importedMembers[0].id);
    expect(importedReminder.escalation_contact_id).toBe(importedMembers[0].id);
    const importedOcc = freshDb._tables.medicine_occurrences[0];
    expect(importedOcc.reminder_id).toBe(importedReminder.id);

    // Re-exporting the fresh account reconciles back to the same counts (A11's "restore test").
    const reExportRes = await freshApp.request('/account/export', {}, freshEnv);
    const reExported = (await reExportRes.json()) as ExportBundle;
    expect(reExported.counts).toEqual(bundle.counts);
  });

  it('rejects an unsupported bundle_version', async () => {
    const { app, env } = buildApp(db, userId);
    const res = await app.request('/account/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bundle: { bundle_version: 999 } }),
    }, env);
    expect(res.status).toBe(400);
  });
});
