import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

const taskRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface TaskRow {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  status: string | null;
  priority: string | null;
  due_date: string | null;
  estimated_duration: number | null;
  actual_duration: number | null;
  tags: string;
  linked_block_id: string | null;
  tag: string | null;
  reminder: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function toClient(row: TaskRow) {
  return { ...row, tags: JSON.parse(row.tags || '[]') };
}

// GET /tasks?date=YYYY-MM-DD
taskRoutes.get('/', async (c) => {
  const userId = c.get('userId');
  const dateKey = c.req.query('date');

  const sql = dateKey
    ? 'SELECT * FROM tasks WHERE user_id = ? AND due_date = ? AND deleted_at IS NULL ORDER BY created_at DESC'
    : 'SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC';
  const binds = dateKey ? [userId, dateKey] : [userId];

  const { results } = await c.env.APP_DB.prepare(sql).bind(...binds).all<TaskRow>();
  return c.json({ tasks: results.map(toClient) });
});

// POST /tasks
taskRoutes.post('/', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json();
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  await c.env.APP_DB.prepare(
    `INSERT INTO tasks (id, user_id, title, description, status, priority, due_date,
       estimated_duration, actual_duration, tags, linked_block_id, tag, reminder, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      userId,
      body.title,
      body.description ?? null,
      body.status ?? 'pending',
      body.priority ?? null,
      body.due_date ?? null,
      body.estimated_duration ?? null,
      body.actual_duration ?? null,
      JSON.stringify(body.tags ?? []),
      body.linked_block_id ?? null,
      body.tag ?? null,
      body.reminder ?? null,
      now,
      now
    )
    .run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<TaskRow>();
  return c.json({ task: row ? toClient(row) : null });
});

// PATCH /tasks/:id
taskRoutes.patch('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const body = await c.req.json();

  const existing = await c.env.APP_DB.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .first<TaskRow>();
  if (!existing) return c.json({ error: 'Not found' }, 404);

  const merged = {
    title: body.title ?? existing.title,
    description: body.description ?? existing.description,
    status: body.status ?? existing.status,
    priority: body.priority ?? existing.priority,
    due_date: body.due_date ?? existing.due_date,
    estimated_duration: body.estimated_duration ?? existing.estimated_duration,
    actual_duration: body.actual_duration ?? existing.actual_duration,
    tags: body.tags !== undefined ? JSON.stringify(body.tags) : existing.tags,
    linked_block_id: body.linked_block_id ?? existing.linked_block_id,
    tag: body.tag ?? existing.tag,
    reminder: body.reminder ?? existing.reminder,
  };

  await c.env.APP_DB.prepare(
    `UPDATE tasks SET title=?, description=?, status=?, priority=?, due_date=?, estimated_duration=?,
       actual_duration=?, tags=?, linked_block_id=?, tag=?, reminder=?, updated_at=?
     WHERE id = ? AND user_id = ?`
  )
    .bind(
      merged.title,
      merged.description,
      merged.status,
      merged.priority,
      merged.due_date,
      merged.estimated_duration,
      merged.actual_duration,
      merged.tags,
      merged.linked_block_id,
      merged.tag,
      merged.reminder,
      new Date().toISOString(),
      id,
      userId
    )
    .run();

  const row = await c.env.APP_DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<TaskRow>();
  return c.json({ task: row ? toClient(row) : null });
});

// DELETE /tasks/:id - soft delete, matching the deleted_at column already in the schema.
taskRoutes.delete('/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');

  const result = await c.env.APP_DB.prepare(
    'UPDATE tasks SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL'
  )
    .bind(new Date().toISOString(), id, userId)
    .run();

  if (!result.meta.changes) return c.json({ error: 'Not found' }, 404);
  return c.json({ success: true });
});

export default taskRoutes;
