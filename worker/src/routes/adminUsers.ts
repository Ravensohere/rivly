import { Hono } from 'hono';
import { Bindings, Variables } from '../types';
import { requireAdmin } from '../middleware/admin';

const adminUsersRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

/**
 * Admin user overview: search/select a user and see their real dashboard
 * state (credits, approval, subscription, paired devices). Never returns
 * password hashes, session tokens, OAuth access/refresh tokens, or device
 * secret hashes - every SELECT below explicitly names safe columns only,
 * never `SELECT *` on a table that holds any of those.
 */

interface UserRow {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

// GET /admin/users?search=<email or name substring>
adminUsersRoutes.get('/', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  const search = (c.req.query('search') || '').trim();
  const db = c.env.APP_DB;

  const { results: users } = search
    ? await db
        .prepare('SELECT id, email, name, createdAt FROM user WHERE email LIKE ? OR name LIKE ? ORDER BY createdAt DESC LIMIT 50')
        .bind(`%${search}%`, `%${search}%`)
        .all<UserRow>()
    : await db.prepare('SELECT id, email, name, createdAt FROM user ORDER BY createdAt DESC LIMIT 50').all<UserRow>();

  return c.json({ users });
});

// GET /admin/users/:id - full real dashboard state for one user
adminUsersRoutes.get('/:id', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  const userId = c.req.param('id');
  const appDb = c.env.APP_DB;

  const user = await appDb.prepare('SELECT id, email, name, createdAt, emailVerified FROM user WHERE id = ?').bind(userId).first<UserRow & { emailVerified: number }>();
  if (!user) return c.json({ error: 'Not found' }, 404);

  const profile = await appDb
    .prepare('SELECT credits_balance, subscription_tier, calendar_connected FROM profiles WHERE user_id = ?')
    .bind(userId)
    .first<{ credits_balance: number; subscription_tier: string; calendar_connected: number }>();

  const waitlist = await appDb
    .prepare('SELECT status, approved_by, approved_at FROM waitlist WHERE email = ?')
    .bind(user.email)
    .first<{ status: string; approved_by: string | null; approved_at: string | null }>();

  const subscription = await appDb
    .prepare(`SELECT tier_id, plan_id, status, end_date FROM user_subscriptions WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`)
    .bind(userId)
    .first<{ tier_id: string; plan_id: string; status: string; end_date: string }>();

  // Which auth methods this account has, WITHOUT exposing the password hash
  // or any OAuth token - providerId and a has-password boolean only.
  const { results: accounts } = await appDb
    .prepare(`SELECT providerId, (password IS NOT NULL) as hasPassword FROM account WHERE userId = ?`)
    .bind(userId)
    .all<{ providerId: string; hasPassword: number }>();

  // Paired desktop devices, from the separate relay D1 database. label and
  // last_seen_at only - never secret_hash.
  let devices: Array<{ id: string; label: string | null; lastSeenAt: string | null; revoked: boolean }> = [];
  try {
    const { results } = await c.env.DESKTOP_RELAY_DB
      .prepare('SELECT id, label, last_seen_at, revoked_at FROM desktop_devices WHERE user_id = ?')
      .bind(userId)
      .all<{ id: string; label: string | null; last_seen_at: string | null; revoked_at: string | null }>();
    devices = results.map((d) => ({ id: d.id, label: d.label, lastSeenAt: d.last_seen_at, revoked: !!d.revoked_at }));
  } catch (e) {
    console.warn('[AdminUsers] device lookup failed:', e);
  }

  return c.json({
    user: { id: user.id, email: user.email, name: user.name, createdAt: user.createdAt, emailVerified: !!user.emailVerified },
    profile: profile
      ? { creditsBalance: profile.credits_balance, subscriptionTier: profile.subscription_tier, calendarConnected: !!profile.calendar_connected }
      : null,
    waitlist: waitlist ? { status: waitlist.status, approvedBy: waitlist.approved_by, approvedAt: waitlist.approved_at } : null,
    subscription: subscription ?? null,
    authMethods: accounts.map((a) => ({ provider: a.providerId, hasPassword: !!a.hasPassword })),
    devices,
  });
});

export default adminUsersRoutes;
