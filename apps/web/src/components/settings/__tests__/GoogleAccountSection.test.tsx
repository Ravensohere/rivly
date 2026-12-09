import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/contexts/AuthContext', () => ({ useAuthContext: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: vi.fn() }));
vi.mock('@/hooks/useInboxRadar', () => ({ useInboxRadar: vi.fn() }));
vi.mock('@/hooks/useGoogleCalendarSimple', () => ({ useGoogleCalendarSimple: vi.fn() }));
vi.mock('@/lib/googleConnect', () => ({ connectGoogleOffline: vi.fn() }));

import { GoogleAccountSection } from '@/components/settings/GoogleAccountSection';
import { useAuthContext } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { useInboxRadar } from '@/hooks/useInboxRadar';
import { useGoogleCalendarSimple } from '@/hooks/useGoogleCalendarSimple';
import { connectGoogleOffline } from '@/lib/googleConnect';

beforeEach(() => {
  vi.clearAllMocks();
  (useAuthContext as any).mockReturnValue({ user: { email: 'a@b.com' }, isGoogleEnabled: true });
  (useToast as any).mockReturnValue({ toast: vi.fn() });
  (useGoogleCalendarSimple as any).mockReturnValue({ disconnectCalendar: vi.fn() });
});

describe('GoogleAccountSection — reconnect prompt', () => {
  it('shows a reconnect prompt when status.needsReconnect is true', () => {
    (useInboxRadar as any).mockReturnValue({
      status: { connected: true, gmailConnected: false, needsReconnect: true },
    });
    render(<GoogleAccountSection />);
    expect(screen.getByText(/reconnect/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /reconnect for full gmail access/i }));
    expect(connectGoogleOffline).toHaveBeenCalledWith(true);
  });

  it('does not show the reconnect prompt when needsReconnect is false', () => {
    (useInboxRadar as any).mockReturnValue({
      status: { connected: true, gmailConnected: true, needsReconnect: false },
    });
    render(<GoogleAccountSection />);
    expect(screen.queryByRole('button', { name: /reconnect for full gmail access/i })).not.toBeInTheDocument();
  });
});
