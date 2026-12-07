import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

const parkedThoughtsRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface ThoughtRow {
  id: string;
  user_id: string;
  text: string;
  category: string;
  status: string;
  linked_task_id: string | null;
  tags: string;
  created_at: string;
  updated_at: string;
}

function toClient(row: ThoughtRow) {
  return { ...row, tags: JSON.parse(row.tags || '[]') };
}

parkedThoughtsRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  const { results } = await c.env.APP_DB.prepare(
    'SELECT * FROM parked_thoughts WHERE user_id = ? ORDER BY created_at DESC'
  )
    .bind(userId)
    .all<ThoughtRow>();
  return c.json({ thoughts: results.map(toClient) });
});

parkedThoughtsRoutes.post('/', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json();
  // Accept a client-supplied id (the frontend generates one for its optimistic
  // update before this call resolves) so there's no id to reconcile afterward.
  const id = body.id || crypto.randomUUID();
  const now = new Date().toISOString();

  await c.env.APP_DB.prepare(
    `INSERT INTO parked_thoughts (id, user_id, text, category, status, tags, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`
  )
    .bind(id, userId, body.text, body.category, JSON.stringify(body.tags ?? []), now, now)
    .run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM parked_thoughts WHERE id = ?')
    .bind(id)
    .first<ThoughtRow>();
  return c.json({ thought: row ? toClient(row) : null });
});

parkedThoughtsRoutes.patch('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const body = await c.req.json();
  const now = new Date().toISOString();

  const existing = await c.env.APP_DB.prepare('SELECT * FROM parked_thoughts WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .first<ThoughtRow>();
  if (!existing) return c.json({ error: 'Not found' }, 404);

  const merged = {
    text: body.text ?? existing.text,
    category: body.category ?? existing.category,
    status: body.status ?? existing.status,
    linked_task_id: body.linked_task_id ?? existing.linked_task_id,
    tags: body.tags !== undefined ? JSON.stringify(body.tags) : existing.tags,
  };

  await c.env.APP_DB.prepare(
    `UPDATE parked_thoughts SET text=?, category=?, status=?, linked_task_id=?, tags=?, updated_at=?
     WHERE id = ? AND user_id = ?`
  )
    .bind(merged.text, merged.category, merged.status, merged.linked_task_id, merged.tags, now, id, userId)
    .run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM parked_thoughts WHERE id = ?')
    .bind(id)
    .first<ThoughtRow>();
  return c.json({ thought: row ? toClient(row) : null });
});

parkedThoughtsRoutes.delete('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const result = await c.env.APP_DB.prepare('DELETE FROM parked_thoughts WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .run();
  if (!result.meta.changes) return c.json({ error: 'Not found' }, 404);
  return c.json({ success: true });
});

// DELETE /data/parked-thoughts - clear all for the user (matches clearAllThoughts)
parkedThoughtsRoutes.delete('/', async (c) => {
  const userId = c.get('userId');
  await c.env.APP_DB.prepare('DELETE FROM parked_thoughts WHERE user_id = ?').bind(userId).run();
  return c.json({ success: true });
});

export default parkedThoughtsRoutes;
