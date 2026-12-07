import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { Variables } from '../types';
import relayRoutes from './relay';
import { createFakeD1 } from './__testutils__/fakeD1';

/** Minimal fake for APP_DB.profiles, covering only the CAS statement relay.ts issues. */
function fakeAppDb(initialRivaMemory: string | null) {
  const profiles = new Map<string, string | null>([['user-alice', initialRivaMemory]]);
  return {
    prepare(sql: string) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      return {
        bind(...params: unknown[]) {
          return {
            async first<T>(): Promise<T | null> {
              if (normalized.startsWith('SELECT riva_memory FROM profiles WHERE user_id')) {
                const userId = params[0] as string;
                if (!profiles.has(userId)) return null;
                return { riva_memory: profiles.get(userId) } as T;
              }
              throw new Error(`fakeAppDb: unhandled first(): ${normalized}`);
            },
            async run() {
              if (normalized.startsWith('UPDATE profiles SET riva_memory = ? WHERE user_id = ? AND riva_memory = ?')) {
                const [newVal, userId, expected] = params as [string, string, string];
                const current = profiles.get(userId) ?? null;
                if (current === expected) {
                  profiles.set(userId, newVal);
                  return { success: true, meta: { changes: 1 } };
                }
                return { success: true, meta: { changes: 0 } };
              }
              throw new Error(`fakeAppDb: unhandled run(): ${normalized}`);
            },
          };
        },
      };
    },
    _profiles: profiles,
  };
}

function appFor(relayDb: ReturnType<typeof createFakeD1>, appDb: ReturnType<typeof fakeAppDb>) {
  const h = new Hono<{ Variables: Variables & { deviceId: string } }>();
  h.route('/relay', relayRoutes);
  return (path: string, init: RequestInit) =>
    h.request(path, init, { DESKTOP_RELAY_DB: relayDb, APP_DB: appDb } as any);
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('POST /relay/devices/:deviceId/memory', () => {
  let relayDb: ReturnType<typeof createFakeD1>;
  let secret: string;

  beforeEach(async () => {
    relayDb = createFakeD1();
    secret = 'z'.repeat(32);
    relayDb._tables.devices.push({ id: 'dev-1', secret_hash: await sha256Hex(secret), label: null, user_id: null, revoked_at: null });
  });

  function post(appDb: ReturnType<typeof fakeAppDb>, body: unknown) {
    const request = appFor(relayDb, appDb);
    return request('/relay/devices/dev-1/memory', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  it('refuses to sync for a device never connected to a Rivly account', async () => {
    const res = await post(fakeAppDb(null), { transcript: 'I wake up at 6am' });
    expect(res.status).toBe(403);
  });

  it('saves a new fact for the paired account, scoped only to that user', async () => {
    relayDb._tables.devices[0].user_id = 'user-alice';
    // A real profile row's riva_memory defaults to '{}' (never SQL NULL,
    // matching the column's DEFAULT in migrations_app/0001), so that's the
    // realistic starting state here, not literal null.
    const appDb = fakeAppDb('{}');

    const res = await post(appDb, { transcript: 'I wake up at 6am' });
    expect(res.status).toBe(200);
    const body = await res.json() as { saved: boolean };
    expect(body.saved).toBe(true);
    expect(appDb._profiles.get('user-alice')).not.toBeNull();
  });

  it('retries on a concurrent-write conflict (CAS affected zero rows) instead of silently losing the update', async () => {
    relayDb._tables.devices[0].user_id = 'user-alice';
    const appDb = fakeAppDb('{}');

    // Simulate a concurrent writer landing between our read and write by
    // mutating the stored value right after the route's first read, so its
    // first CAS attempt (still holding the stale `before`) finds a mismatch
    // and must retry.
    const originalFirst = appDb.prepare.bind(appDb);
    let readCount = 0;
    appDb.prepare = (sql: string) => {
      const prepared = originalFirst(sql);
      if (sql.includes('SELECT riva_memory FROM profiles')) {
        return {
          bind: (...params: unknown[]) => {
            const bound = prepared.bind(...params);
            return {
              first: async () => {
                const result = await bound.first();
                readCount++;
                if (readCount === 1) {
                  appDb._profiles.set('user-alice', JSON.stringify({ userFacts: ['someone else wrote this'], recentInteractions: [], frequentTasks: {}, corrections: [], preferredTags: {} }));
                }
                return result;
              },
            };
          },
        } as any;
      }
      return prepared;
    };

    const res = await post(appDb, { transcript: 'I wake up at 6am' });
    expect(res.status).toBe(200);
    const body = await res.json() as { saved: boolean };
    expect(body.saved).toBe(true);
  });

  it('gives up after repeated conflicts rather than looping forever or guessing', async () => {
    relayDb._tables.devices[0].user_id = 'user-alice';
    const appDb = fakeAppDb('{}');
    // Every write attempt mutates the row first, so the CAS condition never
    // holds for the route's own read-then-write pair.
    const originalPrepare = appDb.prepare.bind(appDb);
    appDb.prepare = (sql: string) => {
      const prepared = originalPrepare(sql);
      if (sql.includes('UPDATE profiles SET riva_memory')) {
        return {
          bind: (...params: unknown[]) => ({
            run: async () => {
              appDb._profiles.set('user-alice', `"conflict-${Math.random()}"`);
              return { success: true, meta: { changes: 0 } };
            },
          }),
        } as any;
      }
      return prepared;
    };

    const res = await post(appDb, { transcript: 'I wake up at 6am' });
    expect(res.status).toBe(409);
  });

  it('does not write at all when nothing new is extracted from the transcript', async () => {
    relayDb._tables.devices[0].user_id = 'user-alice';
    const baseline = JSON.stringify({ recentInteractions: [], frequentTasks: {}, corrections: [], preferredTags: {}, preferences: {}, userFacts: [] });
    const appDb = fakeAppDb(baseline);

    const res = await post(appDb, { transcript: 'hello there, nothing extractable here' });
    expect(res.status).toBe(200);
    const body = await res.json() as { saved: boolean };
    expect(body.saved).toBe(false);
    expect(appDb._profiles.get('user-alice')).toBe(baseline);
  });
});
