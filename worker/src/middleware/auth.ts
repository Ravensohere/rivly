import { Context, Next } from 'hono';
import { Bindings, Variables } from '../types';
import { PUBLIC_ENDPOINTS, APPROVAL_REQUIRED_PREFIXES } from '../config/constants';
import { isPublicPath, verifySession } from '../services/auth';
import { isAdmin } from './admin';

/**
 * Authentication middleware
 *
 * Requires `Authorization: Bearer <session token>` and derives the user's
 * identity from a verified Better Auth session. Client-supplied `x-user-id`
 * and `x-user-email` headers are ignored — they are claims, not proof.
 */
export async function authMiddleware(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  next: Next
) {
  if (isPublicPath(c.req.path, PUBLIC_ENDPOINTS)) {
    return next();
  }

  const user = await verifySession(c.env, c.req.raw.headers);
  if (!user) {
    return c.json({ error: 'Unauthorized', details: 'Invalid or expired session' }, 401);
  }

  c.set('userId', user.userId);
  if (user.email) c.set('userEmail', user.email);

  if (isPublicPath(c.req.path, APPROVAL_REQUIRED_PREFIXES) && !isAdmin(c)) {
    const approved = await isWaitlistApproved(c.env, user.email);
    if (!approved) {
      return c.json(
        { error: 'Forbidden', details: 'Account is pending waitlist approval' },
        403
      );
    }
  }

  await next();
}

/**
 * Server-side waitlist-approval check. Previously this was enforced only in
 * the React frontend (apps/web/src/App.tsx) — any direct API call bypassed
 * it entirely. This closes that gap for the routes listed in
 * APPROVAL_REQUIRED_PREFIXES.
 */
async function isWaitlistApproved(env: Bindings, email?: string): Promise<boolean> {
  if (!email) return false;
  const row = await env.APP_DB.prepare('SELECT status FROM waitlist WHERE email = ?')
    .bind(email.toLowerCase())
    .first<{ status: string }>();
  return row?.status === 'approved';
}
