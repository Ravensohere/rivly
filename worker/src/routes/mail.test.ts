import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { Variables } from '../types';

const {
  getFreshAccessTokenMock,
  fetchGmailInboxListMock,
  fetchGmailMessageFullMock,
  fetchGmailSentMock,
  fetchGmailThreadLastSenderMock,
  sendGmailReplyMock,
  createGmailDraftMock,
  archiveGmailMessageMock,
  markGmailReadMock,
} = vi.hoisted(() => ({
  getFreshAccessTokenMock: vi.fn(),
  fetchGmailInboxListMock: vi.fn(),
  fetchGmailMessageFullMock: vi.fn(),
  fetchGmailSentMock: vi.fn(),
  fetchGmailThreadLastSenderMock: vi.fn(),
  sendGmailReplyMock: vi.fn(),
  createGmailDraftMock: vi.fn(),
  archiveGmailMessageMock: vi.fn(),
  markGmailReadMock: vi.fn(),
}));

vi.mock('../services/google', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/google')>();
  return {
    ...actual,
    getFreshAccessToken: getFreshAccessTokenMock,
    fetchGmailInboxList: fetchGmailInboxListMock,
    fetchGmailMessageFull: fetchGmailMessageFullMock,
    fetchGmailSent: fetchGmailSentMock,
    fetchGmailThreadLastSender: fetchGmailThreadLastSenderMock,
    sendGmailReply: sendGmailReplyMock,
    createGmailDraft: createGmailDraftMock,
    archiveGmailMessage: archiveGmailMessageMock,
    markGmailRead: markGmailReadMock,
  };
});

import mailRoutes from './mail';
import { GmailApiError } from '../services/google';

const FULL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.send';
const OLD_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

function appWithUser(userId = 'u1') {
  const app = new Hono<{ Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('userId', userId);
    await next();
  });
  app.route('/mail', mailRoutes);
  return app;
}

function dbWithConnection(row: Record<string, unknown> | null) {
  return {
    prepare: () => ({
      bind: () => ({
        first: async () => row,
      }),
    }),
  };
}

