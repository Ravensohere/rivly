import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { Variables } from '../types';
import familyRoutes from './family';

/**
 * Generic in-memory D1 stand-in, built for family.ts's own query shapes (same pragmatic
 * approach as routes/__testutils__/fakeD1.ts, generalized instead of per-query-hardcoded
 * since this route file has many more distinct statements). Parses real INSERT/UPDATE/
 * SELECT text against a small per-table schema (defaults + unique keys) rather than
 * special-casing every string, so it actually exercises the SQL the route handlers send,
 * not a re-description of it. The two multi-table JOIN queries (escalate-check, overview)
 * are matched by a distinguishing substring and computed directly against the same
 * underlying tables - still real joins of the same data, just without a SQL join parser.
 */
type Row = Record<string, unknown>;

const DEFAULTS: Record<string, Row> = {
  family_members: {
    relationship: null, email: null, whatsapp_chat_name: null,
    accepted_at: null, revoked_at: null, share_status: 1, share_journal: 0, share_memory: 0,
  },
  medicine_reminders: {
    family_member_id: null, schedule_days: '[]', timezone: 'UTC',
    escalate_after_minutes: null, escalation_contact_id: null, active: 1,
  },
  medicine_occurrences: { status: 'pending', acknowledgement_text: null, confirmed_at: null, delivery_failed_at: null },
  medicine_escalations: { status: 'pending', sent_at: null, cancelled_at: null },
  user_preferences: { tier: 'free' },
};

const UNIQUE_KEYS: Record<string, string[][]> = {
  family_members: [['invite_token']],
  medicine_occurrences: [['reminder_id', 'scheduled_for']],
  medicine_escalations: [['occurrence_id']],
};

