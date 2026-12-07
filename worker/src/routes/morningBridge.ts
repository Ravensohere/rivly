import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

const morningBridgeRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface SettingsRow {
  user_id: string;
  is_enabled: number;
  window_start: string | null;
  window_end: string | null;
}
interface StepRow {
  id: string;
  user_id: string;
  title: string;
  subtitle: string | null;
  step_type: string;
  duration_minutes: number;
  action_kind: string;
  sort_order: number;
  is_active: number;
}

// GET /data/morning-bridge/settings - returns settings + active steps together,
// matching how the frontend hook reads them as one logical unit.
morningBridgeRoutes.get('/settings', async (c) => {
  const userId = c.get('userId');
  const settings = await c.env.APP_DB.prepare('SELECT * FROM morning_bridge_settings WHERE user_id = ?')
    .bind(userId)
    .first<SettingsRow>();
  const { results: steps } = await c.env.APP_DB.prepare(
    'SELECT * FROM morning_bridge_steps WHERE user_id = ? AND is_active = 1 ORDER BY sort_order ASC'
  )
    .bind(userId)
    .all<StepRow>();

  return c.json({
    settings: settings ? { ...settings, is_enabled: !!settings.is_enabled } : null,
    steps: steps.map((s) => ({ ...s, is_active: !!s.is_active })),
  });
});

// PUT /data/morning-bridge/settings - upserts settings and replaces the step list,
// matching the frontend's "delete old and insert new" save behavior.
morningBridgeRoutes.put('/settings', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json() as {
    is_enabled: boolean;
    window_start?: string | null;
    window_end?: string | null;
    steps: Array<{ title: string; subtitle?: string | null; step_type: string; duration_minutes: number; action_kind: string }>;
  };

  await c.env.APP_DB.batch([
    c.env.APP_DB.prepare(
      `INSERT INTO morning_bridge_settings (user_id, is_enabled, window_start, window_end)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET is_enabled=excluded.is_enabled, window_start=excluded.window_start, window_end=excluded.window_end`
    ).bind(userId, body.is_enabled ? 1 : 0, body.window_start ?? null, body.window_end ?? null),
    c.env.APP_DB.prepare('DELETE FROM morning_bridge_steps WHERE user_id = ?').bind(userId),
    ...body.steps.map((s, index) =>
      c.env.APP_DB.prepare(
        `INSERT INTO morning_bridge_steps (id, user_id, title, subtitle, step_type, duration_minutes, action_kind, sort_order, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).bind(crypto.randomUUID(), userId, s.title, s.subtitle ?? null, s.step_type, s.duration_minutes, s.action_kind, index)
    ),
  ]);

  return c.json({ success: true });
});

export default morningBridgeRoutes;
