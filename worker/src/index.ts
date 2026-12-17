import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { Bindings, Variables } from './types';
import { buildCorsConfig } from './config/constants';
import { authMiddleware } from './middleware/auth';

// Import route modules
import healthRoutes from './routes/health';
import taskRoutes from './routes/tasks';
import focusRoutes from './routes/focus';
import rivaRoutes from './routes/riva';
import orbRoutes from './routes/orb';
import insightsRoutes from './routes/insights';
import adminRoutes from './routes/admin';
import adminWaitlistRoutes from './routes/adminWaitlist';
import adminUsersRoutes from './routes/adminUsers';
import adminModelConfigRoutes from './routes/adminModelConfig';
import waitlistRoutes from './routes/waitlist';
import paymentRoutes from './routes/payment';
import inboxRoutes from './routes/inbox';
import mailRoutes from './routes/mail';
import relayRoutes from './routes/relay';
import pairingRoutes from './routes/pairing';
import eventRoutes from './routes/events';
import profileRoutes from './routes/profile';
import parkedThoughtsRoutes from './routes/parkedThoughts';
import morningBridgeRoutes from './routes/morningBridge';
import googleCalendarRoutes from './routes/googleCalendarConnections';
import focusRoomsRoutes from './routes/focusRooms';
import googleOauthRoutes from './routes/googleOauth';
import feedbackRoutes from './routes/feedback';
import familyRoutes from './routes/family';
import accountRoutes from './routes/account';
import { handleRivaLiveWebSocket } from './routes/riva-live';
import { createAuth } from './auth';

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

// --- Global Middleware ---
// CORS is built per-request so the allowlist can include FRONTEND_URL from env.
app.use('*', (c, next) => cors(buildCorsConfig(c.env.FRONTEND_URL))(c, next));

// Auth middleware for protected routes
app.use('/api/*', authMiddleware);

// --- Mount Routes ---
// Better Auth's own handler. Session verification against it is now live in
// authMiddleware (worker/src/middleware/auth.ts) — this is no longer staged
// alongside Supabase, it IS the auth path.
//
// Google OAuth redirect defect fix: the social-sign-in callback
// (/api/auth/callback/google) runs entirely on THIS worker's own origin -
// Google redirects here, Better Auth creates the session and sets its cookie
// here, then 302s to the frontend's callbackURL on a DIFFERENT origin. A
// cookie set on the worker's origin is never visible to the frontend's JS
// (different origin, and HttpOnly besides), so the frontend had no way to
// learn it just signed the user in. The bearer-token-in-response-header
// mechanism (lib/authClient.ts) doesn't help here either - it only fires for
// XHR/fetch calls, not a top-level browser navigation.
//
// Fix: when this specific response is the OAuth callback's redirect, pull
// the real session token out of the Set-Cookie header Better Auth just set
// (same raw token value the JSON sign-up/sign-in response already returns
// as `token` - confirmed by direct comparison against a real response this
// session) and append it to the redirect's query string. The frontend's
// callback page reads it from the URL and stores it exactly like it stores
// a token from any other sign-in call.
app.on(['GET', 'POST'], '/api/auth/*', async (c) => {
  const response = await createAuth(c.env).handler(c.req.raw);

  const isOAuthCallback = c.req.path.startsWith('/api/auth/callback/');
  const isRedirect = response.status >= 300 && response.status < 400;
  if (!isOAuthCallback || !isRedirect) return response;

  const location = response.headers.get('Location');
  const setCookie = response.headers.get('Set-Cookie');
  if (!location || !setCookie) return response;

  const sessionToken = extractSessionTokenFromCookie(setCookie);
  if (!sessionToken) return response;

  const redirectUrl = new URL(location);
  redirectUrl.searchParams.set('session_token', sessionToken);

  const patched = new Response(null, { status: response.status, headers: response.headers });
  patched.headers.set('Location', redirectUrl.toString());
  return patched;
});

/**
 * Better Auth's session cookie value is `<rawToken>.<hmacSignature>` (the
 * signature protects the cookie from tampering in transit; it is not part
 * of the bearer token itself). The raw token before the first `.` is
 * exactly the same value returned as `token` in sign-in/sign-up JSON
 * responses - confirmed by direct comparison against a real response, not
 * assumed from the cookie format alone.
 */
function extractSessionTokenFromCookie(setCookieHeader: string): string | null {
  const match = /better-auth\.session_token=([^;]+)/.exec(setCookieHeader);
  if (!match) return null;
  const decoded = decodeURIComponent(match[1]);
  const [rawToken] = decoded.split('.');
  return rawToken || null;
}
app.route('/api', healthRoutes);
app.route('/api/tasks', taskRoutes);
app.route('/api/focus', focusRoutes);
app.route('/api/riva', rivaRoutes);
app.route('/api', orbRoutes);
app.route('/api/insights', insightsRoutes);
app.route('/api/admin', adminRoutes);
app.route('/api/admin/waitlist', adminWaitlistRoutes);
app.route('/api/admin/users', adminUsersRoutes);
app.route('/api/admin/model-config', adminModelConfigRoutes);
app.route('/api/waitlist', waitlistRoutes);
app.route('/api/payment', paymentRoutes);
app.route('/api/inbox', inboxRoutes);
app.route('/api/mail', mailRoutes);
app.route('/api/data/events', eventRoutes);
app.route('/api/data/profile', profileRoutes);
app.route('/api/data/parked-thoughts', parkedThoughtsRoutes);
app.route('/api/data/morning-bridge', morningBridgeRoutes);
app.route('/api/data/google-calendar-connections', googleCalendarRoutes);
app.route('/api/data/focus-rooms', focusRoomsRoutes);
app.route('/api/google-oauth', googleOauthRoutes);
app.route('/api/feedback', feedbackRoutes);
app.route('/api/family', familyRoutes);
app.route('/api/account', accountRoutes);
// Browser-facing pairing approval - needs the verified Better Auth identity, so
// this one deliberately IS under /api/* (see routes/pairing.ts).
app.route('/api/pair', pairingRoutes);
// Deliberately NOT under /api/* — this group uses its own device-secret auth (relay.ts), not the
// Better Auth session check applied above to /api/*. See MERGE_LOG.md for why.
app.route('/relay', relayRoutes);

// --- Export ---
// WebSocket upgrades must bypass Hono's middleware (CORS, etc.) because
// the CF Workers WebSocket response (status 101 + webSocket) cannot have
// extra headers added by middleware. We intercept the upgrade at the
// top-level fetch handler before Hono processes it.
export default {
  async fetch(request: Request, env: Bindings, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Intercept WebSocket upgrade for /api/riva/live
    if (
      url.pathname === '/api/riva/live' &&
      request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
    ) {
      return handleRivaLiveWebSocket(request, env);
    }

    // Everything else goes through Hono
    return app.fetch(request, env, ctx);
  },
};
