import { Hono } from 'hono';
import { Bindings, Variables } from '../types';
import { generateAIInsights } from '../services/ai/groq';
import { resolveModel } from '../services/modelConfig';

const insightsRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

/**
 * Moved from Supabase to D1. The old version queried `tasks`/`focus_sessions`
 * by a `date_key` / `duration_min` column neither table actually has (the
 * real schema, confirmed via direct inspection this session, uses
 * `due_date` / `duration_minutes`) - this endpoint was already broken in
 * production. `events_ledger` and `time_blocks` never existed either, same
 * pattern as the rest of this migration; mood/energy/reflection/calendar
 * stats are reported as unavailable rather than faked.
 */
insightsRoutes.post('/memory', async (c) => {
  const userId = c.get('userId');
  const daysBack = parseInt(c.req.query('days') || '7');

  if (!userId) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  try {
    const db = c.env.APP_DB;
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - daysBack);
    const startKey = startDate.toISOString().split('T')[0];
    const endKey = endDate.toISOString().split('T')[0];

    const { results: tasks } = await db
      .prepare('SELECT status FROM tasks WHERE user_id = ? AND due_date >= ? AND due_date <= ? AND deleted_at IS NULL')
      .bind(userId, startKey, endKey)
      .all<{ status: string }>();

    const completedTasks = tasks.filter((t) => t.status === 'completed').length;
    const totalTasks = tasks.length;
    const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    const { results: focusSessions } = await db
      .prepare('SELECT duration_minutes FROM focus_sessions WHERE user_id = ? AND created_at >= ? AND created_at <= ?')
      .bind(userId, startDate.toISOString(), endDate.toISOString())
      .all<{ duration_minutes: number | null }>();

    const totalFocusMinutes = focusSessions.reduce((acc, s) => acc + (s.duration_minutes || 0), 0);
    const avgFocusPerDay = Math.round(totalFocusMinutes / daysBack);

    let aiInsights = {
      summary: "You're building a steady rhythm — keep it up!",
      energyPattern: null,
      suggestions: [] as string[],
    };

    if (c.env.GROQ_API_KEY) {
      const insightsModel = await resolveModel(db, 'insights');
      aiInsights = await generateAIInsights(
        c.env.GROQ_API_KEY,
        {
          completedTasks,
          totalTasks,
          completionRate,
          totalFocusMinutes,
          avgFocusPerDay,
          avgMood: 'N/A',
          avgEnergy: 'N/A',
          reflectionCount: 0,
          busyDays: 0,
        },
        daysBack,
        insightsModel
      );
    }

    return c.json({
      period: `${daysBack} days`,
      stats: {
        tasks: { total: totalTasks, completed: completedTasks, completionRate: `${completionRate}%` },
        focus: { totalMinutes: totalFocusMinutes, avgPerDay: avgFocusPerDay, sessionCount: focusSessions.length },
        wellbeing: { avgMood: 'N/A', avgEnergy: 'N/A', checkInCount: 0 },
        reflection: { count: 0 },
        calendar: { busyDays: 0, totalBlocks: 0 },
      },
      insights: aiInsights,
      generatedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('[Insights] Error:', error);
    return c.json({ error: error.message }, 500);
  }
});

export default insightsRoutes;
