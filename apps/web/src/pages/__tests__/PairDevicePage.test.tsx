import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const navigateMock = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => navigateMock };
});

const authState: { user: { id: string } | null; loading: boolean; isGuest: boolean } = {
  user: null, loading: false, isGuest: false,
};
vi.mock('@/contexts/AuthContext', () => ({
  useAuthContext: () => authState,
}));

const infoMock = vi.fn();
const approveMock = vi.fn();
vi.mock('@/lib/api', () => ({
  api: { pairing: { info: (...a: unknown[]) => infoMock(...a), approve: (...a: unknown[]) => approveMock(...a) } },
}));

import PairDevicePage from '../PairDevicePage';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <PairDevicePage />
    </MemoryRouter>,
  );
}

describe('PairDevicePage', () => {
  beforeEach(() => {
    navigateMock.mockClear();
    infoMock.mockReset();
    approveMock.mockReset();
    authState.user = null;
    authState.loading = false;
    authState.isGuest = false;
    sessionStorage.clear();
  });

  it('sends an unauthenticated visitor to /login, preserving the code for after sign-in', () => {
    renderAt('/pair?code=ABC12345');
    expect(sessionStorage.getItem('postLoginRedirect')).toBe('/pair?code=ABC12345');
    expect(navigateMock).toHaveBeenCalledWith('/login', { replace: true });
  });

  it('treats a guest session the same as unauthenticated - pairing needs a real account', () => {
    authState.user = { id: 'anon-1' };
    authState.isGuest = true;
    renderAt('/pair?code=ABC12345');
    expect(navigateMock).toHaveBeenCalledWith('/login', { replace: true });
  });

  it('shows an error and never calls the API when no code is in the URL', () => {
    authState.user = { id: 'user-1' };
    renderAt('/pair');
    expect(screen.getByText(/couldn't connect/i)).toBeInTheDocument();
    expect(infoMock).not.toHaveBeenCalled();
  });

  it('shows the approve button once the code checks out, and approves on click', async () => {
    authState.user = { id: 'user-1' };
    infoMock.mockResolvedValueOnce({ status: 'pending' });
    approveMock.mockResolvedValueOnce({ paired: true });

    renderAt('/pair?code=ABC12345');
    await waitFor(() => expect(screen.getByText(/connect this desktop/i)).toBeInTheDocument());

    fireEvent.click(screen.getByText(/approve this desktop/i));
    await waitFor(() => expect(screen.getByText(/desktop connected/i)).toBeInTheDocument());
    expect(approveMock).toHaveBeenCalledWith('ABC12345');
  });

  it('shows the real error message for an expired/invalid code instead of a generic failure', async () => {
    authState.user = { id: 'user-1' };
    infoMock.mockRejectedValueOnce(new Error('This pairing code has expired'));

    renderAt('/pair?code=EXPIRED1');
    await waitFor(() => expect(screen.getByText('This pairing code has expired')).toBeInTheDocument());
  });
});
