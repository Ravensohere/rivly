/**
 * Browser-facing half of desktop pairing (worker/src/routes/pairing.ts). Reached via
 * the desktop app opening `${FRONTEND}/pair?code=XXXXXXXX` (see relay.ts's
 * POST /pair/start). Not signed in -> sends the user to /login and back here via
 * sessionStorage's postLoginRedirect (see LoginPage.tsx/AuthCallbackPage.tsx), so the
 * pairing code survives the round trip through Rivly's existing sign-in.
 */
import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Loader2, CheckCircle2, AlertCircle, MonitorSmartphone } from 'lucide-react';
import { useAuthContext } from '@/contexts/AuthContext';
import { api } from '@/lib/api';

type Phase = 'checking' | 'ready' | 'approving' | 'approved' | 'error';

export default function PairDevicePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading: authLoading, isGuest } = useAuthContext();
  const code = searchParams.get('code') || '';
  const [phase, setPhase] = useState<Phase>('checking');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (authLoading) return;
    if (!code) {
      setPhase('error');
      setErrorMessage('No pairing code in the link. Start again from the desktop app.');
      return;
    }
    if (!user || isGuest) {
      sessionStorage.setItem('postLoginRedirect', `/pair?code=${encodeURIComponent(code)}`);
      navigate('/login', { replace: true });
      return;
    }

    let cancelled = false;
    api.pairing.info(code)
      .then(() => { if (!cancelled) setPhase('ready'); })
      .catch((err: any) => {
        if (cancelled) return;
        setPhase('error');
        setErrorMessage(err?.message || 'This pairing code is invalid or has expired.');
      });
    return () => { cancelled = true; };
  }, [authLoading, user, isGuest, code, navigate]);

  const handleApprove = async () => {
    setPhase('approving');
    try {
      await api.pairing.approve(code);
      setPhase('approved');
    } catch (err: any) {
      setPhase('error');
      setErrorMessage(err?.message || 'Could not approve this desktop. Try pairing again.');
    }
  };

  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-background p-6">
      <div className="text-center space-y-4 max-w-sm">
        <div className="w-16 h-16 mx-auto rounded-full bg-primary/10 flex items-center justify-center">
          {phase === 'approved' ? (
            <CheckCircle2 className="w-8 h-8 text-green-500" />
          ) : phase === 'error' ? (
            <AlertCircle className="w-8 h-8 text-destructive" />
          ) : phase === 'ready' ? (
            <MonitorSmartphone className="w-8 h-8 text-primary" />
          ) : (
            <Loader2 className="w-8 h-8 text-primary animate-spin" />
          )}
        </div>

        {(phase === 'checking' || phase === 'approving') && (
          <h1 className="text-xl font-semibold text-foreground">
            {phase === 'approving' ? 'Connecting desktop...' : 'Checking pairing code...'}
          </h1>
        )}

        {phase === 'ready' && (
          <>
            <h1 className="text-xl font-semibold text-foreground">Connect this desktop to Rivly?</h1>
            <p className="text-sm text-muted-foreground">
              A desktop app is requesting access to your Rivly account. Only approve this if you just started "Connect to Rivly" on that computer yourself.
            </p>
            <button
              onClick={handleApprove}
              className="w-full h-11 rounded-full bg-primary text-primary-foreground font-medium"
            >
              Approve this desktop
            </button>
          </>
        )}

        {phase === 'approved' && (
          <>
            <h1 className="text-xl font-semibold text-foreground">Desktop connected</h1>
            <p className="text-sm text-muted-foreground">You can close this tab and go back to the desktop app.</p>
          </>
        )}

        {phase === 'error' && (
          <>
            <h1 className="text-xl font-semibold text-foreground">Couldn't connect</h1>
            <p className="text-sm text-muted-foreground">{errorMessage}</p>
          </>
        )}
      </div>
    </div>
  );
}