function createFakeD1() {
  const tables: Record<string, Row[]> = {
    family_members: [], medicine_reminders: [], medicine_occurrences: [], medicine_escalations: [], user_preferences: [],
  };

  function parseWhere(whereStr: string, params: unknown[], pi: { i: number }) {
    const conds = whereStr.split(/\s+AND\s+/i);
    const preds = conds.map((cond) => {
      let m: RegExpExecArray | null;
      if ((m = /^([\w.]+)\s*(!=|=)\s*\?$/.exec(cond.trim()))) {
        const col = m[1].split('.').pop() as string;
        const op = m[2];
        const val = params[pi.i++];
        return (row: Row) => (op === '=' ? row[col] === val : row[col] !== val);
      }
      if ((m = /^([\w.]+)\s*(!=|=)\s*'([^']*)'$/.exec(cond.trim()))) {
        const col = m[1].split('.').pop() as string;
        const op = m[2];
        const val = m[3];
        return (row: Row) => (op === '=' ? row[col] === val : row[col] !== val);
      }
      if ((m = /^([\w.]+)\s+IS\s+NOT\s+NULL$/i.exec(cond.trim()))) {
        const col = m[1].split('.').pop() as string;
        return (row: Row) => row[col] !== null && row[col] !== undefined;
      }
      if ((m = /^([\w.]+)\s+IS\s+NULL$/i.exec(cond.trim()))) {
        const col = m[1].split('.').pop() as string;
        return (row: Row) => row[col] === null || row[col] === undefined;
      }
      throw new Error(`fakeD1: unhandled WHERE condition: ${cond}`);
    });
    return (row: Row) => preds.every((p) => p(row));
  }

  function checkUnique(table: string, row: Row) {
    for (const keyCols of UNIQUE_KEYS[table] ?? []) {
      const conflict = tables[table].some((r) => keyCols.every((k) => r[k] === row[k]));
      if (conflict) throw new Error(`UNIQUE constraint failed: ${table}.${keyCols.join(',')}`);
    }
  }

  function runInsert(sql: string, params: unknown[]): number {
    const m = /INSERT INTO (\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i.exec(sql);
    if (!m) throw new Error(`fakeD1: unparsable INSERT: ${sql}`);
    const table = m[1];
    const cols = m[2].split(',').map((s) => s.trim());
    const valTokens = m[3].split(',').map((s) => s.trim());
    let pi = 0;
    const row: Row = { ...(DEFAULTS[table] ?? {}) };
    cols.forEach((col, idx) => {
      const tok = valTokens[idx];
      row[col] = tok === '?' ? params[pi++] : tok.replace(/^'(.*)'$/, '$1');
    });
    checkUnique(table, row);
    tables[table].push(row);
    return 1;
  }

  function runUpdate(sql: string, params: unknown[]): number {
    const m = /UPDATE (\w+)\s+SET\s+([\s\S]+?)\s+WHERE\s+([\s\S]+)$/i.exec(sql);
    if (!m) throw new Error(`fakeD1: unparsable UPDATE: ${sql}`);
    const table = m[1];
    const pi = { i: 0 };
    const setters = m[2].split(',').map((assign) => {
      const am = /^\s*(\w+)\s*=\s*(.+?)\s*$/.exec(assign);
      if (!am) throw new Error(`fakeD1: unparsable SET: ${assign}`);
      const col = am[1];
      const rhs = am[2].trim();
      if (rhs === '?') {
        const val = params[pi.i++];
        return (row: Row) => { row[col] = val; };
      }
      const lit = /^'([^']*)'$/.exec(rhs);
      if (lit) return (row: Row) => { row[col] = lit[1]; };
      throw new Error(`fakeD1: unhandled SET rhs: ${rhs}`);
    });
    const predicate = parseWhere(m[3].trim(), params, pi);
    let changes = 0;
    for (const row of tables[table]) {
      if (predicate(row)) { setters.forEach((s) => s(row)); changes++; }
    }
    return changes;
  }

  function runSelect(sql: string, params: unknown[]): Row[] {
    const normalized = sql.replace(/\s+/g, ' ').trim();

    // The two JOIN queries family.ts issues, computed directly against the tables.
    if (normalized.includes('FROM medicine_occurrences o JOIN medicine_reminders r')) {
      const occId = params[0];
      const occ = tables.medicine_occurrences.find((o) => o.id === occId);
      if (!occ) return [];
      const rem = tables.medicine_reminders.find((r) => r.id === occ.reminder_id);
      if (!rem) return [];
      return [{ ...occ, owner_user_id: rem.owner_user_id, escalate_after_minutes: rem.escalate_after_minutes, escalation_contact_id: rem.escalation_contact_id }];
    }
    if (normalized.includes('FROM medicine_reminders r') && normalized.includes('LEFT JOIN family_members m')) {
      const ownerId = params[0];
      const rows: Row[] = [];
      for (const r of tables.medicine_reminders.filter((r) => r.owner_user_id === ownerId)) {
        const member = tables.family_members.find((fm) => fm.id === r.family_member_id);
        const occs = tables.medicine_occurrences.filter((o) => o.reminder_id === r.id);
        const base = { reminder_id: r.id, label: r.label, family_member_id: r.family_member_id, family_member_name: member?.name ?? null };
        if (occs.length === 0) {
          rows.push({ ...base, occurrence_id: null, scheduled_for: null, status: null, confirmed_at: null });
        } else {
          for (const o of occs) rows.push({ ...base, occurrence_id: o.id, scheduled_for: o.scheduled_for, status: o.status, confirmed_at: o.confirmed_at });
        }
      }
      return rows;
    }

    const stripped = normalized.replace(/\s+ORDER BY[\s\S]*$/i, '');
    const fm = /FROM (\w+)/i.exec(stripped);
    if (!fm) throw new Error(`fakeD1: unparsable SELECT: ${sql}`);
    const table = fm[1];
    const wm = /WHERE ([\s\S]+)$/i.exec(stripped);
    const pi = { i: 0 };
    const predicate = wm ? parseWhere(wm[1].trim(), params, pi) : () => true;
    return tables[table].filter(predicate).map((r) => ({ ...r }));
  }

  return {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return {
            async first<T>(): Promise<T | null> {
              if (/^\s*INSERT/i.test(sql) || /^\s*UPDATE/i.test(sql)) throw new Error('fakeD1: first() on a write statement');
              const rows = runSelect(sql, params);
              return (rows[0] as T) ?? null;
            },
            async all<T>() {
              const rows = runSelect(sql, params);
              return { results: rows as T[], success: true, meta: {} };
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

function appAsUser(userId: string, db: ReturnType<typeof createFakeD1>) {
  const app = new Hono<{ Variables: Variables }>();
  app.use('*', async (c, next) => { c.set('userId', userId); await next(); });
  app.route('/api/family', familyRoutes);
  return (path: string, init: RequestInit) => app.request(path, init, { APP_DB: db } as any);
}

describe('family-care (G01-G06): invite -> accept -> reminder -> per-occurrence ack', () => {
  let db: ReturnType<typeof createFakeD1>;
  let request: ReturnType<typeof appAsUser>;

  beforeEach(() => {
    db = createFakeD1();
    request = appAsUser('user-alice', db);
  });

  it('invites a family member with no access until accepted (G01/G02)', async () => {
    const res = await request('/api/family/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Mom', relationship: 'mother' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.member.status).toBe('invited');
    // G12: journal/memory are never shared by default, only reminder status.
    expect(body.member.share_journal).toBe(false);
    expect(body.member.share_memory).toBe(false);
    expect(body.member.share_status).toBe(true);
    expect(typeof body.invite_token).toBe('string');
    // The invite token itself is never echoed back from a list fetch.
    const list = await request('/api/family/members', { method: 'GET' });
    const listBody = await list.json() as any;
    expect(listBody.members[0].invite_token).toBeUndefined();
  });

  it('rejects acceptance with the wrong token, accepts with the right one (G02)', async () => {
    const created = await (await request('/api/family/members', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Dad' }),
    })).json() as any;
    const memberId = created.member.id;

    const wrong = await request(`/api/family/members/${memberId}/accept`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'nope' }),
    });
    expect(wrong.status).toBe(403);

    const right = await request(`/api/family/members/${memberId}/accept`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: created.invite_token }),
    });
    expect(right.status).toBe(200);
    expect((await right.json() as any).member.status).toBe('accepted');
  });

  it('full flow: invite, accept, create a reminder, ack one of two occurrences - only that one is confirmed (G03-G06)', async () => {
    const invited = await (await request('/api/family/members', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Mom', relationship: 'mother', language: 'hi' }),
    })).json() as any;
    const memberId = invited.member.id;

    const accepted = await request(`/api/family/members/${memberId}/accept`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: invited.invite_token }),
    });
    expect(accepted.status).toBe(200);

    const reminderRes = await request('/api/family/reminders', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        family_member_id: memberId,
        label: 'Blood pressure tablet',
        dosage_instructions: 'Exactly 1 tablet after breakfast, as prescribed by Dr. Rao',
        schedule_time: '08:00',
      }),
    });
    expect(reminderRes.status).toBe(200);
    const reminder = (await reminderRes.json() as any).reminder;
    // G03: the exact text supplied by the user, untouched.
    expect(reminder.dosage_instructions).toBe('Exactly 1 tablet after breakfast, as prescribed by Dr. Rao');

    const occ1Res = await request(`/api/family/reminders/${reminder.id}/occurrences`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scheduled_for: '2026-12-16T08:00:00.000Z' }),
    });
    const occ1 = (await occ1Res.json() as any).occurrence;
    const occ2Res = await request(`/api/family/reminders/${reminder.id}/occurrences`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scheduled_for: '2026-12-17T08:00:00.000Z' }),
    });
    const occ2 = (await occ2Res.json() as any).occurrence;
    expect(occ1.id).not.toBe(occ2.id);
    expect(occ1.status).toBe('pending');
    expect(occ2.status).toBe('pending');

    // G04: acknowledge occ1 specifically by id - a generic "yes" is not proof for every
    // medicine, so the ack call must name the exact occurrence.
    const ackRes = await request(`/api/family/reminders/${reminder.id}/occurrences/${occ1.id}/ack`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acknowledgement_text: 'took it' }),
    });
    expect(ackRes.status).toBe(200);
    expect((await ackRes.json() as any).occurrence.status).toBe('confirmed');

    // G06: the overview must show occ1 confirmed and occ2 still pending (unconfirmed) -
    // never both confirmed just because one ack happened on the same reminder.
    const overviewRes = await request('/api/family/overview', { method: 'GET' });
    const overview = (await overviewRes.json() as any).overview as any[];
    const row1 = overview.find((r) => r.occurrence_id === occ1.id);
    const row2 = overview.find((r) => r.occurrence_id === occ2.id);
    expect(row1.status).toBe('confirmed');
    expect(row2.status).toBe('pending');
  });

  it('G05: escalation is deduplicated per occurrence and cancelled on ack', async () => {
    const owner = await (await request('/api/family/members', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Son' }),
    })).json() as any;
    await request(`/api/family/members/${owner.member.id}/accept`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: owner.invite_token }),
    });

    const reminderRes = await request('/api/family/reminders', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: 'Insulin', dosage_instructions: '10 units', schedule_time: '20:00',
        escalate_after_minutes: 30, escalation_contact_id: owner.member.id,
      }),
    });
    const reminder = (await reminderRes.json() as any).reminder;

    const pastScheduledFor = new Date(Date.now() - 60 * 60_000).toISOString(); // 1 hour ago
    const occRes = await request(`/api/family/reminders/${reminder.id}/occurrences`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scheduled_for: pastScheduledFor }),
    });
    const occ = (await occRes.json() as any).occurrence;

    const escalate1 = await request(`/api/family/occurrences/${occ.id}/escalate-check`, { method: 'POST' });
    expect((await escalate1.json() as any).escalated).toBe(true);

    // Dedup: a second check on the same occurrence does not create a second escalation.
    const escalate2 = await request(`/api/family/occurrences/${occ.id}/escalate-check`, { method: 'POST' });
    const escalate2Body = await escalate2.json() as any;
    expect(escalate2Body.escalated).toBe(false);
    expect(db._tables.medicine_escalations.length).toBe(1);

    // Ack cancels the still-pending escalation.
    await request(`/api/family/reminders/${reminder.id}/occurrences/${occ.id}/ack`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
    });
    expect(db._tables.medicine_escalations[0].status).toBe('cancelled');
  });

  it('G10: blocks inviting beyond the plan limit (default free tier = 1)', async () => {
    const first = await request('/api/family/members', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Mom' }),
    });
    expect(first.status).toBe(200);

    const second = await request('/api/family/members', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Dad' }),
    });
    expect(second.status).toBe(403);

    const entitlements = await (await request('/api/family/entitlements', { method: 'GET' })).json() as any;
    expect(entitlements).toMatchObject({ tier: 'free', limit: 1, used: 1, remaining: 0 });
  });
});
