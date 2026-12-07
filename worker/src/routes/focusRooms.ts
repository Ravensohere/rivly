import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

const focusRoomsRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

// A member who hasn't polled/heartbeat in this long is treated as gone -
// this is what replaces the old (never-working) join_focus_room/
// leave_focus_room RPC pair's counter: a real row with a freshness window
// instead of an increment/decrement that drifts if a client disconnects
// without calling leave.
const STALE_AFTER_MS = 2 * 60 * 1000;

interface RoomRow {
  id: string;
  name: string;
  emoji: string;
  description: string | null;
  timer_end_at: string | null;
  active_users: number;
}

// GET /data/focus-rooms - list rooms with live counts. The frontend polls
// this on an interval instead of the Supabase realtime channel it used to
// subscribe to (D1/Workers has no equivalent to postgres_changes).
focusRoomsRoutes.get('/', async (c) => {
  const staleCutoff = new Date(Date.now() - STALE_AFTER_MS).toISOString();
  const { results } = await c.env.APP_DB.prepare(
    `SELECT r.id, r.name, r.emoji, r.description, r.timer_end_at,
            (SELECT COUNT(*) FROM focus_room_members m WHERE m.room_id = r.id AND m.last_seen_at > ?) AS active_users
     FROM focus_rooms r ORDER BY r.name ASC`
  )
    .bind(staleCutoff)
    .all<RoomRow>();
  return c.json({ rooms: results });
});

// POST /data/focus-rooms/:id/join
focusRoomsRoutes.post('/:id/join', async (c) => {
  const userId = c.get('userId');
  const roomId = c.req.param('id');
  const now = new Date().toISOString();

  // Leave any other room first - a user is only ever in one room at a time,
  // matching the frontend's "leave previous room" behavior.
  await c.env.APP_DB.batch([
    c.env.APP_DB.prepare('DELETE FROM focus_room_members WHERE user_id = ? AND room_id != ?').bind(userId, roomId),
    c.env.APP_DB.prepare(
      `INSERT INTO focus_room_members (room_id, user_id, joined_at, last_seen_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(room_id, user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`
    ).bind(roomId, userId, now, now),
  ]);

  return c.json({ success: true });
});

// POST /data/focus-rooms/:id/heartbeat - call periodically while in a room so
// the membership row doesn't go stale and get excluded from active_users.
focusRoomsRoutes.post('/:id/heartbeat', async (c) => {
  const userId = c.get('userId');
  const roomId = c.req.param('id');
  await c.env.APP_DB.prepare(
    'UPDATE focus_room_members SET last_seen_at = ? WHERE room_id = ? AND user_id = ?'
  )
    .bind(new Date().toISOString(), roomId, userId)
    .run();
  return c.json({ success: true });
});

// POST /data/focus-rooms/:id/leave
focusRoomsRoutes.post('/:id/leave', async (c) => {
  const userId = c.get('userId');
  const roomId = c.req.param('id');
  await c.env.APP_DB.prepare('DELETE FROM focus_room_members WHERE room_id = ? AND user_id = ?')
    .bind(roomId, userId)
    .run();
  return c.json({ success: true });
});

export default focusRoomsRoutes;
