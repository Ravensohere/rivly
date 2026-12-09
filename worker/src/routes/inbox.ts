import { Hono } from 'hono';
import { Bindings, Variables } from '../types';
import {
  scanInboxForUser,
  mapSuggestionToTask,
  type ScanDeps,
  type SuggestionRow,
} from '../services/inboxScan';
import {
  getFreshAccessToken,
  fetchGmailCandidates,
  fetchCalendarCandidates,
  hasGmailScope,
  hasGmailSendScope,
  fetchGmailSent,
  normalizeSentMessage,
  gmailFailureHint,
} from '../services/google';
import { extractSuggestions } from '../services/ai/inboxExtract';
import {
  DEFAULT_INBOX_CATEGORIES,
  INBOX_CATEGORIES,
  isInboxCategory,
  sanitizeCategories,
} from '../config/inboxCategories';

const inboxRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface ConnectionRow {
  access_token: string | null;
  refresh_token: string | null;
  expires_at: string | null;
  scope: string | null;
}
interface ScanStateRow {
  last_scanned_at: string | null;
  enabled: number;
  categories: string | null;
}

export function buildScanDeps(env: Bindings, userId: string): ScanDeps {
  const db = env.APP_DB;
  return {
    getConnection: async () => {
      const row = await db
        .prepare('SELECT access_token, refresh_token, expires_at, scope FROM google_calendar_connections WHERE user_id = ?')
        .bind(userId)
        .first<ConnectionRow>();
      return row || null;
    },
    getScanState: async () => {
      const row = await db
        .prepare('SELECT last_scanned_at, enabled, categories FROM inbox_scan_state WHERE user_id = ?')
        .bind(userId)
        .first<ScanStateRow>();
      if (!row) return { last_scanned_at: null, enabled: false, categories: null };
      return {
        last_scanned_at: row.last_scanned_at,
        enabled: !!row.enabled,
        categories: row.categories ? JSON.parse(row.categories) : null,
      };
    },
    getFreshToken: (conn) => getFreshAccessToken(env, conn as any),
    fetchGmail: (t, cats) => fetchGmailCandidates(t, cats),
    fetchCalendar: (t) => fetchCalendarCandidates(t),
    extract: (items, cats) => extractSuggestions(env.GROQ_API_KEY, items, cats),
    upsertSuggestions: async (rows: SuggestionRow[]) => {
      for (const row of rows) {
        await db
          .prepare(
            `INSERT INTO task_suggestions (id, user_id, source, source_ref, title, category, due_at, amount, snippet, sender, confidence, meeting_url, starts_at, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
             ON CONFLICT(user_id, source_ref) DO NOTHING`
          )
          .bind(
            row.id || crypto.randomUUID(),
            row.user_id,
            row.source,
            row.source_ref,
            row.title,
            row.category,
            row.due_at,
            row.amount,
            row.snippet,
            row.sender,
            row.confidence,
            row.meeting_url,
            row.starts_at
          )
          .run();
      }
    },
    saveTokens: async (uid, accessToken, expiresAt) => {
      await db
        .prepare('UPDATE google_calendar_connections SET access_token = ?, expires_at = ? WHERE user_id = ?')
        .bind(accessToken, expiresAt, uid)
        .run();
    },
    setLastScanned: async (uid, iso) => {
      await db
        .prepare(
          `INSERT INTO inbox_scan_state (user_id, last_scanned_at) VALUES (?, ?)
           ON CONFLICT(user_id) DO UPDATE SET last_scanned_at = excluded.last_scanned_at`
        )
        .bind(uid, iso)
        .run();
    },
    now: () => new Date(),
  };
}

inboxRoutes.get('/status', async (c) => {
  const userId = c.get('userId');
  try {
    const conn = await c.env.APP_DB.prepare('SELECT scope FROM google_calendar_connections WHERE user_id = ?')
      .bind(userId)
      .first<{ scope: string | null }>();
    const state = await c.env.APP_DB.prepare('SELECT enabled, categories, last_scanned_at FROM inbox_scan_state WHERE user_id = ?')
      .bind(userId)
      .first<ScanStateRow>();

    // state.categories is a raw DB string (previously JSON.stringify'd, but legacy/corrupt
    // rows can hold non-JSON text) - a bad JSON.parse here must not take down the whole route.
    let parsedCategories: unknown = null;
    if (state?.categories) {
      try {
        parsedCategories = JSON.parse(state.categories);
      } catch {
        parsedCategories = null;
      }
    }

    // A connection with *some* Gmail scope history (it once requested gmail.*) but missing
    // either of the current scopes means the user connected under the old gmail.readonly
    // grant (or send-only) and must re-consent to unlock modify/send.
    const scopeStr = conn?.scope || '';
    const hasAnyGmailScopeHistory = scopeStr.includes('gmail.');
    const hasFullGmailScope = hasGmailScope(scopeStr) && hasGmailSendScope(scopeStr);

    return c.json({
      connected: !!conn,
      gmailConnected: !!conn && hasFullGmailScope,
      needsReconnect: !!conn && hasAnyGmailScopeHistory && !hasFullGmailScope,
      enabled: !!state?.enabled,
      categories: parsedCategories !== null ? sanitizeCategories(parsedCategories) : DEFAULT_INBOX_CATEGORIES,
      availableCategories: INBOX_CATEGORIES,
      lastScannedAt: state?.last_scanned_at ?? null,
    });
  } catch (e: any) {
    console.error('[inbox] status fetch failed:', e);
    return c.json({
      connected: false,
      gmailConnected: false,
      needsReconnect: false,
      enabled: false,
      categories: DEFAULT_INBOX_CATEGORIES,
      availableCategories: INBOX_CATEGORIES,
      lastScannedAt: null,
      error: 'Status check failed, try again',
    });
  }
});

