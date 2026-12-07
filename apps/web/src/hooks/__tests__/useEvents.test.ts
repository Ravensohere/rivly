import { renderHook, act } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { useEvents } from '../useEvents';

// ── Mock api (events + profile) ─────────────────────────────────────────────
const { listMock, getProfileMock } = vi.hoisted(() => ({
  listMock: vi.fn().mockResolvedValue({ events: [] }),
  getProfileMock: vi.fn().mockResolvedValue({ profile: null }),
}));

vi.mock('@/lib/api', () => ({
  api: {
    events: { list: listMock, create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    profile: { get: getProfileMock, update: vi.fn() },
  },
}));

// ── Mock authClient.useSession to behave like Better Auth's real client:
// every background refetch (here simulated on a 1s interval) replaces the
// session atom's value with a brand-new object even though the underlying
// user is unchanged - this is the identity churn useAuth() must not leak
// to its own `user`/`session` consumers. ───────────────────────────────────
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
        // New object every tick, same underlying fields - mirrors
        // better-auth's refetch behavior on an unchanged session.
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

describe('useEvents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    listMock.mockResolvedValue({ events: [] });
    getProfileMock.mockResolvedValue({ profile: null });
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ inWaitlist: true, status: 'approved', message: 'ok' }),
    }) as any;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not refetch events on an unchanged session over 10 seconds', async () => {
    const { result } = renderHook(() => useEvents());

    // Let the initial mount effects (fetchEvents, waitlist gate, profile) settle.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.isLoading).toBe(false);
    listMock.mockClear();
    const addEventBefore = result.current.addEvent;

    // Advance 10s of simulated session refetches (1/sec), each replacing the
    // underlying session object identity without changing its data.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(listMock).toHaveBeenCalledTimes(0);
    // useAuth()'s `user` must keep a stable identity across unchanged-data
    // session refetches, or every callback derived from it (here: addEvent,
    // which depends on the whole `user` object) churns on every refetch -
    // exactly the kind of unstable reference that re-triggers effects
    // elsewhere in the app.
    expect(result.current.addEvent).toBe(addEventBefore);
  });
});
