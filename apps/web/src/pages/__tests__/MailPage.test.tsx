import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useInboxRadar', () => ({ useInboxRadar: vi.fn() }));
vi.mock('@/lib/googleConnect', () => ({ connectGoogleOffline: vi.fn() }));
vi.mock('@/lib/api', () => ({
  api: {
    mail: {
      list: vi.fn(),
      get: vi.fn(),
      reply: vi.fn(),
      archive: vi.fn(),
      markRead: vi.fn(),
    },
  },
}));

import MailPage from '@/pages/MailPage';
import { useInboxRadar } from '@/hooks/useInboxRadar';
import { connectGoogleOffline } from '@/lib/googleConnect';
import { api } from '@/lib/api';

function renderPage() {
  return render(
    <MemoryRouter>
      <MailPage />
    </MemoryRouter>
  );
}

function connectedStatus(overrides: Partial<Record<string, any>> = {}) {
  return { connected: true, gmailConnected: true, needsReconnect: false, ...overrides };
}

const MESSAGE_1 = { id: 'm1', subject: 'Hello', snippet: 'hi there', sender: 'a@b.com', date: '2026-01-01' };
const MESSAGE_2 = { id: 'm2', subject: 'Second', snippet: 'another one', sender: 'c@d.com', date: '2026-01-02' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('MailPage — list', () => {
  it('renders the message list from api.mail.list on mount', async () => {
    (useInboxRadar as any).mockReturnValue({ status: connectedStatus() });
    (api.mail.list as any).mockResolvedValue({ messages: [MESSAGE_1, MESSAGE_2], nextPageToken: null });

    renderPage();

    await waitFor(() => expect(screen.getByText('Hello')).toBeInTheDocument());
    expect(screen.getByText('Second')).toBeInTheDocument();
    expect(api.mail.list).toHaveBeenCalledWith();
  });

  it('loads more messages when nextPageToken is present and Load more is clicked', async () => {
    (useInboxRadar as any).mockReturnValue({ status: connectedStatus() });
    (api.mail.list as any)
      .mockResolvedValueOnce({ messages: [MESSAGE_1], nextPageToken: 'tok123' })
      .mockResolvedValueOnce({ messages: [MESSAGE_2], nextPageToken: null });

    renderPage();

    await waitFor(() => expect(screen.getByText('Hello')).toBeInTheDocument());
    const loadMore = screen.getByRole('button', { name: /load more/i });
    fireEvent.click(loadMore);

    await waitFor(() => expect(screen.getByText('Second')).toBeInTheDocument());
    expect(api.mail.list).toHaveBeenLastCalledWith('tok123');
    expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
  });

  it('opens a message and shows its full body via api.mail.get', async () => {
    (useInboxRadar as any).mockReturnValue({ status: connectedStatus() });
    (api.mail.list as any).mockResolvedValue({ messages: [MESSAGE_1], nextPageToken: null });
    (api.mail.get as any).mockResolvedValue({
      id: 'm1',
      threadId: 't1',
      messageId: 'mid1',
      subject: 'Hello',
      from: 'a@b.com',
      to: 'me@me.com',
      date: '2026-01-01',
      body: 'Full body text here',
      bodyType: 'text/plain',
    });

    renderPage();
    await waitFor(() => expect(screen.getByText('Hello')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Hello'));

    await waitFor(() => expect(api.mail.get).toHaveBeenCalledWith('m1'));
    expect(await screen.findByText('Full body text here')).toBeInTheDocument();
  });

  it('reply, archive, and mark-read call the matching api.mail method with the message id', async () => {
    (useInboxRadar as any).mockReturnValue({ status: connectedStatus() });
    (api.mail.list as any).mockResolvedValue({ messages: [MESSAGE_1], nextPageToken: null });
    (api.mail.get as any).mockResolvedValue({
      id: 'm1', threadId: 't1', messageId: 'mid1', subject: 'Hello',
      from: 'a@b.com', to: 'me@me.com', date: '2026-01-01', body: 'body', bodyType: 'text/plain',
    });
    (api.mail.reply as any).mockResolvedValue({ success: true });
    (api.mail.archive as any).mockResolvedValue({ success: true });
    (api.mail.markRead as any).mockResolvedValue({ success: true });

    renderPage();
    await waitFor(() => expect(screen.getByText('Hello')).toBeInTheDocument());

    // Mark-read from the list row (first occurrence)
    fireEvent.click(screen.getAllByRole('button', { name: /mark read/i })[0]);
    await waitFor(() => expect(api.mail.markRead).toHaveBeenCalledWith('m1'));

    // Open the message to reach the reply box
    fireEvent.click(screen.getByText('Hello'));
    await screen.findByText('body');

    fireEvent.change(screen.getByPlaceholderText(/write a reply/i), { target: { value: 'Thanks!' } });
    fireEvent.click(screen.getByRole('button', { name: /^reply$/i }));
    await waitFor(() => expect(api.mail.reply).toHaveBeenCalledWith('m1', 'Thanks!'));

    fireEvent.click(screen.getAllByRole('button', { name: /archive/i })[0]);
    await waitFor(() => expect(api.mail.archive).toHaveBeenCalledWith('m1'));
  });
});

describe('MailPage — connection gating', () => {
  it('shows a connect prompt instead of the list when Google is not connected', () => {
    (useInboxRadar as any).mockReturnValue({ status: { connected: false, gmailConnected: false, needsReconnect: false } });

    renderPage();

    expect(screen.getByText(/connect your google account/i)).toBeInTheDocument();
    expect(api.mail.list).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /connect google/i }));
    expect(connectGoogleOffline).toHaveBeenCalledWith(true);
  });

  it('shows a reconnect prompt instead of the list when needsReconnect is true', () => {
    (useInboxRadar as any).mockReturnValue({ status: connectedStatus({ needsReconnect: true }) });

    renderPage();

    expect(screen.getByText(/renewed for full inbox access/i)).toBeInTheDocument();
    expect(api.mail.list).not.toHaveBeenCalled();
  });

  it('shows a connect-Gmail prompt (not a blank/broken state) when connected but Gmail was never requested', () => {
    (useInboxRadar as any).mockReturnValue({
      status: { connected: true, gmailConnected: false, needsReconnect: false },
    });

    renderPage();

    expect(screen.getByRole('button', { name: /connect gmail/i })).toBeInTheDocument();
    expect(api.mail.list).not.toHaveBeenCalled();
    expect(screen.queryByText(/connect your google account/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/renewed for full inbox access/i)).not.toBeInTheDocument();
  });
});
