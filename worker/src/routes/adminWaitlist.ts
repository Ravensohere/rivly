import { Hono } from 'hono';
import { Bindings, Variables } from '../types';
import { requireAdmin } from '../middleware/admin';

const adminWaitlistRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface WaitlistRow {
  id: string;
  email: string;
  status: string;
  motivation: string | null;
  user_type: string | null;
  phone: string | null;
  joined_at: string;
  user_id: string | null;
  approved_by: string | null;
  approved_at: string | null;
}

// GET /admin/waitlist - list all entries. Admin-only, derived from the
// server-verified session (requireAdmin), never a client-asserted role -
// closes the real gap found this session: the frontend's admin check was
// previously client-side only (AdminDashboard.tsx checking user.email),
// which never actually protected the underlying write.
adminWaitlistRoutes.get('/', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  const { results } = await c.env.APP_DB.prepare('SELECT * FROM waitlist ORDER BY joined_at DESC').all<WaitlistRow>();
  return c.json({ entries: results });
});

// PATCH /admin/waitlist/:id - update status (approve/reject/revert to pending)
adminWaitlistRoutes.patch('/:id', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  const id = c.req.param('id');
  const body = await c.req.json() as { status: 'pending' | 'approved' | 'rejected'; approved_by?: string | null };

  if (!['pending', 'approved', 'rejected'].includes(body.status)) {
    return c.json({ error: 'Invalid status' }, 400);
  }

  const approvedBy = body.status === 'approved' ? (body.approved_by ?? c.get('userEmail') ?? 'admin') : null;
  const approvedAt = body.status === 'approved' ? new Date().toISOString() : null;

  const result = await c.env.APP_DB.prepare(
    'UPDATE waitlist SET status = ?, approved_by = ?, approved_at = ? WHERE id = ?'
  )
    .bind(body.status, approvedBy, approvedAt, id)
    .run();

  if (!result.meta.changes) return c.json({ error: 'Not found' }, 404);

  const row = await c.env.APP_DB.prepare('SELECT * FROM waitlist WHERE id = ?').bind(id).first<WaitlistRow>();
  return c.json({ entry: row });
});

// DELETE /admin/waitlist/:id - removes the waitlist entry and, if it was
// ever linked to an account, the account itself (cascades to session/
// account/profiles/tasks/etc via the FK ON DELETE CASCADE already in the
// schema). Replaces the old admin_delete_user Postgres RPC.
adminWaitlistRoutes.delete('/:id', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  const id = c.req.param('id');
  const row = await c.env.APP_DB.prepare('SELECT user_id FROM waitlist WHERE id = ?').bind(id).first<{ user_id: string | null }>();
  if (!row) return c.json({ error: 'Not found' }, 404);

  const statements = [c.env.APP_DB.prepare('DELETE FROM waitlist WHERE id = ?').bind(id)];
  if (row.user_id) {
    statements.push(c.env.APP_DB.prepare('DELETE FROM user WHERE id = ?').bind(row.user_id));
  }
  await c.env.APP_DB.batch(statements);

  return c.json({ success: true });
});

export default adminWaitlistRoutes;
