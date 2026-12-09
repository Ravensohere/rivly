import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  hasGmailScope,
  hasGmailSendScope,
  normalizeGmailMessage,
  normalizeCalendarEvent,
  extractMeetingUrl,
  buildGmailQuery,
  orderSweepQuery,
  GmailApiError,
  gmailFailureHint,
  isInvalidGrant,
  normalizeSentMessage,
  fetchGmailInboxList,
  fetchGmailMessageFull,
  sendGmailReply,
  archiveGmailMessage,
  markGmailRead,
} from './google';

afterEach(() => vi.unstubAllGlobals());

/** Mock fetch by URL substring, in call order; each handler returns a Response-like object. */
function mockFetchByUrl(handlers: Array<{ match: string | RegExp; respond: () => any }>) {
  const calls: Array<{ url: string; init: any }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: any) => {
      calls.push({ url, init });
      const h = handlers.find((x) =>
        typeof x.match === 'string' ? url.includes(x.match) : x.match.test(url)
      );
      if (!h) throw new Error(`unmocked fetch: ${url}`);
      return h.respond();
    })
  );
  return calls;
}

function okJson(data: any) {
  return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
}

function fail(status: number, body = 'error') {
  return { ok: false, status, json: async () => ({}), text: async () => body };
}

describe('hasGmailScope', () => {
  it('returns false for a readonly-only scope string (needs upgrade)', () => {
    expect(
      hasGmailScope('https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/gmail.readonly')
    ).toBe(false);
  });
  it('returns true once gmail.modify is present', () => {
    expect(
      hasGmailScope('https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/gmail.modify')
    ).toBe(true);
  });
  it('false when absent or null', () => {
    expect(hasGmailScope('https://www.googleapis.com/auth/calendar.readonly')).toBe(false);
    expect(hasGmailScope(null)).toBe(false);
  });
});

describe('hasGmailSendScope', () => {
  it('returns true only when gmail.send is present', () => {
    expect(hasGmailSendScope('https://www.googleapis.com/auth/gmail.modify')).toBe(false);
    expect(
      hasGmailSendScope('https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.send')
    ).toBe(true);
    expect(hasGmailSendScope(null)).toBe(false);
  });
});

describe('normalizeGmailMessage', () => {
  it('pulls subject + sender from headers, snippet + internalDate', () => {
    const msg = {
      id: 'abc',
      snippet: 'Pay your fee',
      internalDate: '1750800000000',
      payload: { headers: [
        { name: 'Subject', value: 'Fee due' },
        { name: 'From', value: 'Bursar <fees@clg.edu>' },
      ] },
    };
    const n = normalizeGmailMessage(msg);
    expect(n.source_ref).toBe('abc');
    expect(n.subject).toBe('Fee due');
    expect(n.sender).toContain('fees@clg.edu');
    expect(n.snippet).toBe('Pay your fee');
    expect(n.date).toMatch(/^\d{4}-\d{2}-\d{2}/);
  });
});

describe('normalizeCalendarEvent', () => {
  it('uses summary as subject and start as date', () => {
    const ev = { id: 'e1', summary: 'Dentist', start: { dateTime: '2026-06-27T10:00:00+05:30' } };
    const n = normalizeCalendarEvent(ev);
    expect(n.source_ref).toBe('e1');
    expect(n.subject).toBe('Dentist');
    expect(n.date).toContain('2026-06-27');
  });

  it('exposes hangoutLink and exact start time so the meeting is joinable', () => {
    const ev = {
      id: 'e2',
      summary: 'Standup',
      start: { dateTime: '2026-06-27T10:00:00+05:30' },
      hangoutLink: 'https://meet.google.com/abc-defg-hij',
    };
    const n = normalizeCalendarEvent(ev);
    expect(n.meeting_url).toBe('https://meet.google.com/abc-defg-hij');
    expect(n.starts_at).toBe('2026-06-27T10:00:00+05:30');
  });

  it('falls back to conferenceData video entry point', () => {
    const ev = {
      id: 'e3',
      summary: 'Client call',
      start: { dateTime: '2026-06-27T10:00:00Z' },
      conferenceData: {
        entryPoints: [
          { entryPointType: 'phone', uri: 'tel:+911234567890' },
          { entryPointType: 'video', uri: 'https://zoom.us/j/9876543210' },
        ],
      },
    };
    expect(normalizeCalendarEvent(ev).meeting_url).toBe('https://zoom.us/j/9876543210');
  });

  it('leaves starts_at null for all-day events', () => {
    const ev = { id: 'e4', summary: 'Holiday', start: { date: '2026-06-27' } };
    const n = normalizeCalendarEvent(ev);
    expect(n.starts_at).toBeNull();
    expect(n.date).toBe('2026-06-27');
  });
});

