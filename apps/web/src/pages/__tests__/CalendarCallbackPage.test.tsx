/**
 * CalendarCallbackPage.test.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Card: calendar-callback (redesign pipeline, Task 4).
 *
 * This page is a transient OAuth-callback screen (route `/calendar/callback`)
 * — a brief loading state that resolves to success (toast + redirect to
 * `/settings`) or error (stay + "Return to Settings"). The real
 * implementation (Cloudflare Worker era) has no client-side session check at
 * all: it goes straight from the `?code=` param to
 * `api.googleOauth.callback(code, redirectUri)` (`@/lib/api`, which hits
 * `worker/src/routes/googleOauth.ts`). "Not logged in" surfaces as
 * `fetchWithAuth` throwing `Error('User not authenticated')` (no bearer
 * token in localStorage) when that call is made — caught by the same
 * catch block as any other worker-call failure, not a distinct code path —
 * so that's how this suite exercises it, rather than the old (Supabase-era)
 * "You must be logged in..." copy, which does not exist in the real page.
 *
 * Same precedent as `auth-callback`: the real risk is error/edge-case
 * handling, not visual surface area, so these tests weight that — the
 * `?error=` IdP-denial param, missing `code`, the worker-call failure (401
 * vs. other status), a `data.error` payload, the not-authenticated case, and
 * an unexpected throw — alongside the happy path.
 *
 * Two blocks, same discipline as the other redesign-pipeline test files:
 *  - "baseline contract" — status transitions, error copy, and the
 *    "Return to Settings" escape hatch.
 *  - "redesign" — the measured AA contrast failure shared by all three
 *    `text-muted-foreground` sites on this page's plain `bg-background`
 *    (no gradient).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const mockCallback = vi.fn();
vi.mock('@/lib/api', () => ({
  api: {
    googleOauth: {
      callback: (...args: unknown[]) => mockCallback(...args),
    },
  },
}));

import CalendarCallbackPage from '../CalendarCallbackPage';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CalendarCallbackPage />
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  mockNavigate.mockClear();
  mockCallback.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('CalendarCallbackPage — baseline contract', () => {
  it('shows the loading state immediately on mount', () => {
    mockCallback.mockResolvedValue({ success: true });
    renderAt('/calendar/callback?code=abc123');

    expect(screen.getByText('Connecting Calendar...')).toBeInTheDocument();
    expect(screen.getByText('Please wait a moment')).toBeInTheDocument();
  });

  it('shows the error state immediately when the URL carries ?error= without calling the worker', async () => {
    renderAt('/calendar/callback?error=access_denied&error_description=User%20denied%20access');

    await waitFor(() => {
      expect(screen.getByText('Connection failed')).toBeInTheDocument();
    });
    expect(screen.getByText('User denied access')).toBeInTheDocument();
    expect(mockCallback).not.toHaveBeenCalled();
  });

  it('falls back to the bare error code when ?error= has no error_description', async () => {
    renderAt('/calendar/callback?error=server_error');

    await waitFor(() => {
      expect(screen.getByText('server_error')).toBeInTheDocument();
    });
  });

  it('shows "No authorization code received" when ?code= is missing (and no ?error=)', async () => {
    renderAt('/calendar/callback');

    await waitFor(() => {
      expect(screen.getByText('No authorization code received')).toBeInTheDocument();
    });
    expect(mockCallback).not.toHaveBeenCalled();
  });

  it('shows the not-authenticated error when there is no bearer token', async () => {
    mockCallback.mockRejectedValue(new Error('User not authenticated'));
    renderAt('/calendar/callback?code=abc123');

    await waitFor(() => {
      expect(screen.getByText('User not authenticated')).toBeInTheDocument();
    });
  });

  it('shows a specific message for a 401 from the worker', async () => {
    mockCallback.mockRejectedValue(new Error('API Error: 401 Unauthorized'));
    renderAt('/calendar/callback?code=abc123');

    await waitFor(() => {
      expect(
        screen.getByText(
          'Authentication failed. Please try logging out and back in, then reconnect your calendar.'
        )
      ).toBeInTheDocument();
    });
  });

  it('shows the worker error message for a non-401 failure', async () => {
    mockCallback.mockRejectedValue(new Error('Google OAuth not configured'));
    renderAt('/calendar/callback?code=abc123');

    await waitFor(() => {
      expect(screen.getByText('Google OAuth not configured')).toBeInTheDocument();
    });
  });

  it('shows the data.error payload when the worker responds 200 with an error field', async () => {
    mockCallback.mockResolvedValue({ error: 'Failed to save connection' });
    renderAt('/calendar/callback?code=abc123');

    await waitFor(() => {
      expect(screen.getByText('Failed to save connection')).toBeInTheDocument();
    });
  });

  it('shows success and redirects to /settings after a brief delay', async () => {
    mockCallback.mockResolvedValue({ success: true, email: 'a@b.com' });
    renderAt('/calendar/callback?code=abc123');

    await waitFor(() => {
      expect(screen.getByText('Calendar Connected!')).toBeInTheDocument();
    });
    expect(screen.getByText('Your events will now appear in Rivly')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1500);
    expect(mockNavigate).toHaveBeenCalledWith('/settings', { replace: true });
  });

  it('falls back to the generic connect-calendar message when the worker error carries no text', async () => {
    mockCallback.mockRejectedValue(new Error(''));
    renderAt('/calendar/callback?code=abc123');

    await waitFor(() => {
      expect(screen.getByText('Connection failed')).toBeInTheDocument();
    });
    expect(screen.getByText('Failed to connect calendar. Please try again.')).toBeInTheDocument();
  });

  it('navigates to /settings (replacing history) when "Return to Settings" is clicked on error', async () => {
    renderAt('/calendar/callback?error=access_denied');

    await waitFor(() => {
      expect(screen.getByText('Connection failed')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('Return to Settings'));

    expect(mockNavigate).toHaveBeenCalledWith('/settings', { replace: true });
  });
});

describe('CalendarCallbackPage — redesign (contrast fix)', () => {
  const FIXED_MUTED = 'text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]';

  it('loading subtext uses the AA-passing muted color, not the failing shared token', () => {
    mockCallback.mockResolvedValue({ success: true });
    renderAt('/calendar/callback?code=abc123');

    const node = screen.getByText('Please wait a moment');
    expect(node.className).not.toContain('text-muted-foreground');
    expect(node.className).toContain(FIXED_MUTED);
  });

  it('success subtext uses the AA-passing muted color', async () => {
    mockCallback.mockResolvedValue({ success: true });
    renderAt('/calendar/callback?code=abc123');

    const node = await waitFor(() => screen.getByText('Your events will now appear in Rivly'));
    expect(node.className).not.toContain('text-muted-foreground');
    expect(node.className).toContain(FIXED_MUTED);
  });

  it('error message text uses the AA-passing muted color', async () => {
    renderAt('/calendar/callback?error=access_denied&error_description=Denied');

    const node = await waitFor(() => screen.getByText('Denied'));
    expect(node.className).not.toContain('text-muted-foreground');
    expect(node.className).toContain(FIXED_MUTED);
  });
});