inboxRoutes.post('/settings', async (c) => {
  const userId = c.get('userId');
  let body: any = {};
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid request body' }, 400);
  }

  const hasEnabled = body?.enabled !== undefined;
  const hasCategories = body?.categories !== undefined;
  if (!hasEnabled && !hasCategories) {
    return c.json({ error: 'Provide enabled and/or categories' }, 400);
  }

  if (hasEnabled && typeof body.enabled !== 'boolean') {
    return c.json({ error: 'enabled must be a boolean' }, 400);
  }

  let categoriesJson: string | null = null;
  if (hasCategories) {
    if (!Array.isArray(body.categories) || !body.categories.every(isInboxCategory)) {
      return c.json({ error: `categories must be an array of: ${INBOX_CATEGORIES.join(', ')}` }, 400);
    }
    const unique = [...new Set(body.categories as string[])];
    if (unique.length === 0) {
      return c.json({ error: 'Select at least one category' }, 400);
    }
    categoriesJson = JSON.stringify(unique);
  }

  const existing = await c.env.APP_DB.prepare('SELECT enabled, categories FROM inbox_scan_state WHERE user_id = ?')
    .bind(userId)
    .first<ScanStateRow>();

  const enabled = hasEnabled ? body.enabled : !!existing?.enabled;
  const categories = categoriesJson ?? existing?.categories ?? null;

  await c.env.APP_DB.prepare(
    `INSERT INTO inbox_scan_state (user_id, enabled, categories) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled, categories=excluded.categories`
  )
    .bind(userId, enabled ? 1 : 0, categories)
    .run();

  return c.json({ enabled: !!enabled, categories: sanitizeCategories(categories ? JSON.parse(categories) : null) });
});

inboxRoutes.post('/scan', async (c) => {
  const userId = c.get('userId');
  try {
    const result = await scanInboxForUser(buildScanDeps(c.env, userId), userId);
    return c.json(result);
  } catch (e: any) {
    console.error('[inbox] scan failed:', e);
    return c.json({
      status: 'token_failed',
      suggestionsAdded: 0,
      detail: 'Something went wrong while scanning. Try again in a moment.',
    });
  }
});

inboxRoutes.get('/suggestions', async (c) => {
  const userId = c.get('userId');
  const { results } = await c.env.APP_DB.prepare(
    "SELECT * FROM task_suggestions WHERE user_id = ? AND status = 'pending' ORDER BY due_at IS NULL, due_at ASC"
  )
    .bind(userId)
    .all();
  return c.json({ suggestions: results });
});

inboxRoutes.get('/sent', async (c) => {
  const userId = c.get('userId');
  try {
    const conn = await c.env.APP_DB.prepare(
      'SELECT access_token, refresh_token, expires_at, scope FROM google_calendar_connections WHERE user_id = ?'
    )
      .bind(userId)
      .first<ConnectionRow>();
    if (!conn) return c.json({ sent: [], connected: false, gmailConnected: false });
    if (!hasGmailScope(conn.scope)) return c.json({ sent: [], connected: true, gmailConnected: false });
    const fresh = await getFreshAccessToken(c.env, conn as any);
    if (!fresh) return c.json({ sent: [], connected: true, gmailConnected: true });
    const messages = await fetchGmailSent(fresh.accessToken);
    return c.json({ sent: messages.map(normalizeSentMessage), connected: true, gmailConnected: true });
  } catch (e: any) {
    console.error('[inbox] sent fetch failed:', e);
    return c.json({ sent: [], connected: true, gmailConnected: true, error: gmailFailureHint(e) });
  }
});

inboxRoutes.post('/suggestions/:id/accept', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');

  const suggestion = await c.env.APP_DB.prepare('SELECT * FROM task_suggestions WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .first<SuggestionRow>();
  if (!suggestion) return c.json({ error: 'Suggestion not found' }, 404);

  const taskRow = mapSuggestionToTask(suggestion as SuggestionRow);
  const now = new Date().toISOString();
  const taskId = crypto.randomUUID();

  await c.env.APP_DB.prepare(
    `INSERT INTO tasks (id, user_id, title, status, due_date, tag, tags, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?)`
  )
    .bind(taskId, taskRow.user_id, taskRow.title, taskRow.status, taskRow.due_date, taskRow.tag, now, now)
    .run();

  const updated = await c.env.APP_DB.prepare("UPDATE task_suggestions SET status = 'accepted' WHERE id = ? AND user_id = ?")
    .bind(id, userId)
    .run();

  const task = await c.env.APP_DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(taskId).first();

  if (!updated.meta.changes) {
    console.error('[inbox] failed to mark suggestion accepted');
    return c.json({ task, warning: 'Task created, but the suggestion may reappear.' });
  }
  return c.json({ task });
});

inboxRoutes.post('/suggestions/:id/dismiss', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const result = await c.env.APP_DB.prepare("UPDATE task_suggestions SET status = 'dismissed' WHERE id = ? AND user_id = ?")
    .bind(id, userId)
    .run();
  if (!result.meta.changes) return c.json({ error: 'Suggestion not found' }, 404);
  return c.json({ success: true });
});

export default inboxRoutes;
