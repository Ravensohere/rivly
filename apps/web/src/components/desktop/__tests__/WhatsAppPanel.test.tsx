import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const desktopCallMock = vi.fn();
vi.mock('@/lib/desktopApi', () => ({
  desktopCall: (...args: unknown[]) => desktopCallMock(...args),
}));

import { WhatsAppPanel } from '@/components/desktop/WhatsAppPanel';

const CTX = { mode: 'local' as const };

describe('WhatsAppPanel', () => {
  beforeEach(() => {
    desktopCallMock.mockReset();
  });

  it('shows the QR code when not logged in and needs_qr is true', async () => {
    desktopCallMock.mockImplementation(async (_ctx: unknown, req: { path: string }) => {
      if (req.path === '/whatsapp/status') return { logged_in: false, needs_qr: true };
      if (req.path === '/whatsapp/qr') return { image_base64: 'ZmFrZQ==', mime_type: 'image/png' };
      throw new Error(`unexpected call: ${req.path}`);
    });
    render(<WhatsAppPanel ctx={CTX} />);
    const img = await screen.findByAltText(/qr code/i);
    expect(img).toHaveAttribute('src', 'data:image/png;base64,ZmFrZQ==');
  });

  it('shows the chat list when logged in', async () => {
    desktopCallMock.mockImplementation(async (_ctx: unknown, req: { path: string }) => {
      if (req.path === '/whatsapp/status') return { logged_in: true, needs_qr: false };
      if (req.path === '/whatsapp/chats') {
        return { chats: [{ name: 'Mom', last_message: 'See you soon', unread_count: 2 }] };
      }
      throw new Error(`unexpected call: ${req.path}`);
    });
    render(<WhatsAppPanel ctx={CTX} />);
    expect(await screen.findByText('Mom')).toBeInTheDocument();
    expect(screen.getByText('See you soon')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('clicking a chat loads its messages and can send a reply', async () => {
    desktopCallMock.mockImplementation(async (_ctx: unknown, req: { path: string }) => {
      if (req.path === '/whatsapp/status') return { logged_in: true, needs_qr: false };
      if (req.path === '/whatsapp/chats') return { chats: [{ name: 'Mom', last_message: 'See you soon', unread_count: 0 }] };
      if (req.path === '/whatsapp/chats/Mom/messages') {
        return { messages: [{ from_me: false, text: 'See you soon', timestamp: '2026-12-09T10:00:00Z' }] };
      }
      if (req.path === '/whatsapp/send') return { sent: true };
      throw new Error(`unexpected call: ${req.path}`);
    });
    render(<WhatsAppPanel ctx={CTX} />);
    fireEvent.click(await screen.findByText('Mom'));
    expect(await screen.findByText('See you soon')).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/message mom/i);
    fireEvent.change(input, { target: { value: 'On my way!' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await vi.waitFor(() =>
      expect(desktopCallMock).toHaveBeenCalledWith(
        CTX,
        {
          method: 'POST',
          path: '/whatsapp/send',
          body: { chat_name: 'Mom', text: 'On my way!' },
        },
        210_000,
      ),
    );
  });

  it('URL-encodes the chat name when loading messages', async () => {
    desktopCallMock.mockImplementation(async (_ctx: unknown, req: { path: string }) => {
      if (req.path === '/whatsapp/status') return { logged_in: true, needs_qr: false };
      if (req.path === '/whatsapp/chats') return { chats: [{ name: 'Team Sync 😀', last_message: 'hi', unread_count: 0 }] };
      if (req.path === '/whatsapp/chats/Team%20Sync%20%F0%9F%98%80/messages') return { messages: [] };
      throw new Error(`unexpected call: ${req.path}`);
    });
    render(<WhatsAppPanel ctx={CTX} />);
    fireEvent.click(await screen.findByText('Team Sync 😀'));
    await screen.findByPlaceholderText(/message team sync/i);
  });

  it('surfaces the real 502 DOM-drift error message instead of a generic fallback', async () => {
    desktopCallMock.mockImplementation(async (_ctx: unknown, req: { path: string }) => {
      if (req.path === '/whatsapp/status') {
        throw new Error("WhatsApp Web layout changed - couldn't find the chat list element");
      }
      throw new Error(`unexpected call: ${req.path}`);
    });
    render(<WhatsAppPanel ctx={CTX} />);
    expect(await screen.findByText(/WhatsApp Web layout changed - couldn't find the chat list element/i)).toBeInTheDocument();
    expect(screen.queryByText(/something went wrong/i)).not.toBeInTheDocument();
  });

  it('surfaces a chat-not-found 404 error on the chat view', async () => {
    desktopCallMock.mockImplementation(async (_ctx: unknown, req: { path: string }) => {
      if (req.path === '/whatsapp/status') return { logged_in: true, needs_qr: false };
      if (req.path === '/whatsapp/chats') return { chats: [{ name: 'Mom', last_message: 'hi', unread_count: 0 }] };
      if (req.path === '/whatsapp/chats/Mom/messages') throw new Error('chat not found');
      throw new Error(`unexpected call: ${req.path}`);
    });
    render(<WhatsAppPanel ctx={CTX} />);
    fireEvent.click(await screen.findByText('Mom'));
    expect(await screen.findByText('chat not found')).toBeInTheDocument();
  });
});
