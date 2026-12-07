/**
 * auth.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Session verification.
 *
 * Identity is derived from a Better Auth session, resolved by Better Auth
 * itself from the request's `Authorization: Bearer <session-token>` header
 * (the `bearer()` plugin in worker/src/auth/index.ts) — never from a
 * client-supplied header we didn't verify. Cut over 2026-12-03 from Supabase
 * JWT verification; see MERGE_LOG.md for why and what changed.
 *
 * Verified results are cached per isolate so a burst of calls from one client
 * costs one D1 read rather than one per request.
 */

import { Bindings } from '../types';
import { createAuth } from '../auth';

export interface VerifiedUser {
  userId: string;
  email?: string;
}

interface CacheEntry {
  user: VerifiedUser;
  expiresAt: number;
}

const VERIFY_CACHE = new Map<string, CacheEntry>();
const CACHE_MAX_ENTRIES = 500;
const CACHE_TTL_MS = 5 * 60 * 1000;

/** Pull the raw token out of an `Authorization: Bearer <token>` header. */
export function extractBearerToken(header?: string | null): string | null {
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

/**
 * True when `path` is the public prefix or sits beneath it.
 *
 * Matching is on segment boundaries, not substrings: `/api/admin/health` must
 * not inherit the public status of `/api/health`.
 */
export function isPublicPath(path: string, publicPrefixes: readonly string[]): boolean {
  return publicPrefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** Drop a token from the verification cache (used on sign-out style failures). */
function forget(token: string): void {
  VERIFY_CACHE.delete(token);
}

function remember(token: string, user: VerifiedUser, tokenExpSeconds: number): void {
  if (VERIFY_CACHE.size >= CACHE_MAX_ENTRIES) VERIFY_CACHE.clear();
  const expiresAt = Math.min(tokenExpSeconds * 1000, Date.now() + CACHE_TTL_MS);
  VERIFY_CACHE.set(token, { user, expiresAt });
}

/** Exposed for tests — isolates are long-lived and cache state would leak between cases. */
export function __clearVerifyCache(): void {
  VERIFY_CACHE.clear();
}

/**
 * Verify the request's Better Auth session and return the identity it
 * proves. Returns null for anything we cannot vouch for. Takes the raw
 * request headers (not a pre-extracted token) because Better Auth's own
 * `getSession` reads the `Authorization` header itself via the `bearer()`
 * plugin — we only pre-extract the token here to use as the cache key.
 */
export async function verifySession(
  env: Bindings,
  headers: Headers
): Promise<VerifiedUser | null> {
  const token = extractBearerToken(headers.get('Authorization'));
  if (!token) return null;

  const cached = VERIFY_CACHE.get(token);
  if (cached && cached.expiresAt > Date.now()) return cached.user;
  if (cached) forget(token);

  let result: { user: { id: string; email?: string }; session: { expiresAt: Date | string } } | null;
  try {
    result = (await createAuth(env).api.getSession({ headers })) as typeof result;
  } catch (error) {
    console.error('[Auth] Session verification failed:', error);
    return null;
  }

  if (!result?.user?.id) return null;

  const user: VerifiedUser = {
    userId: result.user.id,
    email: typeof result.user.email === 'string' ? result.user.email : undefined,
  };

  const expiresAtMs = result.session?.expiresAt
    ? new Date(result.session.expiresAt).getTime()
    : Date.now() + CACHE_TTL_MS;
  remember(token, user, expiresAtMs / 1000);
  return user;
}

/**
 * Admin allowlist, read from the environment so the addresses live in
 * Cloudflare secrets rather than source control. Falls back to the bundled
 * list when unset so an unconfigured deploy still has working admin access.
 */
export function getAdminEmails(env: Bindings, fallback: readonly string[]): string[] {
  const configured = env.ADMIN_EMAILS;
  if (!configured) return fallback.map((e) => e.toLowerCase());
  return configured
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}
