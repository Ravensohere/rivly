import { Context, Hono } from 'hono';
import { Bindings, Variables } from '../types';
import {
  getFreshAccessToken,
  fetchGmailInboxList,
  fetchGmailMessageFull,
  sendGmailReply,
  archiveGmailMessage,
  markGmailRead,
  hasGmailScope,
  hasGmailSendScope,
  gmailFailureHint,
  GoogleAuthError,
  GmailApiError,
} from '../services/google';

const mailRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

interface ConnectionRow {
  access_token: string | null;
  refresh_token: string | null;
  expires_at: string | null;
  scope: string | null;
}

/**
 * Shared auth gate for every /api/mail route: 401 if no connection exists,
 * 403 (with the same hint inbox.ts's needsReconnect uses) if connected under
 * the old gmail.readonly/send-only grant, otherwise a fresh access token.
 */
async function getAccessTokenOrError(
  c: Context<{ Bindings: Bindings; Variables: Variables }>
): Promise<{ accessToken: string } | { error: Response }> {
  const userId = c.get('userId');
  const conn = await c.env.APP_DB.prepare(
    'SELECT access_token, refresh_token, expires_at, scope FROM google_calendar_connections WHERE user_id = ?'
  )
    .bind(userId)
    .first<ConnectionRow>();
  if (!conn) return { error: c.json({ error: 'Google account not connected' }, 401) };

  if (!(hasGmailScope(conn.scope) && hasGmailSendScope(conn.scope))) {
    return { error: c.json({ error: gmailFailureHint(new GmailApiError(403, '')) }, 403) };
  }

  const fresh = await getFreshAccessToken(c.env, conn as any);
  if (!fresh) return { error: c.json({ error: gmailFailureHint(new GmailApiError(403, '')) }, 403) };
  return { accessToken: fresh.accessToken };
}

/** Turn a thrown Gmail/auth error into a typed HTTP response, never a raw 500. */
function gmailErrorResponse(c: Context<{ Bindings: Bindings; Variables: Variables }>, e: unknown) {
  if (e instanceof GoogleAuthError) return c.json({ error: gmailFailureHint(e) }, 403);
  if (e instanceof GmailApiError) {
    const status = e.status === 401 || e.status === 403 || e.status === 429 ? e.status : 502;
    return c.json({ error: gmailFailureHint(e) }, status as any);
  }
  console.error('[mail] unexpected error:', e);
  return c.json({ error: gmailFailureHint(e) }, 500);
}

mailRoutes.get('/messages', async (c) => {
  try {
    const result = await getAccessTokenOrError(c);
    if ('error' in result) return result.error;
    const pageToken = c.req.query('pageToken') || undefined;
    const { messages, nextPageToken } = await fetchGmailInboxList(result.accessToken, pageToken);
    // GmailListItem is reused from an unrelated normalizer: rename source_ref -> id
    // and drop the vestigial calendar-only fields before this reaches the frontend.
    return c.json({
      messages: messages.map((m) => ({
        id: m.source_ref,
        subject: m.subject,
        snippet: m.snippet,
        sender: m.sender,
        date: m.date,
      })),
      nextPageToken,
    });
  } catch (e) {
    return gmailErrorResponse(c, e);
  }
});

mailRoutes.get('/messages/:id', async (c) => {
  const id = c.req.param('id');
  try {
    const result = await getAccessTokenOrError(c);
    if ('error' in result) return result.error;
    const message = await fetchGmailMessageFull(result.accessToken, id);
    return c.json(message);
  } catch (e) {
    return gmailErrorResponse(c, e);
  }
});

mailRoutes.post('/messages/:id/reply', async (c) => {
  const id = c.req.param('id');
  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid request body' }, 400);
  }
  if (typeof body?.body !== 'string' || !body.body.trim()) {
    return c.json({ error: 'body is required' }, 400);
  }

  try {
    const result = await getAccessTokenOrError(c);
    if ('error' in result) return result.error;
    const original = await fetchGmailMessageFull(result.accessToken, id);
    await sendGmailReply(result.accessToken, {
      threadId: original.threadId,
      inReplyToMessageId: original.messageId,
      to: original.from,
      subject: original.subject,
      body: body.body,
    });
    return c.json({ success: true });
  } catch (e) {
    return gmailErrorResponse(c, e);
  }
});

mailRoutes.post('/messages/:id/archive', async (c) => {
  const id = c.req.param('id');
  try {
    const result = await getAccessTokenOrError(c);
    if ('error' in result) return result.error;
    await archiveGmailMessage(result.accessToken, id);
    return c.json({ success: true });
  } catch (e) {
    return gmailErrorResponse(c, e);
  }
});

mailRoutes.post('/messages/:id/read', async (c) => {
  const id = c.req.param('id');
  try {
    const result = await getAccessTokenOrError(c);
    if ('error' in result) return result.error;
    await markGmailRead(result.accessToken, id);
    return c.json({ success: true });
  } catch (e) {
    return gmailErrorResponse(c, e);
  }
});

export default mailRoutes;
