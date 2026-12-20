import { useState, useEffect, useCallback, useMemo } from 'react';
import type { User } from 'better-auth';
import { authClient, clearBearerToken } from '@/lib/authClient';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';

interface Profile {
  id: string;
  user_id: string;
  name: string;
  avatar_url: string | null;
  calendar_connected: boolean;
  calendar_last_sync: string | null;
}

interface AuthUser {
  id: string;
  email?: string;
  user_metadata?: { full_name?: string };
}

interface AuthSession {
  user: AuthUser;
}

/**
 * Mobile keyboards capitalize the first letter and readily append a trailing
 * space, and the auth backend stores addresses lowercased — so " Venkat@x.com "
 * fails as "Invalid login credentials" against a perfectly good account.
 * Normalize on the way in so signup and signin can never disagree about the
 * address.
 */
export const normalizeEmail = (raw: string) => raw.trim().toLowerCase();

export function useAuth() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [isGuest, setIsGuest] = useState(false);
  const [guestUser, setGuestUser] = useState<AuthUser | null>(null);
  const [waitlistStatus, setWaitlistStatus] = useState<{
    inWaitlist: boolean;
    status: 'not_found' | 'pending' | 'approved' | 'rejected';
    message: string;
  } | null>(null);
  const { toast } = useToast();

  // better-auth builds its client types out of conditional types that have to
  // tell `T` apart from `T | undefined`, so with strictNullChecks off (see
  // tsconfig.app.json) they all collapse - `useSession().data` lands on `never`.
  // `never` is assignable to every type, so naming the real runtime shape with
  // better-auth's own exported `User` restores what inference dropped. No cast.
  const { data: sessionData } = authClient.useSession();
  const betterAuthSession: { user: User } | null = sessionData;

  // authClient.useSession() re-renders on every background refetch (focus,
  // storage broadcast, etc.) even when the session is unchanged - better-auth
  // itself keeps `data` referentially stable across those, but recomputing
  // this object literal on every render undid that, handing every consumer
  // (useEvents, and anything else calling useAuth()) a "new" session/user on
  // each refetch and re-triggering their effects. Memoize on the fields that
  // actually identify the session so identity only changes when they do.
  const sessionUserId = betterAuthSession?.user?.id;
  const sessionUserEmail = betterAuthSession?.user?.email;
  const sessionUserName = betterAuthSession?.user?.name;
  const session: AuthSession | null = useMemo(
    () =>
      sessionUserId
        ? { user: { id: sessionUserId, email: sessionUserEmail, user_metadata: { full_name: sessionUserName } } }
        : null,
    [sessionUserId, sessionUserEmail, sessionUserName]
  );
  const user: AuthUser | null = useMemo(
    () => (isGuest ? guestUser : session?.user ?? null),
    [isGuest, guestUser, session]
  );

  // Google is always available - Better Auth's google provider is configured
  // server-side whenever AUTH_GOOGLE_CLIENT_SECRET is set (worker/src/auth/).
  const isGoogleEnabled = true;

  // Fetch profile data
  const fetchProfile = useCallback(async (): Promise<Profile | null> => {
    try {
      const { profile } = await api.profile.get();
      return profile as Profile | null;
    } catch (error) {
      console.error('Error fetching profile:', error);
      return null;
    }
  }, []);

  // Check waitlist status
  const checkWaitlistStatus = useCallback(async (email: string) => {
    try {
      const workerUrl = import.meta.env.VITE_WORKER_URL || 'https://rivly-api.ravenso-here.workers.dev';
      const response = await fetch(`${workerUrl}/api/waitlist/status?email=${encodeURIComponent(email)}`);

      if (!response.ok) {
        console.error('Failed to check waitlist status');
        return null;
      }

      const data = await response.json();
      setWaitlistStatus(data);
      return data;
    } catch (error) {
      console.error('Error checking waitlist status:', error);
      return null;
    }
  }, []);

  /**
   * The waitlist gate. Signs out anyone whose email isn't an approved waitlist
   * entry. Returns true when the user was blocked.
   *
   * This is a UX convenience only - the real enforcement is server-side in
   * worker/src/middleware/auth.ts's requireApproval check, which every
   * protected request goes through regardless of what this does.
   */
  const enforceWaitlistGate = useCallback(async (email: string | undefined): Promise<boolean> => {
    if (!email) return false;
    const status = await checkWaitlistStatus(email);
    // A null status means the check itself failed (worker down, offline).
    // Fail open — don't lock people out because of a network blip.
    if (!status) return false;
    if (status.status === 'approved') return false;

    console.warn(`[auth] Blocked sign-in: waitlist status "${status.status}"`);
    // `{}` = no sign-out options; see the inference note in @/lib/authClient.
    await authClient.signOut({});
    clearBearerToken();
    setProfile(null);
    setLoading(false);
    toast({
      title:
        status.status === 'not_found'
          ? 'This email is not on the waitlist'
          : status.status === 'pending'
          ? 'Your access is still pending'
          : 'Access not approved',
      description: `${status.message} (signed in as ${email})`,
      variant: 'destructive',
    });
    return true;
  }, [checkWaitlistStatus, toast]);

  // React to session changes: run the waitlist gate, then load the profile.
  useEffect(() => {
    if (!session?.user) {
      setProfile(null);
      setLoading(false);
      return;
    }
    setIsGuest(false);
    let cancelled = false;

    (async () => {
      if (await enforceWaitlistGate(session.user.email)) return;
      const p = await fetchProfile();
      if (!cancelled) setProfile(p);
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id]);

  useEffect(() => {
    if (!session?.user && !isGuest) setLoading(false);
  }, [session, isGuest]);

  // Sign up with email and password
  const signUp = useCallback(async (email: string, password: string, name: string) => {
    setLoading(true);
    const { data, error } = await authClient.signUp.email({
      email: normalizeEmail(email),
      password,
      name,
    });

    if (error) {
      toast({ title: 'Sign up failed', description: error.message, variant: 'destructive' });
      setLoading(false);
      return { error };
    }

    toast({ title: 'Account created', description: 'Welcome to Rivly!' });
    setLoading(false);
    return { data };
  }, [toast]);

  // Sign in with email and password
  const signIn = useCallback(async (email: string, password: string) => {
    setLoading(true);
    const { data, error } = await authClient.signIn.email({
      email: normalizeEmail(email),
      password,
    });

    if (error) {
      toast({ title: 'Sign in failed', description: error.message, variant: 'destructive' });
      setLoading(false);
      return { error };
    }

    toast({ title: 'Welcome back!', description: 'Successfully signed in.' });
    setLoading(false);
    return { data };
  }, [toast]);

  // Sign in with Magic Link - NOT AVAILABLE: there is no outbound-email
  // provider configured anywhere in the backend yet (a real, named gap, not
  // a bug to silently swallow). Email+password and Google cover real usage.
  const signInWithMagicLink = useCallback(async (_email: string) => {
    toast({
      title: 'Magic link sign-in is unavailable',
      description: 'Please use email + password or Google sign-in for now.',
      variant: 'destructive',
    });
    return { error: new Error('Magic link sign-in is not configured') };
  }, [toast]);

  // Sign in with Google (redirect flow)
  //
  // FIXED this session: the OAuth callback runs on the worker's own origin,
  // so its session cookie is invisible to this (different-origin) frontend.
  // worker/src/index.ts now extracts the real session token from that
  // cookie server-side and appends it to the callback redirect's query
  // string (?session_token=...) instead of relying on a cookie the browser
  // would never hand to this origin anyway. AuthCallbackPage.tsx reads it
  // from the URL and stores it the same way every other sign-in call does.
  const signInWithGoogle = useCallback(async () => {
    const isNative = window.hasOwnProperty('Capacitor') && (window as any).Capacitor.getPlatform() !== 'web';
    const callbackURL = isNative ? 'com.rivly.in://auth/callback' : `${window.location.origin}/auth/callback`;

    const { error } = await authClient.signIn.social({ provider: 'google', callbackURL });

    if (error) {
      toast({ title: 'Sign in failed', description: error.message, variant: 'destructive' });
      return { error };
    }

    return { data: true };
  }, [toast]);

  // Sign in as Guest
  const signInAsGuest = useCallback(async () => {
    setLoading(true);
    setIsGuest(true);

    const guest: AuthUser = {
      id: 'guest-user',
      email: 'guest@rivly.app',
      user_metadata: { full_name: 'Guest' },
    };

    setGuestUser(guest);
    setProfile({
      id: 'guest-profile',
      user_id: 'guest-user',
      name: 'Guest',
      avatar_url: null,
      calendar_connected: false,
      calendar_last_sync: null,
    });

    setLoading(false);
    toast({ title: 'Welcome Guest', description: 'You are now in guest mode.' });
  }, [toast]);

  // Sign out
  const signOut = useCallback(async () => {
    if (isGuest) {
      setIsGuest(false);
      setGuestUser(null);
      setProfile(null);
      toast({ title: 'Signed out', description: 'Guest session ended.' });
      return {};
    }

    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch (e) {
      console.error('Local storage clear error', e);
    }

    setProfile(null);
    authClient.signOut({}).catch(() => {});
    window.location.href = '/';

    return {};
  }, [isGuest, toast]);

  // Update profile
  const updateProfile = useCallback(async (updates: Partial<Pick<Profile, 'name' | 'avatar_url'>>) => {
    if (!user) return { error: new Error('Not authenticated') };
    if (isGuest) {
      setProfile((prev) => (prev ? { ...prev, ...updates } : null));
      return { data: { ...profile, ...updates } };
    }

    try {
      const { profile: updated } = await api.profile.update(updates);
      setProfile(updated as Profile);
      toast({ title: 'Profile updated', description: 'Your changes have been saved.' });
      return { data: updated };
    } catch (error: any) {
      toast({ title: 'Update failed', description: error.message, variant: 'destructive' });
      return { error };
    }
  }, [user, toast, isGuest, profile]);

  // Sign in with Google ID Token (native/popup flow - Capacitor app)
  const signInWithIdToken = useCallback(async (idToken: string) => {
    setLoading(true);
    const { data, error } = await authClient.signIn.social({
      provider: 'google',
      idToken: { token: idToken },
    });

    if (error) {
      toast({ title: 'Sign in failed', description: error.message, variant: 'destructive' });
      setLoading(false);
      return { error };
    }

    toast({ title: 'Welcome!', description: 'Successfully signed in with Google.' });
    setLoading(false);
    return { data };
  }, [toast]);

  // Password reset/recovery - NOT AVAILABLE: same email-provider gap as magic
  // link. Better Auth's requestPasswordReset sends an email it has no way to
  // deliver yet.
  const resetPassword = useCallback(async (_email: string) => {
    toast({
      title: 'Password reset is unavailable',
      description: 'This needs email delivery, which is not configured yet. Contact support.',
      variant: 'destructive',
    });
    return { error: new Error('Password reset is not configured') };
  }, [toast]);

  const updatePassword = useCallback(async (_password: string) => {
    toast({
      title: 'Password reset is unavailable',
      description: 'This needs email delivery, which is not configured yet. Contact support.',
      variant: 'destructive',
    });
    return { error: new Error('Password reset is not configured') };
  }, [toast]);

  return {
    user,
    profile,
    session,
    loading,
    isAuthenticated: !!user || isGuest,
    isGuest,
    isGoogleEnabled,
    waitlistStatus,
    signUp,
    signIn,
    signInWithMagicLink,
    signInWithGoogle,
    signInWithIdToken,
    signInAsGuest,
    signOut,
    updateProfile,
    resetPassword,
    updatePassword,
    checkWaitlistStatus,
    refetchProfile: () => user && !isGuest && fetchProfile().then(setProfile),
  };
}