describe('extractMeetingUrl', () => {
  it('finds Meet, Zoom, and Teams links in free text', () => {
    expect(extractMeetingUrl('Join at https://meet.google.com/xyz-abcd-efg now')).toBe(
      'https://meet.google.com/xyz-abcd-efg'
    );
    expect(extractMeetingUrl('https://us02web.zoom.us/j/123456789?pwd=xy')).toBe(
      'https://us02web.zoom.us/j/123456789?pwd=xy'
    );
    expect(extractMeetingUrl(null, 'see https://teams.microsoft.com/l/meetup-join/abc')).toBe(
      'https://teams.microsoft.com/l/meetup-join/abc'
    );
  });

  it('strips trailing punctuation', () => {
    expect(extractMeetingUrl('Link: https://meet.google.com/abc-defg-hij.')).toBe(
      'https://meet.google.com/abc-defg-hij'
    );
  });

  it('returns null when there is no conference link', () => {
    expect(extractMeetingUrl('no link here', null, undefined)).toBeNull();
    expect(extractMeetingUrl('https://example.com/not-a-meeting')).toBeNull();
  });
});

describe('buildGmailQuery', () => {
  it('excludes promotions unless the user opted in', () => {
    expect(buildGmailQuery(['deadline', 'bill'])).toContain('-category:promotions');
    expect(buildGmailQuery(['deadline', 'promotion'])).not.toContain('-category:promotions');
  });

  it('always drops social and forums noise, and looks back a week', () => {
    const q = buildGmailQuery(['deadline']);
    expect(q).toContain('-category:social');
    expect(q).toContain('-category:forums');
    expect(q).toContain('newer_than:7d');
    expect(q).toContain('in:inbox');
  });
});

describe('gmailFailureHint', () => {
  it('names the disabled-API case, which is the fixable one', () => {
    const e = new GmailApiError(403, 'Gmail API has not been used in project 2541182778 before or it is disabled.');
    expect(gmailFailureHint(e)).toMatch(/not enabled/i);
    expect(gmailFailureHint(e)).toMatch(/Google Cloud/i);
  });

  it('distinguishes revoked access, expiry, and rate limits', () => {
    expect(gmailFailureHint(new GmailApiError(403, 'insufficient permission'))).toMatch(/Reconnect/i);
    expect(gmailFailureHint(new GmailApiError(401, 'invalid credentials'))).toMatch(/expired/i);
    expect(gmailFailureHint(new GmailApiError(429, 'rate limit'))).toMatch(/rate-limiting/i);
  });

  it('handles non-API errors', () => {
    expect(gmailFailureHint(new Error('network down'))).toMatch(/Could not reach Gmail/i);
  });
});

describe('orderSweepQuery', () => {
  it('targets known merchants and shipping subjects', () => {
    const q = orderSweepQuery();
    expect(q).toContain('from:amazon');
    expect(q).toContain('from:flipkart');
    expect(q).toContain('subject:shipped');
    expect(q).toContain('subject:"out for delivery"');
  });
});

