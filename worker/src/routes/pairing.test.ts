import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { Variables } from '../types';
import pairingRoutes from './pairing';
import { createFakeD1, DEVICE_PAIRING_SCHEMA } from './__testutils__/fakeD1';

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function appAsUser(userId: string) {
  const app = new Hono<{ Variables: Variables }>();
  app.use('*', async (c, next) => { c.set('userId', userId); await next(); });
  app.route('/api/pair', pairingRoutes);
  return app;
}

async function seedPairing(db: ReturnType<typeof createFakeD1>, opts: { code: string; deviceId: string; expiresInMs?: number; deviceOwner?: string | null }) {
  await db.prepare('INSERT INTO desktop_devices (id, secret_hash, user_id) VALUES (?, ?, ?)')
    .bind(opts.deviceId, 'irrelevant-hash', opts.deviceOwner ?? null).run();
  const codeHash = await sha256Hex(opts.code);
  const pollTokenHash = await sha256Hex('poll-' + opts.code);
  const expiresAt = new Date(Date.now() + (opts.expiresInMs ?? 10 * 60 * 1000)).toISOString();
  await db.prepare(
    'INSERT INTO device_pairings (id, device_id, code_hash, poll_token_hash, status, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).bind(crypto.randomUUID(), opts.deviceId, codeHash, pollTokenHash, 'pending', expiresAt).run();
}

describe('POST /api/pair/:code/approve', () => {
  let db: ReturnType<typeof createFakeD1>;

  beforeEach(() => {
    db = createFakeD1(DEVICE_PAIRING_SCHEMA);
  });

  it('binds an unowned device to the verified (not client-claimed) user', async () => {
    await seedPairing(db, { code: 'ABC12345', deviceId: 'dev-1' });
    const app = appAsUser('user-alice');
    const res = await app.request('/api/pair/ABC12345/approve', { method: 'POST' }, { DESKTOP_RELAY_DB: db } as any);
    expect(res.status).toBe(200);

    const device = await db.prepare('SELECT user_id FROM desktop_devices WHERE id = ?').bind('dev-1').first<{ user_id: string }>();
    expect(device?.user_id).toBe('user-alice');
  });

  it('rejects a second approval attempt on the same code - single-use', async () => {
    await seedPairing(db, { code: 'ABC12345', deviceId: 'dev-1' });
    const app = appAsUser('user-alice');
    await app.request('/api/pair/ABC12345/approve', { method: 'POST' }, { DESKTOP_RELAY_DB: db } as any);

    const secondApp = appAsUser('user-mallory'); // a different user racing the same code
    const res2 = await secondApp.request('/api/pair/ABC12345/approve', { method: 'POST' }, { DESKTOP_RELAY_DB: db } as any);
    expect(res2.status).toBe(409);

    // The device must still belong to alice, not mallory - the race did not let a second
    // caller steal or share ownership.
    const device = await db.prepare('SELECT user_id FROM desktop_devices WHERE id = ?').bind('dev-1').first<{ user_id: string }>();
    expect(device?.user_id).toBe('user-alice');
  });

  it('rejects an expired code', async () => {
    await seedPairing(db, { code: 'EXPIRED1', deviceId: 'dev-2', expiresInMs: -1000 });
    const app = appAsUser('user-alice');
    const res = await app.request('/api/pair/EXPIRED1/approve', { method: 'POST' }, { DESKTOP_RELAY_DB: db } as any);
    expect(res.status).toBe(409);
    const device = await db.prepare('SELECT user_id FROM desktop_devices WHERE id = ?').bind('dev-2').first<{ user_id: string | null }>();
    expect(device?.user_id).toBeNull();
  });

  it('refuses to silently reassign a device already owned by a different account', async () => {
    await seedPairing(db, { code: 'OWNED123', deviceId: 'dev-3', deviceOwner: 'user-bob' });
    const app = appAsUser('user-alice');
    const res = await app.request('/api/pair/OWNED123/approve', { method: 'POST' }, { DESKTOP_RELAY_DB: db } as any);
    expect(res.status).toBe(409);
    const device = await db.prepare('SELECT user_id FROM desktop_devices WHERE id = ?').bind('dev-3').first<{ user_id: string }>();
    expect(device?.user_id).toBe('user-bob'); // unchanged
  });
});

describe('POST /api/pair/devices/:deviceId/revoke', () => {
  let db: ReturnType<typeof createFakeD1>;

  beforeEach(() => {
    db = createFakeD1(DEVICE_PAIRING_SCHEMA);
  });

  it('lets the owning user revoke their own device', async () => {
    await db.prepare('INSERT INTO desktop_devices (id, secret_hash, user_id) VALUES (?, ?, ?)')
      .bind('dev-1', 'h', 'user-alice').run();
    const app = appAsUser('user-alice');
    const res = await app.request('/api/pair/devices/dev-1/revoke', { method: 'POST' }, { DESKTOP_RELAY_DB: db } as any);
    expect(res.status).toBe(200);
    const device = await db.prepare('SELECT revoked_at FROM desktop_devices WHERE id = ?').bind('dev-1').first<{ revoked_at: string }>();
    expect(device?.revoked_at).not.toBeNull();
  });

  it('refuses to let a different user revoke (or learn about) someone else\'s device', async () => {
    await db.prepare('INSERT INTO desktop_devices (id, secret_hash, user_id) VALUES (?, ?, ?)')
      .bind('dev-1', 'h', 'user-alice').run();
    const app = appAsUser('user-mallory');
    const res = await app.request('/api/pair/devices/dev-1/revoke', { method: 'POST' }, { DESKTOP_RELAY_DB: db } as any);
    expect(res.status).toBe(404);
    const device = await db.prepare('SELECT revoked_at FROM desktop_devices WHERE id = ?').bind('dev-1').first<{ revoked_at: string | null }>();
    expect(device?.revoked_at).toBeNull();
  });
});
