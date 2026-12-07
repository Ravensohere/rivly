import { Hono } from 'hono';
import { Bindings, Variables } from '../types';
import { requireAdmin } from '../middleware/admin';
import { ACTIVITY_TRACKING_STARTED } from '../config/constants';

const adminRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

/**
 * Every endpoint below was rewritten this session from Supabase queries
 * against `events_ledger` and `supabase.auth.admin.listUsers()`.
 * `events_ledger` never existed on production Supabase (confirmed via
 * direct inspection) - every one of these 8 endpoints has always returned
 * zero/empty in production, not "real analytics that needed migrating".
 *
 * Each query below is now one of two honest kinds:
 *  - REAL, FULL HISTORY: computed directly from a table that has existed
 *    and been written to since real usage began (user, tasks, events,
 *    focus_sessions, credit_transactions, waitlist, user_subscriptions).
 *  - REAL, TRACKING-BOUNDED: computed from `activity_events`
 *    (migrations_app/0006_activity_events.sql), which only started
 *    recording on ACTIVITY_TRACKING_STARTED. Responses that depend on it
 *    say so explicitly via `trackingStartedAt` - never implied as longer
 *    history than actually exists.
 * Nothing here is fabricated; a feature with no real signal at all
 * (onboarding check-in, for instance) is reported as "not tracked", not a
 * made-up number.
 */

async function approvedUserIds(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare(`SELECT u.id FROM user u JOIN waitlist w ON w.email = u.email WHERE w.status = 'approved'`)
    .all<{ id: string }>();
  return results.map((r) => r.id);
}

function inClause(ids: string[]): { sql: string; binds: string[] } {
  if (ids.length === 0) return { sql: '(?)', binds: ['__none__'] };
  return { sql: `(${ids.map(() => '?').join(',')})`, binds: ids };
}

// GET /admin/stats - Overall platform metrics
adminRoutes.get('/stats', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  try {
    const db = c.env.APP_DB;
    const now = new Date();
    const todayKey = now.toISOString().slice(0, 10);
    const weekAgoIso = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const monthAgoIso = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

    const approved = await approvedUserIds(db);
    const { sql: inSql, binds: inBinds } = inClause(approved);

    // Active-user counts: real, but bounded by when activity_events started.
    const dauRow = await db
      .prepare(`SELECT COUNT(DISTINCT user_id) as n FROM activity_events WHERE user_id IN ${inSql} AND created_at >= ?`)
      .bind(...inBinds, todayKey)
      .first<{ n: number }>();
    const wauRow = await db
      .prepare(`SELECT COUNT(DISTINCT user_id) as n FROM activity_events WHERE user_id IN ${inSql} AND created_at >= ?`)
      .bind(...inBinds, weekAgoIso)
      .first<{ n: number }>();
    const mauRow = await db
      .prepare(`SELECT COUNT(DISTINCT user_id) as n FROM activity_events WHERE user_id IN ${inSql} AND created_at >= ?`)
      .bind(...inBinds, monthAgoIso)
      .first<{ n: number }>();

    // Full-history real metrics from the actual data tables.
    const focusRow = await db
      .prepare(
        `SELECT COUNT(*) as sessions, COALESCE(SUM(duration_minutes),0) as minutes, COUNT(DISTINCT user_id) as users
         FROM focus_sessions WHERE user_id IN ${inSql} AND created_at >= ?`
      )
      .bind(...inBinds, weekAgoIso)
      .first<{ sessions: number; minutes: number; users: number }>();

    const tasksCreatedRow = await db
      .prepare(`SELECT COUNT(*) as n FROM tasks WHERE user_id IN ${inSql} AND created_at >= ?`)
      .bind(...inBinds, weekAgoIso)
      .first<{ n: number }>();
    const tasksCompletedRow = await db
      .prepare(`SELECT COUNT(*) as n FROM tasks WHERE user_id IN ${inSql} AND created_at >= ? AND status = 'completed'`)
      .bind(...inBinds, weekAgoIso)
      .first<{ n: number }>();

    const waitlistRows = await db.prepare('SELECT status FROM waitlist').all<{ status: string }>();
    const waitlistStats = {
      total: waitlistRows.results.length,
      approved: waitlistRows.results.filter((w) => w.status === 'approved').length,
      pending: waitlistRows.results.filter((w) => w.status === 'pending').length,
      rejected: waitlistRows.results.filter((w) => w.status === 'rejected').length,
    };

    const creditsRow = await db
      .prepare('SELECT COALESCE(SUM(credits_balance),0) as total, COUNT(*) as n FROM profiles')
      .first<{ total: number; n: number }>();

    const proRow = await db
      .prepare("SELECT COUNT(*) as n FROM user_subscriptions WHERE status = 'active'")
      .first<{ n: number }>();

    const totalUsersRow = await db.prepare('SELECT COUNT(*) as n FROM user').first<{ n: number }>();

    const tasksCreated = tasksCreatedRow?.n ?? 0;
    const tasksCompleted = tasksCompletedRow?.n ?? 0;
    const completionRate = tasksCreated ? Math.round((tasksCompleted / tasksCreated) * 100) : 0;

    return c.json({
      timestamp: new Date().toISOString(),
      trackingStartedAt: ACTIVITY_TRACKING_STARTED,
      users: {
        total: totalUsersRow?.n ?? 0,
        dau: dauRow?.n ?? 0,
        wau: wauRow?.n ?? 0,
        mau: mauRow?.n ?? 0,
        proUsers: proRow?.n ?? 0,
        waitlistApproved: waitlistStats.approved,
        note: 'dau/wau/mau are real but only reflect activity since trackingStartedAt',
      },
      engagement: {
        focusSessions: {
          total: focusRow?.sessions ?? 0,
          totalMinutes: focusRow?.minutes ?? 0,
          avgMinutesPerSession: focusRow?.sessions ? Math.round((focusRow.minutes ?? 0) / focusRow.sessions) : 0,
          usersWithFocus: focusRow?.users ?? 0,
        },
        tasks: { created: tasksCreated, completed: tasksCompleted, completionRate: `${completionRate}%` },
      },
      credits: {
        totalDistributed: creditsRow?.total ?? 0,
        avgPerUser: creditsRow?.n ? Math.round((creditsRow.total ?? 0) / creditsRow.n) : 0,
      },
      waitlist: waitlistStats,
    });
  } catch (error: any) {
    console.error('[Admin Stats] Error:', error);
    return c.json({ error: error.message }, 500);
  }
});