describe('normalizeSentMessage', () => {
  it('pulls subject + recipient from headers, snippet + internalDate', () => {
    const msg = {
      id: 'xyz',
      snippet: 'Sounds good, see you then',
      internalDate: '1750800000000',
      payload: {
        headers: [
          { name: 'Subject', value: 'Re: Meeting' },
          { name: 'To', value: 'Alex <alex@example.com>' },
        ],
      },
    };
    const n = normalizeSentMessage(msg);
    expect(n.source_ref).toBe('xyz');
    expect(n.subject).toBe('Re: Meeting');
    expect(n.recipient).toContain('alex@example.com');
    expect(n.snippet).toBe('Sounds good, see you then');
    expect(n.date).toMatch(/^\d{4}-\d{2}-\d{2}/);
  });
});

describe('isInvalidGrant', () => {
  it('detects a permanently dead refresh token', () => {
    expect(isInvalidGrant('{"error":"invalid_grant","error_description":"Bad Request"}')).toBe(true);
    expect(isInvalidGrant('Token has been expired or revoked.')).toBe(true);
  });

  it('does not treat transient failures as permanent', () => {
    expect(isInvalidGrant('{"error":"internal_failure"}')).toBe(false);
    expect(isInvalidGrant('503 Service Unavailable')).toBe(false);
    expect(isInvalidGrant('')).toBe(false);
  });
});

describe('fetchGmailInboxList', () => {
  it('returns messages and nextPageToken from the Gmail list+batch-get response', async () => {
    mockFetchByUrl([
      {
        match: '/messages?',
        respond: () => okJson({ messages: [{ id: 'm1' }, { id: 'm2' }], nextPageToken: 'tok2' }),
      },
      {
        match: '/messages/m1?',
        respond: () =>
          okJson({
            id: 'm1',
            snippet: 'first',
            internalDate: '1750800000000',
            payload: { headers: [{ name: 'Subject', value: 'One' }, { name: 'From', value: 'a@b.com' }] },
          }),
      },
      {
        match: '/messages/m2?',
        respond: () =>
          okJson({
            id: 'm2',
            snippet: 'second',
            internalDate: '1750800000000',
            payload: { headers: [{ name: 'Subject', value: 'Two' }, { name: 'From', value: 'c@d.com' }] },
          }),
      },
    ]);
    const r = await fetchGmailInboxList('token');
    expect(r.nextPageToken).toBe('tok2');
    expect(r.messages).toHaveLength(2);
    expect(r.messages.map((m) => m.subject)).toEqual(['One', 'Two']);
  });

  it('throws GmailApiError on a non-2xx list response', async () => {
    mockFetchByUrl([{ match: '/messages?', respond: () => fail(403, 'nope') }]);
    await expect(fetchGmailInboxList('token')).rejects.toThrow(GmailApiError);
  });
});

describe('fetchGmailMessageFull', () => {
  it('decodes a base64url plain-text body', async () => {
    // "Hi team, quick update: 50% off + free shipping??" — base64 contains
    // '/', which Gmail's base64url rewrites to '_' (and drops padding).
    const bodyData = 'SGkgdGVhbSwgcXVpY2sgdXBkYXRlOiA1MCUgb2ZmICsgZnJlZSBzaGlwcGluZz8_';
    mockFetchByUrl([
      {
        match: '/messages/m1?',
        respond: () =>
          okJson({
            id: 'm1',
            threadId: 't1',
            payload: {
              headers: [
                { name: 'Subject', value: 'Update' },
                { name: 'From', value: 'a@b.com' },
                { name: 'To', value: 'me@x.com' },
                { name: 'Date', value: 'Mon, 1 Jan 2026 00:00:00 +0000' },
                { name: 'Message-ID', value: '<orig@mail.gmail.com>' },
              ],
              mimeType: 'multipart/alternative',
              parts: [{ mimeType: 'text/plain', body: { data: bodyData } }],
            },
          }),
      },
    ]);
    const msg = await fetchGmailMessageFull('token', 'm1');
    expect(msg.body).toBe('Hi team, quick update: 50% off + free shipping??');
    expect(msg.bodyType).toBe('text/plain');
    expect(msg.messageId).toBe('<orig@mail.gmail.com>');
    expect(msg.threadId).toBe('t1');
  });

  it('falls back to the HTML part when no text/plain part exists, decoding "-" correctly', async () => {
    // "_n>m" -> base64 "X24+bQ==" -> base64url "X24-bQ" (the '-' Gmail uses for '+').
    mockFetchByUrl([
      {
        match: '/messages/m2?',
        respond: () =>
          okJson({
            id: 'm2',
            threadId: 't2',
            payload: {
              mimeType: 'multipart/alternative',
              headers: [],
              parts: [{ mimeType: 'text/html', body: { data: 'X24-bQ' } }],
            },
          }),
      },
    ]);
    const msg = await fetchGmailMessageFull('token', 'm2');
    expect(msg.body).toBe('_n>m');
    expect(msg.bodyType).toBe('text/html');
  });

  it('throws GmailApiError on a non-2xx response', async () => {
    mockFetchByUrl([{ match: '/messages/bad?', respond: () => fail(404, 'not found') }]);
    await expect(fetchGmailMessageFull('token', 'bad')).rejects.toThrow(GmailApiError);
  });
});

