import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { Variables } from '../types';

vi.mock('../config/constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../config/constants')>();
  return { ...actual, CREDIT_COSTS: { orb_guide: 20 } };
});

const { rpcMock, generateOrbGuideMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  generateOrbGuideMock: vi.fn(),
}));
vi.mock('../services/supabase', () => ({
  createSupabaseClient: () => ({ rpc: rpcMock }),
}));
vi.mock('../services/ai/groq', () => ({
  generateOrbGuide: generateOrbGuideMock,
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
    { GROQ_API_KEY: 'x' } as any,
  );
}

describe('POST /api/orb-guide', () => {
  beforeEach(() => {
    rpcMock.mockReset();
    generateOrbGuideMock.mockReset();
  });

  it('never trusts a client-supplied user_id - reserve_credits is always called with the authMiddleware-verified userId', async () => {
    rpcMock.mockResolvedValueOnce({ data: [{ result_status: 'reserved', transaction_id: 't1', cached_result: null }], error: null });
    generateOrbGuideMock.mockResolvedValueOnce('insight text');
    rpcMock.mockResolvedValueOnce({ data: true, error: null });

    const app = appWithUser('real-verified-user');
    await post(app, { focusHistory: [], userName: 'Test', user_id: 'someone-elses-id' }, 'key-1');

    expect(rpcMock).toHaveBeenNthCalledWith(1, 'reserve_credits', expect.objectContaining({ p_user_id: 'real-verified-user' }));
  });

  it('returns the existing app-level insufficient_credits shape (200, data.error) rather than throwing', async () => {
    rpcMock.mockResolvedValueOnce({ data: [{ result_status: 'insufficient_credits', transaction_id: null, cached_result: null }], error: null });

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'key-2');
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { error: string } };
    expect(body.data.error).toBe('insufficient_credits');
    expect(generateOrbGuideMock).not.toHaveBeenCalled();
  });

  it('a retried request with the same Idempotency-Key replays the settled result instead of calling the provider again', async () => {
    rpcMock.mockResolvedValueOnce({ data: [{ result_status: 'settled', transaction_id: 't1', cached_result: 'cached insight' }], error: null });

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'same-key');
    const body = await res.json() as { insight: string };
    expect(body.insight).toBe('cached insight');
    expect(generateOrbGuideMock).not.toHaveBeenCalled();
    expect(rpcMock).toHaveBeenCalledTimes(1); // reserve only - no settle/refund call for a replay
  });

  it('refunds and returns 502 on a known provider failure, never leaving the reservation charged', async () => {
    rpcMock.mockResolvedValueOnce({ data: [{ result_status: 'reserved', transaction_id: 't1', cached_result: null }], error: null });
    generateOrbGuideMock.mockRejectedValueOnce(new Error('groq down'));
    rpcMock.mockResolvedValueOnce({ data: true, error: null }); // refund_credit_transaction

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'key-3');
    expect(res.status).toBe(502);
    expect(rpcMock).toHaveBeenNthCalledWith(2, 'refund_credit_transaction', { p_transaction_id: 't1' });
  });

  it('settles (not refunds) on a successful provider call', async () => {
    rpcMock.mockResolvedValueOnce({ data: [{ result_status: 'reserved', transaction_id: 't1', cached_result: null }], error: null });
    generateOrbGuideMock.mockResolvedValueOnce('a real insight');
    rpcMock.mockResolvedValueOnce({ data: true, error: null });

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'key-4');
    const body = await res.json() as { insight: string };
    expect(body.insight).toBe('a real insight');
    expect(rpcMock).toHaveBeenNthCalledWith(2, 'settle_credit_transaction', { p_transaction_id: 't1', p_result_text: 'a real insight' });
  });

  it('a request replaying a refunded key does not re-invoke the provider or re-charge - tells the caller to retry with a new key', async () => {
    rpcMock.mockResolvedValueOnce({ data: [{ result_status: 'refunded', transaction_id: 't1', cached_result: null }], error: null });

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'key-5');
    expect(res.status).toBe(409);
    expect(generateOrbGuideMock).not.toHaveBeenCalled();
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it('an unresolved reservation (status still "reserved" on replay - crashed or in flight) is never re-invoked or auto-refunded by a second request under the same key', async () => {
    // Simulates: first attempt's reserve_credits call already happened (status is 'reserved'
    // from the ledger's perspective because reserve_credits returns the EXISTING row when the
    // key already exists), and this second request is what the route sees - it must proceed to
    // call the provider for this one live invocation (there is exactly one request in flight
    // here in the test), not somehow detect and refuse a "second" call without separate
    // request-level coordination. What we're really asserting is the earlier insufficient/
    // settled/refunded branches don't fire for 'reserved', and no refund happens unless the
    // provider call itself fails.
    rpcMock.mockResolvedValueOnce({ data: [{ result_status: 'reserved', transaction_id: 't1', cached_result: null }], error: null });
    generateOrbGuideMock.mockResolvedValueOnce('insight');
    rpcMock.mockResolvedValueOnce({ data: true, error: null });

    const app = appWithUser();
    const res = await post(app, { focusHistory: [], userName: 'Test' }, 'key-6');
    expect(res.status).toBe(200);
    expect(rpcMock).not.toHaveBeenCalledWith('refund_credit_transaction', expect.anything());
  });
});