describe('mail routes', () => {
  beforeEach(() => {
    getFreshAccessTokenMock.mockReset();
    fetchGmailInboxListMock.mockReset();
    fetchGmailMessageFullMock.mockReset();
    fetchGmailSentMock.mockReset();
    fetchGmailThreadLastSenderMock.mockReset();
    sendGmailReplyMock.mockReset();
    createGmailDraftMock.mockReset();
    archiveGmailMessageMock.mockReset();
    markGmailReadMock.mockReset();
    getFreshAccessTokenMock.mockResolvedValue({ accessToken: 'tok', expiresAt: null });
  });

  describe('GET /messages', () => {
    it('401s when the user has no Google connection', async () => {
      const app = appWithUser();
      const res = await app.request('/mail/messages', {}, { APP_DB: dbWithConnection(null) } as any);
      expect(res.status).toBe(401);
    });

    it('403s with a reconnect hint when connected under the old scope', async () => {
      const app = appWithUser();
      const res = await app.request(
        '/mail/messages',
        {},
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: OLD_SCOPE }) } as any
      );
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toMatch(/reconnect/i);
      expect(fetchGmailInboxListMock).not.toHaveBeenCalled();
    });

    it('200s with messages+nextPageToken for a properly-scoped connection', async () => {
      fetchGmailInboxListMock.mockResolvedValue({
        messages: [
          { source_ref: 'm1', subject: 'Hi', snippet: 'snip', sender: 'a@b.com', date: '2026-01-01', meeting_url: null, starts_at: null },
        ],
        nextPageToken: 'np1',
      });
      const app = appWithUser();
      const res = await app.request(
        '/mail/messages',
        {},
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: FULL_SCOPE }) } as any
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { messages: any[]; nextPageToken: string | null };
      expect(body.nextPageToken).toBe('np1');
      expect(body.messages).toEqual([{ id: 'm1', subject: 'Hi', snippet: 'snip', sender: 'a@b.com', date: '2026-01-01' }]);
      expect(fetchGmailInboxListMock).toHaveBeenCalledWith('tok', undefined);
    });

    it('forwards the pageToken query param to fetchGmailInboxList', async () => {
      fetchGmailInboxListMock.mockResolvedValue({ messages: [], nextPageToken: null });
      const app = appWithUser();
      const res = await app.request(
        '/mail/messages?pageToken=xyz',
        {},
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: FULL_SCOPE }) } as any
      );
      expect(res.status).toBe(200);
      expect(fetchGmailInboxListMock).toHaveBeenCalledWith('tok', 'xyz');
    });

    it('returns a typed error response, not a raw 500, when fetchGmailInboxList throws GmailApiError', async () => {
      fetchGmailInboxListMock.mockRejectedValue(new GmailApiError(429, 'rate limited'));
      const app = appWithUser();
      const res = await app.request(
        '/mail/messages',
        {},
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: FULL_SCOPE }) } as any
      );
      expect(res.status).toBe(429);
      const body = (await res.json()) as { error: string };
      expect(typeof body.error).toBe('string');
      expect(body.error.length).toBeGreaterThan(0);
    });
  });

  describe('GET /messages/:id', () => {
    const fullMessage = {
      id: 'm1',
      threadId: 't1',
      messageId: '<msg@1>',
      subject: 'Hi',
      from: 'a@b.com',
      to: 'me@x.com',
      date: '2026-01-01',
      body: 'hello',
      bodyType: 'text/plain' as const,
    };

    it('401s when the user has no Google connection', async () => {
      const app = appWithUser();
      const res = await app.request('/mail/messages/m1', {}, { APP_DB: dbWithConnection(null) } as any);
      expect(res.status).toBe(401);
    });

    it('403s with a reconnect hint when connected under the old scope', async () => {
      const app = appWithUser();
      const res = await app.request(
        '/mail/messages/m1',
        {},
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: OLD_SCOPE }) } as any
      );
      expect(res.status).toBe(403);
    });

    it('200s with the full message for a properly-scoped connection', async () => {
      fetchGmailMessageFullMock.mockResolvedValue(fullMessage);
      const app = appWithUser();
      const res = await app.request(
        '/mail/messages/m1',
        {},
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: FULL_SCOPE }) } as any
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual(fullMessage);
      expect(fetchGmailMessageFullMock).toHaveBeenCalledWith('tok', 'm1');
    });
  });

  describe('POST /messages/:id/reply', () => {
    it('200s and calls sendGmailReply with the right threadId', async () => {
      fetchGmailMessageFullMock.mockResolvedValue({
        id: 'm1',
        threadId: 't1',
        messageId: '<msg@1>',
        subject: 'Hi',
        from: 'a@b.com',
        to: 'me@x.com',
        date: '2026-01-01',
        body: 'hello',
        bodyType: 'text/plain',
      });
      const app = appWithUser();
      const res = await app.request(
        '/mail/messages/m1/reply',
        { method: 'POST', body: JSON.stringify({ body: 'Thanks!' }), headers: { 'Content-Type': 'application/json' } },
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: FULL_SCOPE }) } as any
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { success: boolean };
      expect(body.success).toBe(true);
      expect(sendGmailReplyMock).toHaveBeenCalledWith('tok', {
        threadId: 't1',
        inReplyToMessageId: '<msg@1>',
        to: 'a@b.com',
        subject: 'Hi',
        body: 'Thanks!',
      });
    });

    it('400s when body is missing', async () => {
      const app = appWithUser();
      const res = await app.request(
        '/mail/messages/m1/reply',
        { method: 'POST', body: JSON.stringify({}), headers: { 'Content-Type': 'application/json' } },
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: FULL_SCOPE }) } as any
      );
      expect(res.status).toBe(400);
    });
  });

  describe('POST /messages/:id/archive', () => {
    it('200s and calls archiveGmailMessage', async () => {
      archiveGmailMessageMock.mockResolvedValue(undefined);
      const app = appWithUser();
      const res = await app.request(
        '/mail/messages/m1/archive',
        { method: 'POST' },
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: FULL_SCOPE }) } as any
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { success: boolean };
      expect(body.success).toBe(true);
      expect(archiveGmailMessageMock).toHaveBeenCalledWith('tok', 'm1');
    });
  });

  describe('POST /draft', () => {
    it('400s when to/subject/body missing', async () => {
      const app = appWithUser();
      const res = await app.request(
        '/mail/draft',
        { method: 'POST', body: JSON.stringify({ to: 'a@b.com' }), headers: { 'Content-Type': 'application/json' } },
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: FULL_SCOPE }) } as any
      );
      expect(res.status).toBe(400);
    });

    it('200s and creates a real draft via createGmailDraft, never sends', async () => {
      createGmailDraftMock.mockResolvedValue({ draftId: 'd1', messageId: 'm1' });
      const app = appWithUser();
      const res = await app.request(
        '/mail/draft',
        {
          method: 'POST',
          body: JSON.stringify({ to: 'a@b.com', subject: 'Hi', body: 'Draft body' }),
          headers: { 'Content-Type': 'application/json' },
        },
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: FULL_SCOPE }) } as any
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { success: boolean; draftId: string };
      expect(body.success).toBe(true);
      expect(body.draftId).toBe('d1');
      expect(createGmailDraftMock).toHaveBeenCalledWith('tok', { to: 'a@b.com', subject: 'Hi', body: 'Draft body', threadId: undefined });
      expect(sendGmailReplyMock).not.toHaveBeenCalled();
    });
  });

  describe('GET /unanswered', () => {
    it('returns only threads whose last message is still the user\'s own sent one', async () => {
      const oldMs = Date.now() - 5 * 24 * 60 * 60 * 1000;
      fetchGmailSentMock.mockResolvedValue([
        {
          id: 'm1',
          threadId: 't1',
          internalDate: String(oldMs),
          payload: { headers: [{ name: 'Subject', value: 'Waiting' }, { name: 'To', value: 'x@y.com' }] },
        },
        {
          id: 'm2',
          threadId: 't2',
          internalDate: String(oldMs),
          payload: { headers: [{ name: 'Subject', value: 'Answered' }, { name: 'To', value: 'z@y.com' }] },
        },
      ]);
      fetchGmailThreadLastSenderMock.mockImplementation(async (_tok: string, threadId: string) => ({
        messageCount: 2,
        lastMessageFromMe: threadId === 't1',
      }));
      const app = appWithUser();
      const res = await app.request(
        '/mail/unanswered',
        {},
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: FULL_SCOPE }) } as any
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { unanswered: any[] };
      expect(body.unanswered).toHaveLength(1);
      expect(body.unanswered[0]).toMatchObject({ threadId: 't1', subject: 'Waiting', to: 'x@y.com' });
    });
  });

  describe('POST /messages/:id/read', () => {
    it('200s and calls markGmailRead', async () => {
      markGmailReadMock.mockResolvedValue(undefined);
      const app = appWithUser();
      const res = await app.request(
        '/mail/messages/m1/read',
        { method: 'POST' },
        { APP_DB: dbWithConnection({ access_token: 'a', refresh_token: 'r', expires_at: null, scope: FULL_SCOPE }) } as any
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { success: boolean };
      expect(body.success).toBe(true);
      expect(markGmailReadMock).toHaveBeenCalledWith('tok', 'm1');
    });
  });
});
