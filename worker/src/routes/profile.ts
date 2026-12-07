import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

const profileRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface ProfileRow {
  id: string;
  user_id: string;
  name: string | null;
  avatar_url: string | null;
  calendar_connected: number;
  calendar_last_sync: string | null;
  credits_balance: number;
  subscription_tier: string | null;
  last_credit_reset: string | null;
  riva_memory: string;
  created_at: string;
  updated_at: string;
}

function toClient(row: ProfileRow) {
  return { ...row, calendar_connected: !!row.calendar_connected, riva_memory: JSON.parse(row.riva_memory || '{}') };
}

// GET /data/profile
profileRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  const row = await c.env.APP_DB.prepare('SELECT * FROM profiles WHERE user_id = ?')
    .bind(userId)
    .first<ProfileRow>();
  return c.json({ profile: row ? toClient(row) : null });
});

// PATCH /data/profile - name/avatar/riva_memory only. credits_balance is NOT
// writable here - it only moves through worker/src/services/credits.ts's
// reserve/settle/refund, which is the one place that keeps the ledger
// consistent. A profile PATCH that could set an arbitrary balance would be
// exactly the kind of bypass that ledger exists to prevent.
profileRoutes.patch('/', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json();

  const existing = await c.env.APP_DB.prepare('SELECT * FROM profiles WHERE user_id = ?')
    .bind(userId)
    .first<ProfileRow>();
  if (!existing) return c.json({ error: 'Not found' }, 404);

  const merged = {
    name: body.name ?? existing.name,
    avatar_url: body.avatar_url ?? existing.avatar_url,
    riva_memory: body.riva_memory !== undefined ? JSON.stringify(body.riva_memory) : existing.riva_memory,
  };

  await c.env.APP_DB.prepare(
    'UPDATE profiles SET name=?, avatar_url=?, riva_memory=?, updated_at=? WHERE user_id = ?'
  )
    .bind(merged.name, merged.avatar_url, merged.riva_memory, new Date().toISOString(), userId)
    .run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM profiles WHERE user_id = ?')
    .bind(userId)
    .first<ProfileRow>();
  return c.json({ profile: row ? toClient(row) : null });
});

export default profileRoutes;
