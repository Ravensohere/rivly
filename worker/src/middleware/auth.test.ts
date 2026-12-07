import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { authMiddleware } from './auth';
import type { Bindings, Variables } from '../types';

const { verifySessionMock } = vi.hoisted(() => ({ verifySessionMock: vi.fn() }));
vi.mock('../services/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/auth')>();
  return { ...actual, verifySession: verifySessionMock };
});

function fakeAppDb(waitlistRows: Array<{ email: string; status: string }>) {
  return {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return {
            async first() {
              if (sql.includes('FROM waitlist')) {
                const email = params[0] as string;
                return waitlistRows.find((r) => r.email === email) ?? null;
              }
              throw new Error(`fakeAppDb: unhandled query: ${sql}`);
            },
          };
        },
      };
    },
  };
}

function buildApp(env: Partial<Bindings>) {
  const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
  app.use('/api/*', authMiddleware);
  app.get('/api/tasks', (c) => c.json({ ok: true, userId: c.get('userId') }));
  app.get('/api/health', (c) => c.json({ ok: true }));
  return { app, env: env as Bindings };
}

describe('authMiddleware', () => {
  beforeEach(() => {
    verifySessionMock.mockReset();
  });

  it('lets a public path through with no session check', async () => {
    const { app, env } = buildApp({});
    const res = await app.request('/api/health', {}, env);
    expect(res.status).toBe(200);
    expect(verifySessionMock).not.toHaveBeenCalled();
  });

  it('rejects an unauthenticated request to a protected path', async () => {
    verifySessionMock.mockResolvedValue(null);
    const { app, env } = buildApp({});
    const res = await app.request('/api/tasks', {}, env);
    expect(res.status).toBe(401);
  });

  it('blocks an authenticated but unapproved user from an approval-required path', async () => {
    verifySessionMock.mockResolvedValue({ userId: 'u1', email: 'pending@x.com' });
    const { app, env } = buildApp({ APP_DB: fakeAppDb([{ email: 'pending@x.com', status: 'pending' }]) as any });
    const res = await app.request('/api/tasks', {}, env);
    expect(res.status).toBe(403);
  });

  it('allows an authenticated and approved user through', async () => {
    verifySessionMock.mockResolvedValue({ userId: 'u2', email: 'ok@x.com' });
    const { app, env } = buildApp({ APP_DB: fakeAppDb([{ email: 'ok@x.com', status: 'approved' }]) as any });
    const res = await app.request('/api/tasks', {}, env);
    expect(res.status).toBe(200);
  });

  it('lets an admin through even without a waitlist row', async () => {
    verifySessionMock.mockResolvedValue({ userId: 'admin1', email: 'ravenso.here@gmail.com' });
    const { app, env } = buildApp({ APP_DB: fakeAppDb([]) as any });
    const res = await app.request('/api/tasks', {}, env);
    expect(res.status).toBe(200);
  });

  it('rejects a non-admin with no waitlist row at all', async () => {
    verifySessionMock.mockResolvedValue({ userId: 'u3', email: 'nobody@x.com' });
    const { app, env } = buildApp({ APP_DB: fakeAppDb([]) as any });
    const res = await app.request('/api/tasks', {}, env);
    expect(res.status).toBe(403);
  });
});
