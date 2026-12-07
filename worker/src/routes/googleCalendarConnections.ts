import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

const googleCalendarRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface ConnectionRow {
  user_id: string;
  provider: string;
  access_token: string;
  refresh_token: string | null;
  expires_at: string | null;
  email: string | null;
}

// GET /data/google-calendar-connections - connection status + access token
// (server-side only: the frontend needs to know it's connected, and the
// worker itself uses the token for calendar reads - never returned to a
// DIFFERENT user than the one it belongs to, enforced by the WHERE below).
googleCalendarRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  const row = await c.env.APP_DB.prepare('SELECT * FROM google_calendar_connections WHERE user_id = ?')
    .bind(userId)
    .first<ConnectionRow>();
  return c.json({ connection: row });
});

// POST /data/google-calendar-connections - upsert tokens after OAuth
googleCalendarRoutes.post('/', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json() as {
    access_token: string;
    refresh_token?: string | null;
    expires_at?: string | null;
    email?: string | null;
  };

  await c.env.APP_DB.prepare(
    `INSERT INTO google_calendar_connections (user_id, provider, access_token, refresh_token, expires_at, email)
     VALUES (?, 'google', ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       access_token=excluded.access_token,
       refresh_token=COALESCE(excluded.refresh_token, google_calendar_connections.refresh_token),
       expires_at=excluded.expires_at,
       email=excluded.email`
  )
    .bind(userId, body.access_token, body.refresh_token ?? null, body.expires_at ?? null, body.email ?? null)
    .run();

  return c.json({ success: true });
});

// DELETE /data/google-calendar-connections - disconnect
googleCalendarRoutes.delete('/', async (c) => {
  const userId = c.get('userId');
  await c.env.APP_DB.prepare('DELETE FROM google_calendar_connections WHERE user_id = ?').bind(userId).run();
  return c.json({ success: true });
});

export default googleCalendarRoutes;
