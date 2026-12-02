import { describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';
import type { Variables } from '../types';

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

describe('POST /api/orb-guide - unpriced feature stays unavailable', () => {
  it('refuses with 503 and never calls Supabase or the provider when CREDIT_COSTS.orb_guide is null', async () => {
    const app = appWithUser();
    const res = await app.request(
      '/api/orb-guide',
      { method: 'POST', body: JSON.stringify({ focusHistory: [], userName: 'Test' }), headers: { 'Content-Type': 'application/json' } },
      { GROQ_API_KEY: 'x' } as any,
    );
    expect(res.status).toBe(503);
    const body = await res.json() as { details: string };
    expect(body.details).toContain('pricing not configured');
    expect(rpcMock).not.toHaveBeenCalled();
    expect(generateOrbGuideMock).not.toHaveBeenCalled();
  });
});
