// Better Auth instance, replacing Supabase Auth (GoTrue). Database is Cloudflare D1
// (native support since better-auth v1.5, verified against the project's own source
// and release notes this session — pass the D1 binding directly, auto-detected).
//
// Constructed per-request (createAuth(env)), not as a module-level singleton: Workers
// only expose env bindings inside a request's fetch handler, and this matches the
// pattern better-auth's own Cloudflare docs use.
//
// Password hashing: the official Supabase-migration guide configures the `bcrypt`
// npm package for hash/verify compatibility with Supabase's existing bcrypt hashes.
// That package is a native compiled addon (node-addon-api / node-gyp-build) and
// cannot load inside a Workers V8 isolate. `bcryptjs` is used instead — zero
// dependencies, pure JS, same hash/verify shape, confirmed against both packages'
// real dependency trees before choosing it.
//
// Magic-link sign-in (used in the current frontend via supabase.auth.signInWithOtp)
// is deliberately NOT wired up yet: Supabase's GoTrue sent those emails itself, and
// there is no outbound-email provider configured anywhere in this worker to replace
// it. Email+password and Google OAuth need no outbound email and are wired below;
// magic link is a known, flagged gap pending an email-provider decision.
import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins';
import bcrypt from 'bcryptjs';
import type { Bindings } from '../types';
import { ALLOWED_ORIGINS } from '../config/constants';

export function createAuth(env: Bindings) {
  // Real bug fixed this session: trustedOrigins was ONLY env.FRONTEND_URL,
  // which isn't set in production - so it was `undefined`, and Better Auth
  // rejected every real callbackURL as untrusted ("Invalid callbackURL"),
  // confirmed by a live request against production returning exactly that
  // error. ALLOWED_ORIGINS is the same real-origin list the CORS config
  // already trusts; the Capacitor custom scheme is added for the native app.
  const trustedOrigins = [...ALLOWED_ORIGINS, 'com.rivly.in://', ...(env.FRONTEND_URL ? [env.FRONTEND_URL] : [])];

  return betterAuth({
    database: env.APP_DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.FRONTEND_URL,
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      password: {
        hash: async (password) => bcrypt.hash(password, 10),
        verify: async ({ hash, password }) => bcrypt.compare(password, hash),
      },
    },
    // AUTH_GOOGLE_CLIENT_SECRET is a real, unavoidable blocker: only a human
    // with Google Cloud Console access can retrieve it (it's write-only from
    // both Google's and Supabase's sides - Supabase can't hand it back out
    // either). Until it's set, Google sign-in is OMITTED rather than
    // configured with an empty secret, so the rest of the app isn't blocked
    // on it - email+password sign-in needs no OAuth credential at all.
    socialProviders: env.AUTH_GOOGLE_CLIENT_SECRET
      ? {
          google: {
            clientId: env.AUTH_GOOGLE_CLIENT_ID,
            clientSecret: env.AUTH_GOOGLE_CLIENT_SECRET,
          },
        }
      : undefined,
    // bearer: the existing frontend/desktop/mobile clients send
    // `Authorization: Bearer <token>`, not cookies (Capacitor webviews and the
    // Python desktop client can't rely on cookie jars the way a browser does).
    // This keeps that exact header convention working against Better Auth's own
    // session tokens instead of Supabase JWTs — no client-side header shape change.
    plugins: [bearer()],
    advanced: {
      ipAddress: {
        ipAddressHeaders: ['cf-connecting-ip'],
      },
    },
    // Replaces Supabase's handle_new_user Postgres trigger (supabase/migrations/
    // 20260201000000_fix_profiles_and_credits.sql), which auto-created a
    // `profiles` row with a 500-credit signup bonus for every new auth.users
    // row. D1 has no triggers across tables the way Postgres does, so this is
    // the equivalent lifecycle point in application code.
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            const now = new Date().toISOString();
            await env.APP_DB.prepare(
              `INSERT INTO profiles (id, user_id, name, credits_balance, subscription_tier, created_at, updated_at)
               VALUES (?, ?, ?, 500, 'free', ?, ?)
               ON CONFLICT(user_id) DO NOTHING`
            )
              .bind(crypto.randomUUID(), user.id, user.name ?? null, now, now)
              .run();
          },
        },
      },
    },
  });
}
