import { createAuthClient } from 'better-auth/react';

// Worker root (no /api suffix - Better Auth's own default basePath is
// /api/auth, matching exactly where worker/src/index.ts mounts it).
const WORKER_ROOT =
  (import.meta.env.VITE_API_URL || 'https://rivly-api.ravenso-here.workers.dev/api').replace(/\/api\/?$/, '');

/**
 * Better Auth client, replacing @/integrations/supabase/client for auth.
 *
 * The frontend and worker are on different origins (rivly.in vs
 * *.workers.dev), so Better Auth's default cookie session (SameSite=Lax)
 * never reaches the worker on a cross-origin fetch. The worker's bearer()
 * plugin (worker/src/auth/index.ts) exists for exactly this case: the
 * session token comes back in the `set-auth-token` response header on
 * sign-in/sign-up, captured here into localStorage, then replayed as
 * `Authorization: Bearer <token>` on every request - same header shape
 * apps/web/src/lib/api.ts's fetchWithAuth already used for Supabase tokens,
 * just a different issuer now.
 *
 * TYPE NOTE - why callers pass `{}` / `{ query: {} }`:
 * better-auth derives each client action's signature from conditional types that
 * must distinguish `T` from `T | undefined`. tsconfig.app.json sets
 * `strict: false`, so strictNullChecks is off, those conditionals can't resolve,
 * and every "optional" first argument comes out REQUIRED - e.g. signOut's
 * `{ callbackURL?, disableRedirect?, state? }` and getSession's `{ query: {...} }`,
 * whose own fields stay optional. Passing an empty object is therefore both
 * type-correct and a runtime no-op (no options, no query params appended).
 * Turning strictNullChecks on is the real cure, but it surfaces ~17 unrelated
 * null-safety errors across the app and needs its own change.
 */
export const authClient = createAuthClient({
  baseURL: WORKER_ROOT,
  fetchOptions: {
    onSuccess: (ctx) => {
      const token = ctx.response.headers.get('set-auth-token');
      if (token) localStorage.setItem('bearer_token', token);
    },
    auth: {
      type: 'Bearer',
      token: () => localStorage.getItem('bearer_token') || '',
    },
  },
});

export function clearBearerToken() {
  localStorage.removeItem('bearer_token');
}
