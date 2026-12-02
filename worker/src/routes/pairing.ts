import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

/**
 * Browser-facing half of device pairing. Mounted at /api/pair in index.ts, so it
 * inherits the global Supabase JWT authMiddleware (the desktop-facing half -
 * /relay/pair/start, /relay/pair/poll - has no such session and lives in relay.ts
 * instead). c.get('userId') here is always a verified identity, never a client claim.
 */
const pairingRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// GET /api/pair/:code/info — shown on the approval page before the user commits.
// Deliberately reveals nothing about which account (if any) already owns the device -
// only that a pairing request exists and whether it's still usable.
pairingRoutes.get('/:code/info', async (c) => {
  const code = c.req.param('code');
  const codeHash = await sha256Hex(code);

  const row = await c.env.DESKTOP_RELAY_DB.prepare(
    'SELECT status, expires_at FROM device_pairings WHERE code_hash = ?',
  )
    .bind(codeHash)
    .first<{ status: string; expires_at: string }>();

  if (!row) return c.json({ error: 'Unknown or already-used pairing code' }, 404);
  if (row.status !== 'pending') return c.json({ error: 'This pairing code was already used' }, 409);
  if (new Date(row.expires_at).getTime() < Date.now()) return c.json({ error: 'This pairing code has expired' }, 410);

  return c.json({ status: row.status, expires_at: row.expires_at });
});

// POST /api/pair/:code/approve — binds the device to c.get('userId'). Single
// transition, enforced by the UPDATE's own WHERE clause (status = 'pending' AND not
// expired) rather than a separate read-then-check, so two concurrent approval
// attempts for the same code cannot both succeed.
pairingRoutes.post('/:code/approve', async (c) => {
  const code = c.req.param('code');
  const userId = c.get('userId');
  const codeHash = await sha256Hex(code);
  const nowIso = new Date().toISOString();

  const approveResult = await c.env.DESKTOP_RELAY_DB.prepare(
    `UPDATE device_pairings SET status = 'approved', approved_by_user_id = ?
     WHERE code_hash = ? AND status = 'pending' AND expires_at > ?`,
  )
    .bind(userId, codeHash, nowIso)
    .run();

  if (approveResult.meta.changes === 0) {
    return c.json({ error: 'Pairing code is invalid, already used, or expired' }, 409);
  }

  const pairing = await c.env.DESKTOP_RELAY_DB.prepare(
    'SELECT device_id FROM device_pairings WHERE code_hash = ?',
  )
    .bind(codeHash)
    .first<{ device_id: string }>();

  // Only claim an unowned device. A device already owned by someone (including the
  // same user re-pairing) needs an explicit revoke first - this prevents silently
  // reassigning a device out from under whoever approved it originally, and matches
  // "do not guess ownership for existing records."
  const claimResult = await c.env.DESKTOP_RELAY_DB.prepare(
    'UPDATE desktop_devices SET user_id = ? WHERE id = ? AND user_id IS NULL',
  )
    .bind(userId, pairing!.device_id)
    .run();

  if (claimResult.meta.changes === 0) {
    const existing = await c.env.DESKTOP_RELAY_DB.prepare('SELECT user_id FROM desktop_devices WHERE id = ?')
      .bind(pairing!.device_id)
      .first<{ user_id: string | null }>();
    if (existing?.user_id === userId) {
      // Already paired to this same account - fine, not an error.
      return c.json({ paired: true, device_id: pairing!.device_id });
    }
    return c.json({ error: 'This desktop is already paired to a different account. Revoke it there first.' }, 409);
  }

  return c.json({ paired: true, device_id: pairing!.device_id });
});

// GET /api/pair/devices — the signed-in user's own paired, non-revoked desktops.
pairingRoutes.get('/devices', async (c) => {
  const userId = c.get('userId');
  const { results } = await c.env.DESKTOP_RELAY_DB.prepare(
    'SELECT id, label FROM desktop_devices WHERE user_id = ? AND revoked_at IS NULL',
  )
    .bind(userId)
    .all();
  return c.json({ devices: results });
});

// POST /api/pair/devices/:deviceId/revoke — ownership is checked in the UPDATE's own
// WHERE clause (atomic check-and-write), not a separate read first, so one user can
// never revoke (or learn the existence of) another user's device.
pairingRoutes.post('/devices/:deviceId/revoke', async (c) => {
  const deviceId = c.req.param('deviceId');
  const userId = c.get('userId');

  const result = await c.env.DESKTOP_RELAY_DB.prepare(
    "UPDATE desktop_devices SET revoked_at = datetime('now') WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
  )
    .bind(deviceId, userId)
    .run();

  if (result.meta.changes === 0) {
    return c.json({ error: 'No such device for this account, or already revoked' }, 404);
  }
  return c.json({ revoked: true });
});

export default pairingRoutes;