// GET /admin/user-timeline - Daily activity over time
adminRoutes.get('/user-timeline', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  try {
    const db = c.env.APP_DB;
    const days = parseInt(c.req.query('days') || '30');
    const startIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    // Real, full-history signals - no activity_events dependency.
    const { results: taskRows } = await db
      .prepare(`SELECT substr(created_at,1,10) as d, COUNT(*) as n FROM tasks WHERE created_at >= ? GROUP BY d`)
      .bind(startIso)
      .all<{ d: string; n: number }>();
    const { results: focusRows } = await db
      .prepare(`SELECT substr(created_at,1,10) as d, COUNT(*) as n FROM focus_sessions WHERE created_at >= ? GROUP BY d`)
      .bind(startIso)
      .all<{ d: string; n: number }>();
    // Tracking-bounded signal.
    const { results: activityRows } = await db
      .prepare(`SELECT substr(created_at,1,10) as d, COUNT(DISTINCT user_id) as users, COUNT(*) as n FROM activity_events WHERE created_at >= ? GROUP BY d`)
      .bind(startIso)
      .all<{ d: string; users: number; n: number }>();

    const byDate: Record<string, { activeUsers: number; totalEvents: number; focusSessions: number; tasksCreated: number }> = {};
    for (const row of activityRows) byDate[row.d] = { activeUsers: row.users, totalEvents: row.n, focusSessions: 0, tasksCreated: 0 };
    for (const row of focusRows) {
      byDate[row.d] = byDate[row.d] ?? { activeUsers: 0, totalEvents: 0, focusSessions: 0, tasksCreated: 0 };
      byDate[row.d].focusSessions = row.n;
    }
    for (const row of taskRows) {
      byDate[row.d] = byDate[row.d] ?? { activeUsers: 0, totalEvents: 0, focusSessions: 0, tasksCreated: 0 };
      byDate[row.d].tasksCreated = row.n;
    }

    const timeline = Object.entries(byDate)
      .map(([date, data]) => ({ date, ...data }))
      .sort((a, b) => a.date.localeCompare(b.date));

    return c.json({ trackingStartedAt: ACTIVITY_TRACKING_STARTED, timeline });
  } catch (error: any) {
    console.error('[Admin Timeline] Error:', error);
    return c.json({ error: error.message }, 500);
  }
});

