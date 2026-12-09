import { Hono } from 'hono';
import { Bindings, Variables } from '../types';

const googleOauthRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

/**
 * Ports Supabase Edge Functions google-oauth-start and google-oauth-callback
 * (supabase/functions/google-oauth-{start,callback}/index.ts) - the Calendar
 * connect flow apps/web/src/lib/googleConnect.ts and
 * CalendarCallbackPage.tsx actually call. Reuses GOOGLE_CLIENT_ID/SECRET
 * (the existing Calendar OAuth client, already used by
 * worker/src/services/google.ts) - distinct from AUTH_GOOGLE_CLIENT_ID/SECRET,
 * which is the sign-in client.
 *
 * google-calendar-events and google-calendar-event-create (the other two
 * Supabase functions in that directory) are NOT ported - grep confirmed
 * nothing in the frontend calls them. They were dead code.
 */

// POST /google-oauth/start
googleOauthRoutes.post('/start', async (c) => {
  const { redirectUri, includeGmail } = await c.req.json();
  if (!redirectUri) return c.json({ error: 'Missing redirectUri' }, 400);

  const clientId = c.env.GOOGLE_CLIENT_ID;
  if (!clientId) return c.json({ error: 'Google OAuth not configured on server' }, 500);

  const BASE_SCOPES = [
    'https://www.googleapis.com/auth/calendar.events',
    'https://www.googleapis.com/auth/calendar.readonly',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile',
  ];
  const GMAIL_SCOPES = [
    'https://www.googleapis.com/auth/gmail.modify',
    'https://www.googleapis.com/auth/gmail.send',
  ];
  const scopes = includeGmail ? [...BASE_SCOPES, ...GMAIL_SCOPES] : BASE_SCOPES;

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
  });

  return c.json({ authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` });
});

// POST /google-oauth/callback
googleOauthRoutes.post('/callback', async (c) => {
  const userId = c.get('userId');
  const { code, redirectUri } = await c.req.json();
  if (!code || !redirectUri) return c.json({ error: 'Missing code or redirectUri' }, 400);

  const clientId = c.env.GOOGLE_CLIENT_ID;
  const clientSecret = c.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return c.json({ error: 'Google OAuth not configured' }, 500);

  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    }),
  });

  if (!tokenResponse.ok) {
    const details = await tokenResponse.text();
    console.error('[google-oauth/callback] token exchange failed:', details);
    return c.json({ error: 'Failed to exchange code for tokens', details }, tokenResponse.status as any);
  }

  const tokens = (await tokenResponse.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  };

  let email: string | null = null;
  const userInfoResponse = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (userInfoResponse.ok) {
    const info = (await userInfoResponse.json()) as { email?: string };
    email = info.email ?? null;
  }

  const expiresAt = tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null;

  await c.env.APP_DB.prepare(
    `INSERT INTO google_calendar_connections (user_id, provider, access_token, refresh_token, expires_at, email)
     VALUES (?, 'google', ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       access_token=excluded.access_token,
       refresh_token=COALESCE(excluded.refresh_token, google_calendar_connections.refresh_token),
       expires_at=excluded.expires_at,
       email=excluded.email`
  )
    .bind(userId, tokens.access_token, tokens.refresh_token ?? null, expiresAt, email)
    .run();

  return c.json({ success: true, email });
});

export default googleOauthRoutes;
