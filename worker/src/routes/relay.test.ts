import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { Variables } from '../types';
import relayRoutes from './relay';
import { createFakeD1 } from './__testutils__/fakeD1';

function app() {
  const h = new Hono<{ Variables: Variables & { deviceId: string } }>();
  h.route('/relay', relayRoutes);
  return h;
}

describe('device-secret auth enforces revocation', () => {
  let db: ReturnType<typeof createFakeD1>;

  beforeEach(() => {
    db = createFakeD1();
  });

  it('rejects a request for a device whose access was revoked, even with the correct secret', async () => {
    const secret = 'a'.repeat(32);
    const secretHash = await sha256Hex(secret);
    db._tables.devices.push({ id: 'dev-1', secret_hash: secretHash, label: null, user_id: 'user-alice', revoked_at: new Date().toISOString() });

    const res = await app().request(
      '/relay/devices/dev-1',
      { headers: { Authorization: `Bearer ${secret}` } },
      { DESKTOP_RELAY_DB: db } as any,
    );
    expect(res.status).toBe(403);
  });

  it('still accepts a non-revoked device with the correct secret', async () => {
    const secret = 'b'.repeat(32);
    const secretHash = await sha256Hex(secret);
    db._tables.devices.push({ id: 'dev-2', secret_hash: secretHash, label: null, user_id: null, revoked_at: null });

    const res = await app().request(
      '/relay/devices/dev-2',
      { headers: { Authorization: `Bearer ${secret}` } },
      { DESKTOP_RELAY_DB: db } as any,
    );
    // The route itself does more (presence query) that this fake doesn't model - the point
    // here is only that it got PAST the auth middleware (not a 401/403/404 from auth).
    expect([401, 403, 404]).not.toContain(res.status);
  });
});

describe('POST /relay/pair/start + GET /relay/pair/poll', () => {
  let db: ReturnType<typeof createFakeD1>;

  beforeEach(() => {
    db = createFakeD1();
    db._tables.devices.push({ id: 'dev-3', secret_hash: 'h', label: null, user_id: null, revoked_at: null });
  });

  it('a freshly started pairing polls as pending until approved', async () => {
    const startRes = await app().request(
      '/relay/pair/start',
      { method: 'POST', body: JSON.stringify({ device_id: 'dev-3' }), headers: { 'Content-Type': 'application/json' } },
      { DESKTOP_RELAY_DB: db } as any,
    );
    expect(startRes.status).toBe(200);
    const { poll_token } = await startRes.json() as { poll_token: string };

    const pollRes = await app().request(
      `/relay/pair/poll?poll_token=${poll_token}`,
      {},
      { DESKTOP_RELAY_DB: db } as any,
    );
    const pollBody = await pollRes.json() as { status: string };
    expect(pollBody.status).toBe('pending');
  });

  it('rejects starting a pairing for an unregistered device', async () => {
    const res = await app().request(
      '/relay/pair/start',
      { method: 'POST', body: JSON.stringify({ device_id: 'never-registered' }), headers: { 'Content-Type': 'application/json' } },
      { DESKTOP_RELAY_DB: db } as any,
    );
    expect(res.status).toBe(404);
  });
});

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