// GET /admin/feature-adoption - Which features are being used (full history, no tracking table needed)
adminRoutes.get('/feature-adoption', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  try {
    const db = c.env.APP_DB;
    const weekAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    const totalUsersRow = await db.prepare('SELECT COUNT(*) as n FROM user').first<{ n: number }>();
    const totalUsers = totalUsersRow?.n ?? 0;

    const focusUsers = await db
      .prepare('SELECT COUNT(DISTINCT user_id) as n FROM focus_sessions WHERE created_at >= ?')
      .bind(weekAgoIso)
      .first<{ n: number }>();
    const taskUsers = await db
      .prepare('SELECT COUNT(DISTINCT user_id) as n FROM tasks WHERE created_at >= ?')
      .bind(weekAgoIso)
      .first<{ n: number }>();
    const eventUsers = await db
      .prepare('SELECT COUNT(DISTINCT user_id) as n FROM events WHERE created_at >= ?')
      .bind(weekAgoIso)
      .first<{ n: number }>();
    const thoughtUsers = await db
      .prepare('SELECT COUNT(DISTINCT user_id) as n FROM parked_thoughts WHERE created_at >= ?')
      .bind(weekAgoIso)
      .first<{ n: number }>();
    const calendarUsers = await db
      .prepare('SELECT COUNT(DISTINCT user_id) as n FROM google_calendar_connections')
      .first<{ n: number }>();

    const adoption = (n: number) => (totalUsers ? Math.round((n / totalUsers) * 100) : 0);

    return c.json({
      totalUsers,
      features: {
        focusTimer: { users: focusUsers?.n ?? 0, adoption: `${adoption(focusUsers?.n ?? 0)}%` },
        tasks: { users: taskUsers?.n ?? 0, adoption: `${adoption(taskUsers?.n ?? 0)}%` },
        calendarEvents: { users: eventUsers?.n ?? 0, adoption: `${adoption(eventUsers?.n ?? 0)}%` },
        parkedThoughts: { users: thoughtUsers?.n ?? 0, adoption: `${adoption(thoughtUsers?.n ?? 0)}%` },
        googleCalendarConnected: { users: calendarUsers?.n ?? 0, adoption: `${adoption(calendarUsers?.n ?? 0)}%` },
      },
    });
  } catch (error: any) {
    console.error('[Admin Feature Adoption] Error:', error);
    return c.json({ error: error.message }, 500);
  }
});

// GET /admin/voice-usage - Voice/AI command usage. Entirely tracking-bounded:
// there is no other real signal for Riva command/voice-session counts.
adminRoutes.get('/voice-usage', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  try {
    const db = c.env.APP_DB;
    const days = parseInt(c.req.query('days') || '30');
    const startIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const { results: events } = await db
      .prepare(
        `SELECT user_id, event_type, substr(created_at,1,10) as d, created_at FROM activity_events
         WHERE event_type IN ('riva_command','voice_session','morning_briefing') AND created_at >= ?
         ORDER BY created_at DESC`
      )
      .bind(startIso)
      .all<{ user_id: string; event_type: string; d: string; created_at: string }>();

    const voiceUsers = new Set(events.map((e) => e.user_id));
    const byDate: Record<string, { users: Set<string>; commands: number }> = {};
    const eventBreakdown: Record<string, number> = {};
    for (const e of events) {
      byDate[e.d] = byDate[e.d] ?? { users: new Set(), commands: 0 };
      byDate[e.d].users.add(e.user_id);
      byDate[e.d].commands++;
      eventBreakdown[e.event_type] = (eventBreakdown[e.event_type] || 0) + 1;
    }

    const timeline = Object.entries(byDate)
      .map(([date, data]) => ({ date, activeUsers: data.users.size, totalCommands: data.commands }))
      .sort((a, b) => a.date.localeCompare(b.date));

    return c.json({
      period: { start: startIso.slice(0, 10), days },
      trackingStartedAt: ACTIVITY_TRACKING_STARTED,
      summary: {
        totalCommands: events.length,
        uniqueUsers: voiceUsers.size,
        avgCommandsPerUser: voiceUsers.size ? Math.round(events.length / voiceUsers.size) : 0,
      },
      eventTypes: eventBreakdown,
      timeline,
    });
  } catch (error: any) {
    console.error('[Admin Voice Usage] Error:', error);
    return c.json({ error: error.message }, 500);
  }
});

