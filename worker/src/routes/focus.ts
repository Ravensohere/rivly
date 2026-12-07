import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

const focusRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface FocusSessionRow {
  id: string;
  user_id: string;
  duration_minutes: number | null;
  outcome: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
}

// GET /focus
focusRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  const { results } = await c.env.APP_DB.prepare(
    'SELECT * FROM focus_sessions WHERE user_id = ? ORDER BY created_at DESC'
  )
    .bind(userId)
    .all<FocusSessionRow>();
  return c.json({ sessions: results });
});

// POST /focus - create a focus session record
focusRoutes.post('/', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  await c.env.APP_DB.prepare(
    `INSERT INTO focus_sessions (id, user_id, duration_minutes, outcome, started_at, ended_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      userId,
      body.duration_minutes ?? null,
      body.outcome ?? null,
      body.started_at ?? null,
      body.ended_at ?? now,
      now
    )
    .run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM focus_sessions WHERE id = ?')
    .bind(id)
    .first<FocusSessionRow>();
  return c.json({ session: row });
});

export default focusRoutes;
