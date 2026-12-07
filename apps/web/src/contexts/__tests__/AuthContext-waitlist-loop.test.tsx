import { render, act } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { useEffect } from 'react';
import { AuthProvider } from '../AuthContext';
import { useAuthContext } from '../AuthContext';

// ── Mock api (profile.get, used by useAuth's own profile-fetch effect) ─────
vi.mock('@/lib/api', () => ({
  api: {
    profile: { get: vi.fn().mockResolvedValue({ profile: null }), update: vi.fn() },
    events: { list: vi.fn().mockResolvedValue({ events: [] }), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  },
}));

// ── Mock authClient.useSession exactly like useEvents.test.ts: a session
// that "refetches" every simulated second, replacing its wrapper object
// identity even though the underlying user is unchanged. ───────────────────
vi.mock('@/lib/authClient', () => {
  const React = require('react');
  return {
    authClient: {
      useSession: () => {
        const [tick, setTick] = React.useState(0);
        React.useEffect(() => {
          const id = setInterval(() => setTick((t: number) => t + 1), 1000);
          return () => clearInterval(id);
        }, []);
        return {
          data: {
            user: { id: 'user-123', email: 'test@test.com', name: 'Test User' },
            session: { token: 'tok-abc' },
          },
          _tick: tick,
        };
      },
      signOut: vi.fn().mockResolvedValue({}),
    },
    clearBearerToken: vi.fn(),
  };
});

// getWaitlistStatus is App.tsx's OWN waitlist check (apps/web/src/services/waitlistService.ts),
// separate from useAuth.ts's internal enforceWaitlistGate - this test targets App.tsx's effect.
const getWaitlistStatusMock = vi.fn().mockResolvedValue('approved');
vi.mock('@/services/waitlistService', () => ({
  getWaitlistStatus: getWaitlistStatusMock,
}));

/**
 * Reproduces App.tsx's "Check waitlist status" effect verbatim (lines ~148-167):
 * a useEffect keyed on the whole `user` object (not `user.id`) from
 * useAuthContext(), which calls getWaitlistStatus(user.email) - a real network
 * call - on every dependency change. If useAuthContext()'s `user` churns
 * identity on every unchanged-data session refetch, this fires repeatedly;
 * if useAuth.ts's memoization holds, it fires once.
 */
function WaitlistCheckHarness() {
  const { user, isGuest } = useAuthContext();

  useEffect(() => {
    const checkWaitlist = async () => {
      if (user?.email && !isGuest) {
        await getWaitlistStatusMock(user.email);
      }
    };
    checkWaitlist();
  }, [user, isGuest]);

  return null;
}

describe('App.tsx waitlist-check effect (via real AuthProvider/useAuth pipeline)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    getWaitlistStatusMock.mockResolvedValue('approved');
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ inWaitlist: true, status: 'approved', message: 'ok' }),
    }) as any;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not re-check the waitlist on an unchanged session over 10 seconds', async () => {
    render(
      <AuthProvider>
        <WaitlistCheckHarness />
      </AuthProvider>
    );

    // Let the initial mount settle (useAuth's own effects + this harness's).
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    getWaitlistStatusMock.mockClear();

    // Advance 10s of simulated session refetches (1/sec), each replacing the
    // underlying session object identity without changing its data.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(getWaitlistStatusMock).toHaveBeenCalledTimes(0);
  });
});
