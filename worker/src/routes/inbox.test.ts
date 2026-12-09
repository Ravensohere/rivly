import { describe, it, expect, vi } from 'vitest';
import inboxRoutes from './inbox';
import { Hono } from 'hono';
import type { Variables } from '../types';

function appWithUser(userId = 'u1') {
  const app = new Hono<{ Variables: Variables }>();
  app.use('*', async (c, next) => { c.set('userId', userId); await next(); });
  app.route('/inbox', inboxRoutes);
  return app;
}

describe('inbox routes', () => {
  it('GET /status does not 500 when APP_DB is unreachable', async () => {
    const app = appWithUser();
    const res = await app.request('/inbox/status', {}, { GROQ_API_KEY: 'x' } as any);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { categories: unknown[]; availableCategories: unknown[] };
    expect(Array.isArray(body.categories)).toBe(true);
    expect(Array.isArray(body.availableCategories)).toBe(true);
  });

  it('GET /status survives a malformed categories value stored in inbox_scan_state', async () => {
    // Real root cause of the live 500: inbox_scan_state.categories held a non-JSON string,
    // so `JSON.parse(state.categories)` threw uncaught inside the handler.
    const fakeDb = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => {
            if (sql.includes('google_calendar_connections')) {
              return { scope: 'https://www.googleapis.com/auth/gmail.readonly' };
            }
            if (sql.includes('inbox_scan_state')) {
              return { enabled: 1, categories: 'not-valid-json{{', last_scanned_at: '2026-01-01' };
            }
            return null;
          },
        }),
      }),
    };
    const app = appWithUser();
    const res = await app.request('/inbox/status', {}, { GROQ_API_KEY: 'x', APP_DB: fakeDb } as any);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { categories: unknown[] };
    expect(Array.isArray(body.categories)).toBe(true);
    expect(body.categories.length).toBeGreaterThan(0);
  });

  it('GET /status reports needsReconnect=true when connected under the old readonly scope', async () => {
    const fakeDb = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => {
            if (sql.includes('google_calendar_connections')) {
              return { scope: 'https://www.googleapis.com/auth/gmail.readonly' };
            }
            if (sql.includes('inbox_scan_state')) {
              return { enabled: 1, categories: null, last_scanned_at: null };
            }
            return null;
          },
        }),
      }),
    };
    const app = appWithUser();
    const res = await app.request('/inbox/status', {}, { GROQ_API_KEY: 'x', APP_DB: fakeDb } as any);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { connected: boolean; gmailConnected: boolean; needsReconnect: boolean };
    expect(body.connected).toBe(true);
    expect(body.gmailConnected).toBe(false);
    expect(body.needsReconnect).toBe(true);
  });

  it('GET /status reports needsReconnect=false when fully upgraded', async () => {
    const fakeDb = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => {
            if (sql.includes('google_calendar_connections')) {
              return { scope: 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.send' };
            }
            if (sql.includes('inbox_scan_state')) {
              return { enabled: 1, categories: null, last_scanned_at: null };
            }
            return null;
          },
        }),
      }),
    };
    const app = appWithUser();
    const res = await app.request('/inbox/status', {}, { GROQ_API_KEY: 'x', APP_DB: fakeDb } as any);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { connected: boolean; gmailConnected: boolean; needsReconnect: boolean };
    expect(body.connected).toBe(true);
    expect(body.gmailConnected).toBe(true);
    expect(body.needsReconnect).toBe(false);
  });

  it('GET /sent soft-fails with a real JSON body when the DB is unreachable, not a 500', async () => {
    // No SUPABASE_URL/KEY in this env, so createSupabaseClient throws synchronously - this
    // proves the try/catch (moved to wrap the whole handler) actually catches it, instead of
    // just asserting "not 404", which a crash also satisfies.
    const app = appWithUser();
    const res = await app.request('/inbox/sent', {}, { GROQ_API_KEY: 'x' } as any);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sent: unknown[]; error?: string };
    expect(Array.isArray(body.sent)).toBe(true);
    expect(typeof body.error).toBe('string');
  });
});
