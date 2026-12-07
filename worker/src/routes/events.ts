import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

const eventRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface EventRow {
  id: string;
  user_id: string;
  title: string;
  date: string;
  time: string | null;
  all_day: number;
  category: string | null;
  notes: string | null;
  reminder_option: string | null;
  recurring_yearly: number;
  created_at: string;
  updated_at: string;
}

function toClient(row: EventRow) {
  return { ...row, all_day: !!row.all_day, recurring_yearly: !!row.recurring_yearly };
}

// GET /data/events
eventRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  const { results } = await c.env.APP_DB.prepare(
    'SELECT * FROM events WHERE user_id = ? ORDER BY date ASC'
  )
    .bind(userId)
    .all<EventRow>();
  return c.json({ events: results.map(toClient) });
});

// POST /data/events
eventRoutes.post('/', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  await c.env.APP_DB.prepare(
    `INSERT INTO events (id, user_id, title, date, time, all_day, category, notes,
       reminder_option, recurring_yearly, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      userId,
      body.title,
      body.date,
      body.time ?? null,
      body.all_day ?? true ? 1 : 0,
      body.category ?? null,
      body.notes ?? null,
      body.reminder_option ?? 'none',
      body.recurring_yearly ? 1 : 0,
      now,
      now
    )
    .run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM events WHERE id = ?').bind(id).first<EventRow>();
  return c.json({ event: row ? toClient(row) : null });
});

// PATCH /data/events/:id
eventRoutes.patch('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const body = await c.req.json();

  const existing = await c.env.APP_DB.prepare('SELECT * FROM events WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .first<EventRow>();
  if (!existing) return c.json({ error: 'Not found' }, 404);

  const merged = {
    title: body.title ?? existing.title,
    date: body.date ?? existing.date,
    time: body.time ?? existing.time,
    all_day: body.all_day !== undefined ? (body.all_day ? 1 : 0) : existing.all_day,
    category: body.category ?? existing.category,
    notes: body.notes ?? existing.notes,
    reminder_option: body.reminder_option ?? existing.reminder_option,
    recurring_yearly:
      body.recurring_yearly !== undefined ? (body.recurring_yearly ? 1 : 0) : existing.recurring_yearly,
  };

  await c.env.APP_DB.prepare(
    `UPDATE events SET title=?, date=?, time=?, all_day=?, category=?, notes=?,
       reminder_option=?, recurring_yearly=?, updated_at=? WHERE id = ? AND user_id = ?`
  )
    .bind(
      merged.title,
      merged.date,
      merged.time,
      merged.all_day,
      merged.category,
      merged.notes,
      merged.reminder_option,
      merged.recurring_yearly,
      new Date().toISOString(),
      id,
      userId
    )
    .run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM events WHERE id = ?').bind(id).first<EventRow>();
  return c.json({ event: row ? toClient(row) : null });
});

// DELETE /data/events/:id
eventRoutes.delete('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const result = await c.env.APP_DB.prepare('DELETE FROM events WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .run();
  if (!result.meta.changes) return c.json({ error: 'Not found' }, 404);
  return c.json({ success: true });
});

export default eventRoutes;