// GET /admin/credit-usage - Real credit ledger analytics, from
// credit_transactions directly (more accurate than the old metadata-guessing
// approach ever was - this table records every real charge).
adminRoutes.get('/credit-usage', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  try {
    const db = c.env.APP_DB;
    const { results: profiles } = await db
      .prepare('SELECT user_id, credits_balance, subscription_tier FROM profiles ORDER BY credits_balance DESC')
      .all<{ user_id: string; credits_balance: number; subscription_tier: string }>();

    const { results: deductions } = await db
      .prepare(
        `SELECT user_id, feature_used, credits_used, created_at FROM credit_transactions
         WHERE status = 'settled' ORDER BY created_at DESC LIMIT 1000`
      )
      .all<{ user_id: string; feature_used: string; credits_used: number; created_at: string }>();

    const byAction: Record<string, { count: number; credits: number }> = {};
    for (const d of deductions) {
      const action = d.feature_used || 'unknown';
      byAction[action] = byAction[action] ?? { count: 0, credits: 0 };
      byAction[action].count++;
      byAction[action].credits += d.credits_used || 0;
    }

    const creditDistribution = {
      zero: profiles.filter((p) => p.credits_balance === 0).length,
      low: profiles.filter((p) => p.credits_balance > 0 && p.credits_balance <= 100).length,
      medium: profiles.filter((p) => p.credits_balance > 100 && p.credits_balance <= 500).length,
      high: profiles.filter((p) => p.credits_balance > 500).length,
    };

    const totalCredits = profiles.reduce((acc, p) => acc + (p.credits_balance || 0), 0);
    const proUsers = profiles.filter((p) => p.subscription_tier && p.subscription_tier !== 'free').length;

    return c.json({
      summary: {
        totalCreditsInCirculation: totalCredits,
        totalUsers: profiles.length,
        proUsers,
        avgCreditsPerUser: profiles.length ? Math.round(totalCredits / profiles.length) : 0,
      },
      distribution: creditDistribution,
      topActions: byAction,
      recentDeductions: deductions.slice(0, 20).map((d) => ({
        userId: d.user_id,
        action: d.feature_used || 'unknown',
        amount: d.credits_used || 0,
        timestamp: d.created_at,
      })),
    });
  } catch (error: any) {
    console.error('[Admin Credit Usage] Error:', error);
    return c.json({ error: error.message }, 500);
  }
});

// GET /admin/user-cohorts - New vs returning. "Returning" is tracking-bounded
// (needs activity_events); "new" (signup week) is real full-history.
adminRoutes.get('/user-cohorts', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  try {
    const db = c.env.APP_DB;
    const days = parseInt(c.req.query('days') || '30');

    const { results: users } = await db.prepare('SELECT id, createdAt FROM user').all<{ id: string; createdAt: string }>();
    const { results: activity } = await db
      .prepare('SELECT user_id, substr(created_at,1,10) as d FROM activity_events')
      .all<{ user_id: string; d: string }>();

    const activeDatesByUser: Record<string, Set<string>> = {};
    for (const a of activity) {
      activeDatesByUser[a.user_id] = activeDatesByUser[a.user_id] ?? new Set();
      activeDatesByUser[a.user_id].add(a.d);
    }

    const cohorts: Record<string, { new: number; returning: number; total: number }> = {};
    const now = Date.now();
    for (let i = 0; i < days; i += 7) {
      const weekStart = new Date(now - (days - i) * 24 * 60 * 60 * 1000);
      const weekKey = weekStart.toISOString().slice(0, 10);
      const weekEnd = new Date(weekStart.getTime() + 6 * 24 * 60 * 60 * 1000);
      const weekEndKey = weekEnd.toISOString().slice(0, 10);

      const newInWeek = users.filter((u) => {
        const signupDate = u.createdAt.slice(0, 10);
        return signupDate >= weekKey && signupDate <= weekEndKey;
      }).length;

      const returningInWeek = users.filter((u) => {
        const dates = activeDatesByUser[u.id];
        if (!dates) return false;
        const signupDate = u.createdAt.slice(0, 10);
        return signupDate < weekKey && [...dates].some((d) => d >= weekKey && d <= weekEndKey);
      }).length;

      cohorts[weekKey] = { new: newInWeek, returning: returningInWeek, total: newInWeek + returningInWeek };
    }

    return c.json({
      period: { days },
      trackingStartedAt: ACTIVITY_TRACKING_STARTED,
      note: '"new" is real full signup history; "returning" only reflects activity since trackingStartedAt',
      cohorts: Object.entries(cohorts).map(([week, data]) => ({ week, ...data })),
    });
  } catch (error: any) {
    console.error('[Admin User Cohorts] Error:', error);
    return c.json({ error: error.message }, 500);
  }
});

