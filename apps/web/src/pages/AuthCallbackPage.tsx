/**
 * Auth Callback Page - Handles OAuth redirects from Supabase
 * 
 * Route: /auth/callback
 */

import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { authClient } from '@/lib/authClient';
import { Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { motion } from 'framer-motion';

type CallbackStatus = 'loading' | 'success' | 'error';

export default function AuthCallbackPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState<CallbackStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string>('');

  useEffect(() => {
    const handleCallback = async () => {
      try {
        console.log('[AuthCallback] Starting callback handler...');
        // Check for error in URL params
        const error = searchParams.get('error');
        const errorDescription = searchParams.get('error_description');
        
        if (error) {
          console.error('[AuthCallback] Error in URL:', error, errorDescription);
          setStatus('error');
          setErrorMessage(errorDescription || error);
          return;
        }

        // Real fix (this session): worker/src/index.ts extracts the real
        // session token from the OAuth callback's own cookie and forwards
        // it here as ?session_token=, specifically because this page's
        // origin can never see a cookie the worker's origin set. Capture it
        // the same way any other sign-in stores its token.
        const forwardedToken = searchParams.get('session_token');
        if (forwardedToken) {
          localStorage.setItem('bearer_token', forwardedToken);
        }

        // Wait a small amount for the redirect's own effects to settle
        await new Promise(resolve => setTimeout(resolve, 500));

        // `{ query: {} }` = default session lookup; see the type note in
        // @/lib/authClient for why this argument cannot be omitted.
        const { data, error: sessionError } = await authClient.getSession({ query: {} });

        if (sessionError) {
          console.error('[AuthCallback] Session error:', sessionError);
          setStatus('error');
          setErrorMessage(sessionError.message);
          return;
        }

        if (data?.session) {
          console.log('[AuthCallback] Session established:', data.session.userId);
          setStatus('success');
          
          // Redirect after a brief delay to show success and let AuthContext catch up
          // FIXME: not cleared on unmount — if the user navigates away within this window
          // (back button, a link, a toast route), this timer still fires and force-navigates
          // to /app out from under whatever they just navigated to. Pre-existing, narrow
          // (1-1.5s) window, not fixed here (contrast-only card scope). See auth-callback.md.
          setTimeout(() => {
            const target = sessionStorage.getItem('postLoginRedirect');
            if (target) sessionStorage.removeItem('postLoginRedirect');
            console.log('[AuthCallback] Navigating to', target || '/app', 'with reload');
            // Force a hard reload as requested to ensure fresh state
            window.location.href = target || '/app';
          }, 1500);
        } else {
          console.warn('[AuthCallback] No session found, retrying...');
          // No session yet, Supabase may still be processing
          // Wait a moment and check again
          await new Promise(resolve => setTimeout(resolve, 1500));

          const { data: retryData, error: retryError } = await authClient.getSession({ query: {} });

          if (retryError || !retryData?.session) {
            console.error('[AuthCallback] Retry failed:', retryError);
            setStatus('error');
            setErrorMessage('Unable to complete sign in. Please try again.');
            return;
          }
          
          console.log('[AuthCallback] Session established on retry');
          setStatus('success');
          setTimeout(() => {
            const target = sessionStorage.getItem('postLoginRedirect');
            if (target) sessionStorage.removeItem('postLoginRedirect');
            window.location.href = target || '/app';
          }, 1000);
        }
      } catch (err) {
        console.error('[AuthCallback] Unexpected error:', err);
        setStatus('error');
        setErrorMessage('An unexpected error occurred');
      }
    };

    handleCallback();
  }, [navigate, searchParams]);

  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-background p-6">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="text-center space-y-4"
      >
        {status === 'loading' && (
          <>
            <div className="w-16 h-16 mx-auto rounded-full bg-primary/10 flex items-center justify-center">
              <Loader2 className="w-8 h-8 text-primary animate-spin" />
            </div>
            <h1 className="text-xl font-semibold text-foreground">Signing you in...</h1>
            {/* text-muted-foreground on this page's bg-background measures 4.40:1 (computed
                sRGB->linear->luminance->WCAG), under the 4.5:1 AA floor for 14px text — same
                shared-token failure already fixed in landing-cta / alarm-ringing. The darkened
                light-mode shade below measures 5.43:1 here; dark mode's existing value already
                passes (5.14:1) and is left unchanged via the dark: variant. Reused at all three
                text-muted-foreground sites on this page. */}
            <p className="text-sm text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]">Please wait a moment</p>
          </>
        )}

        {status === 'success' && (
          <>
            <div className="w-16 h-16 mx-auto rounded-full bg-green-500/10 flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8 text-green-500" />
            </div>
            <h1 className="text-xl font-semibold text-foreground">Welcome to Rivly!</h1>
            <p className="text-sm text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]">Redirecting you now...</p>
          </>
        )}

        {status === 'error' && (
          <>
            <div className="w-16 h-16 mx-auto rounded-full bg-destructive/10 flex items-center justify-center">
              <AlertCircle className="w-8 h-8 text-destructive" />
            </div>
            <h1 className="text-xl font-semibold text-foreground">Sign in failed</h1>
            <p className="text-sm text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] max-w-xs mx-auto">{errorMessage}</p>
            <button
              onClick={() => navigate('/', { replace: true })}
              className="text-sm text-primary hover:underline mt-4"
            >
              Return to Rivly
            </button>
          </>
        )}
      </motion.div>
    </div>
  );
}
