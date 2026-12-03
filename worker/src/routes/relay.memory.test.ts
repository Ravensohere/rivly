import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { Variables } from '../types';

vi.mock('../services/supabase', () => ({
  createSupabaseClient: () => fakeSupabase(),
}));

let selectQueue: Array<{ data: any }> = [];
let updateQueue: Array<{ data: any; error: any }> = [];
const updateCalls: Array<{ riva_memory: any; eqCalls: any[] }> = [];

function fakeSupabase() {
  return {
    from(_table: string) {
      return {
        select(_cols: string) {
          return {
            eq(_col: string, _val: string) {
              return { single: async () => selectQueue.shift() ?? { data: null } };
            },
          };
        },
        update(payload: any) {
          const eqCalls: any[] = [];
          const chain = {
            eq(col: string, val: any) {
              eqCalls.push([col, val]);
              return chain;
            },
            select(_cols: string) {
              updateCalls.push({ riva_memory: payload.riva_memory, eqCalls: [...eqCalls] });
              return Promise.resolve(updateQueue.shift() ?? { data: [], error: null });
            },
          };
          return chain;
        },
      };
    },
  };
}

import relayRoutes from './relay';
import { createFakeD1 } from './__testutils__/fakeD1';

function appFor(db: ReturnType<typeof createFakeD1>) {
  const h = new Hono<{ Variables: Variables & { deviceId: string } }>();
  h.route('/relay', relayRoutes);
  return (path: string, init: RequestInit) => h.request(path, init, { DESKTOP_RELAY_DB: db } as any);
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('POST /relay/devices/:deviceId/memory', () => {
  let db: ReturnType<typeof createFakeD1>;
  let secret: string;

  beforeEach(async () => {
    db = createFakeD1();
    selectQueue = [];
    updateQueue = [];
    updateCalls.length = 0;
    secret = 'z'.repeat(32);
    db._tables.devices.push({ id: 'dev-1', secret_hash: await sha256Hex(secret), label: null, user_id: null, revoked_at: null });
  });

  function post(body: unknown) {
    const request = appFor(db);
    return request('/relay/devices/dev-1/memory', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  it('refuses to sync for a device never connected to a Rivly account', async () => {
    const res = await post({ transcript: 'I wake up at 6am' });
    expect(res.status).toBe(403);
  });

  it('saves a new fact for the paired account, scoped only to that user', async () => {
    db._tables.devices[0].user_id = 'user-alice';
    selectQueue = [{ data: { riva_memory: null } }];
    updateQueue = [{ data: [{ user_id: 'user-alice' }], error: null }];

    const res = await post({ transcript: 'I wake up at 6am' });
    expect(res.status).toBe(200);
    const body = await res.json() as { saved: boolean };
    expect(body.saved).toBe(true);
    expect(updateCalls[0].eqCalls.some(([col, val]) => col === 'user_id' && val === 'user-alice')).toBe(true);
  });

  it('retries on a concurrent-write conflict (CAS affected zero rows) instead of silently losing the update', async () => {
    db._tables.devices[0].user_id = 'user-alice';
    selectQueue = [
      { data: { riva_memory: null } },        // first read
      { data: { riva_memory: { userFacts: ['someone else wrote this'], recentInteractions: [], frequentTasks: {}, corrections: [], preferredTags: {} } } }, // re-read after conflict
    ];
    updateQueue = [
      { data: [], error: null },                        // first write: CAS conflict, 0 rows
      { data: [{ user_id: 'user-alice' }], error: null }, // second write: succeeds
    ];

    const res = await post({ transcript: 'I wake up at 6am' });
    expect(res.status).toBe(200);
    const body = await res.json() as { saved: boolean };
    expect(body.saved).toBe(true);
    expect(updateCalls.length).toBe(2);
  });

  it('gives up after repeated conflicts rather than looping forever or guessing', async () => {
    db._tables.devices[0].user_id = 'user-alice';
    selectQueue = [
      { data: { riva_memory: null } },
      { data: { riva_memory: null } },
      { data: { riva_memory: null } },
    ];
    updateQueue = [
      { data: [], error: null },
      { data: [], error: null },
      { data: [], error: null },
    ];

    const res = await post({ transcript: 'I wake up at 6am' });
    expect(res.status).toBe(409);
  });

  it('does not write at all when nothing new is extracted from the transcript', async () => {
    db._tables.devices[0].user_id = 'user-alice';
    // createEmptyMemory() lacks preferences/userFacts entirely, so extractUserFacts always
    // adds them on a truly-fresh memory (a real property of the existing function, not
    // something this route introduces) - start from a memory that already has them so a
    // non-matching transcript genuinely produces zero diff.
    selectQueue = [{ data: { riva_memory: { recentInteractions: [], frequentTasks: {}, corrections: [], preferredTags: {}, preferences: {}, userFacts: [] } } }];

    const res = await post({ transcript: 'hello there, nothing extractable here' });
    expect(res.status).toBe(200);
    const body = await res.json() as { saved: boolean };
    expect(body.saved).toBe(false);
    expect(updateCalls.length).toBe(0);
  });
});