// GET /admin/errors - Error tracking. Entirely tracking-bounded: no error
// tracking existed anywhere before worker/src/services/activity.ts.
adminRoutes.get('/errors', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  try {
    const db = c.env.APP_DB;
    const days = parseInt(c.req.query('days') || '7');
    const startIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const { results: errors } = await db
      .prepare(
        `SELECT user_id, metadata, created_at FROM activity_events
         WHERE event_type = 'error' AND created_at >= ? ORDER BY created_at DESC LIMIT 100`
      )
      .bind(startIso)
      .all<{ user_id: string; metadata: string | null; created_at: string }>();

    const errorTypes: Record<string, number> = {};
    const parsed = errors.map((e) => {
      const meta = e.metadata ? JSON.parse(e.metadata) : {};
      const type = meta.error_type || 'unknown';
      errorTypes[type] = (errorTypes[type] || 0) + 1;
      return { userId: e.user_id, type, message: meta.message || 'No message', timestamp: e.created_at };
    });

    return c.json({
      period: { start: startIso.slice(0, 10), days },
      trackingStartedAt: ACTIVITY_TRACKING_STARTED,
      totalErrors: parsed.length,
      byType: errorTypes,
      recentErrors: parsed.slice(0, 20),
    });
  } catch (error: any) {
    console.error('[Admin Errors] Error:', error);
    return c.json({ error: error.message }, 500);
  }
});

// GET /admin/funnel - Onboarding funnel. Each stage uses a real signal where
// one exists; a stage with none is marked notTracked instead of guessed.
adminRoutes.get('/funnel', async (c) => {
  const authError = requireAdmin(c);
  if (authError) return authError;

  try {
    const db = c.env.APP_DB;
    const days = parseInt(c.req.query('days') || '30');
    const startIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const waitlistRows = await db.prepare('SELECT status FROM waitlist').all<{ status: string }>();
    const waitlistApproved = waitlistRows.results.filter((w) => w.status === 'approved').length;

    const { results: newUsers } = await db
      .prepare('SELECT id FROM user WHERE createdAt >= ? LIMIT 500')
      .bind(startIso)
      .all<{ id: string }>();
    const userIds = newUsers.map((u) => u.id);
    const totalSignups = userIds.length;

    if (totalSignups === 0) {
      return c.json({ period: { start: startIso.slice(0, 10), days }, totalSignups: 0, waitlistApproved, funnel: [] });
    }

    const { sql: inSql, binds: inBinds } = inClause(userIds);
    const createdTask = await db.prepare(`SELECT COUNT(DISTINCT user_id) as n FROM tasks WHERE user_id IN ${inSql}`).bind(...inBinds).first<{ n: number }>();
    const usedFocus = await db.prepare(`SELECT COUNT(DISTINCT user_id) as n FROM focus_sessions WHERE user_id IN ${inSql}`).bind(...inBinds).first<{ n: number }>();
    const usedVoice = await db
      .prepare(`SELECT COUNT(DISTINCT user_id) as n FROM activity_events WHERE user_id IN ${inSql} AND event_type = 'riva_command'`)
      .bind(...inBinds)
      .first<{ n: number }>();

    const pct = (n: number) => (totalSignups ? `${Math.round((n / totalSignups) * 100)}%` : '0%');

    return c.json({
      period: { start: startIso.slice(0, 10), days },
      totalSignups,
      waitlistApproved,
      trackingStartedAt: ACTIVITY_TRACKING_STARTED,
      funnel: [
        { stage: 'Sign Up', users: totalSignups, conversion: '100%' },
        { stage: 'Created Task', users: createdTask?.n ?? 0, conversion: pct(createdTask?.n ?? 0) },
        { stage: 'Used Focus Timer', users: usedFocus?.n ?? 0, conversion: pct(usedFocus?.n ?? 0) },
        { stage: 'Did Check-In', users: 0, conversion: 'not tracked', notTracked: true },
        { stage: 'Used Voice AI', users: usedVoice?.n ?? 0, conversion: pct(usedVoice?.n ?? 0) },
      ],
    });
  } catch (error: any) {
    console.error('[Admin Funnel] Error:', error);
    return c.json({ error: error.message }, 500);
  }
});

export default adminRoutes;