describe('sendGmailReply', () => {
  it('posts a message with In-Reply-To and References headers set to the original message-id', async () => {
    const calls = mockFetchByUrl([{ match: '/messages/send', respond: () => okJson({ id: 'sent1' }) }]);
    await sendGmailReply('token', {
      threadId: 't1',
      inReplyToMessageId: '<orig@mail.gmail.com>',
      to: 'a@b.com',
      subject: 'Re: Update',
      body: 'Sounds good.',
    });
    const body = JSON.parse(calls[0].init.body);
    expect(body.threadId).toBe('t1');
    const raw = Buffer.from(body.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8');
    expect(raw).toContain('In-Reply-To: <orig@mail.gmail.com>');
    expect(raw).toContain('References: <orig@mail.gmail.com>');
    expect(raw).toContain('MIME-Version: 1.0');
    expect(raw).toContain('Content-Transfer-Encoding: 8bit');
  });

  it('throws GmailApiError on a non-2xx response', async () => {
    mockFetchByUrl([{ match: '/messages/send', respond: () => fail(400, 'bad request') }]);
    await expect(
      sendGmailReply('token', {
        threadId: 't1',
        inReplyToMessageId: '<orig@mail.gmail.com>',
        to: 'a@b.com',
        subject: 'Re: Update',
        body: 'Sounds good.',
      })
    ).rejects.toThrow(GmailApiError);
  });
});

describe('archiveGmailMessage', () => {
  it('calls modify with removeLabelIds: ["INBOX"]', async () => {
    const calls = mockFetchByUrl([{ match: '/modify', respond: () => okJson({}) }]);
    await archiveGmailMessage('token', 'm1');
    expect(JSON.parse(calls[0].init.body)).toEqual({ removeLabelIds: ['INBOX'] });
  });

  it('throws GmailApiError on a non-2xx response', async () => {
    mockFetchByUrl([{ match: '/modify', respond: () => fail(500, 'boom') }]);
    await expect(archiveGmailMessage('token', 'm1')).rejects.toThrow(GmailApiError);
  });
});

describe('markGmailRead', () => {
  it('calls modify with removeLabelIds: ["UNREAD"]', async () => {
    const calls = mockFetchByUrl([{ match: '/modify', respond: () => okJson({}) }]);
    await markGmailRead('token', 'm1');
    expect(JSON.parse(calls[0].init.body)).toEqual({ removeLabelIds: ['UNREAD'] });
  });

  it('throws GmailApiError on a non-2xx response', async () => {
    mockFetchByUrl([{ match: '/modify', respond: () => fail(401, 'unauthorized') }]);
    await expect(markGmailRead('token', 'm1')).rejects.toThrow(GmailApiError);
  });
});
