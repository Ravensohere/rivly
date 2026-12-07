import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { Variables } from '../types';

vi.mock('../config/constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../config/constants')>();
  return { ...actual, CREDIT_COSTS: { orb_guide: 20 } };
});

const { reserveMock, settleMock, refundMock, generateOrbGuideMock } = vi.hoisted(() => ({
  reserveMock: vi.fn(),
  settleMock: vi.fn(),
  refundMock: vi.fn(),
  generateOrbGuideMock: vi.fn(),
}));
vi.mock('../services/credits', () => ({
  reserveCredits: reserveMock,
  settleCreditTransaction: settleMock,
  refundCreditTransaction: refundMock,
}));
vi.mock('../services/ai/groq', () => ({
  generateOrbGuide: generateOrbGuideMock,
}));
vi.mock('../services/modelConfig', () => ({
  resolveModel: vi.fn().mockResolvedValue('openai/gpt-oss-20b'),
}));

import orbRoutes from './orb';

function appWithUser(userId = 'u1') {
  const app = new Hono<{ Variables: Variables }>();
  app.use('*', async (c, next) => { c.set('userId', userId); await next(); });
  app.route('/api', orbRoutes);
  return app;
}

function post(app: Hono<any>, body: unknown, idempotencyKey?: string) {
  return app.request(
    '/api/orb-guide',
    {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    },
    { GROQ_API_KEY: 'x', APP_DB: {} } as any,
  );
}

describe('POST /api/orb-guide', () => {
  beforeEach(() => {
    reserveMock.mockReset();
    settleMock.mockReset();
    refundMock.mockReset();
    generateOrbGuideMock.mockReset();
  });

  it('never trusts a client-supplied user_id - reserveCredits is always called with the authMiddleware-verified userId', async () => {
    reserveMock.mockResolvedValueOnce({ status: 'reserved', transactionId: 't1', cachedResult: null });
    generateOrbGuideMock.mockResolvedValueOnce('insight text');
    settleMock.mockResolvedValueOnce(true);

    const app = appWithUser('real-verified-user');
    await post(app, { focusHistory: [], userName: 'Test', user_id: 'someone-elses-id' }, 'key-1');

    expect(reserveMock).toHaveBeenCalledWith(
      expect.anything(),
      'real-verified-user',
      20,
      'key-1',
      'orb_guide',
      expect.anything()
    );
  });

  it('returns the existing app-level insufficient_credits shape (200, data.error) rather than throwing', async () => {
    reserveMock.mockResolvedValueOnce({ status: 'insufficient_credits', transactionId: null, cachedResult: null });

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'key-2');
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { error: string } };
    expect(body.data.error).toBe('insufficient_credits');
    expect(generateOrbGuideMock).not.toHaveBeenCalled();
  });

  it('a retried request with the same Idempotency-Key replays the settled result instead of calling the provider again', async () => {
    reserveMock.mockResolvedValueOnce({ status: 'settled', transactionId: 't1', cachedResult: 'cached insight' });

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'same-key');
    const body = await res.json() as { insight: string };
    expect(body.insight).toBe('cached insight');
    expect(generateOrbGuideMock).not.toHaveBeenCalled();
    expect(settleMock).not.toHaveBeenCalled();
    expect(refundMock).not.toHaveBeenCalled();
  });

  it('refunds and returns 502 on a known provider failure, never leaving the reservation charged', async () => {
    reserveMock.mockResolvedValueOnce({ status: 'reserved', transactionId: 't1', cachedResult: null });
    generateOrbGuideMock.mockRejectedValueOnce(new Error('groq down'));
    refundMock.mockResolvedValueOnce(true);

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'key-3');
    expect(res.status).toBe(502);
    expect(refundMock).toHaveBeenCalledWith(expect.anything(), 't1');
  });

  it('settles (not refunds) on a successful provider call', async () => {
    reserveMock.mockResolvedValueOnce({ status: 'reserved', transactionId: 't1', cachedResult: null });
    generateOrbGuideMock.mockResolvedValueOnce('a real insight');
    settleMock.mockResolvedValueOnce(true);

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'key-4');
    const body = await res.json() as { insight: string };
    expect(body.insight).toBe('a real insight');
    expect(settleMock).toHaveBeenCalledWith(expect.anything(), 't1', 'a real insight');
    expect(refundMock).not.toHaveBeenCalled();
  });

  it('a request replaying a refunded key does not re-invoke the provider or re-charge - tells the caller to retry with a new key', async () => {
    reserveMock.mockResolvedValueOnce({ status: 'refunded', transactionId: 't1', cachedResult: null });

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'key-5');
    expect(res.status).toBe(409);
    expect(generateOrbGuideMock).not.toHaveBeenCalled();
    expect(settleMock).not.toHaveBeenCalled();
    expect(refundMock).not.toHaveBeenCalled();
  });

  it('an unresolved reservation (status still "reserved" on replay - crashed or in flight) is never re-invoked or auto-refunded by a second request under the same key', async () => {
    reserveMock.mockResolvedValueOnce({ status: 'reserved', transactionId: 't1', cachedResult: null });
    generateOrbGuideMock.mockResolvedValueOnce('insight');
    settleMock.mockResolvedValueOnce(true);

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'key-6');
    expect(res.status).toBe(200);
    expect(refundMock).not.toHaveBeenCalled();
  });
});
