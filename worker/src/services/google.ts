// worker/src/services/google.ts
import { Bindings } from '../types';
import type { InboxCategory } from '../config/inboxCategories';

const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

export function hasGmailScope(scope: string | null | undefined): boolean {
  return !!scope && scope.split(/\s+/).includes(GMAIL_SCOPE);
}

export function hasGmailSendScope(scope: string | null | undefined): boolean {
  return !!scope && scope.split(/\s+/).includes(GMAIL_SEND_SCOPE);
}

function header(msg: any, name: string): string {
  const headers = msg?.payload?.headers || [];
  const h = headers.find((x: any) => (x.name || '').toLowerCase() === name.toLowerCase());
  return h?.value || '';
}

/** Video-call links we can offer a one-tap "Join" for. */
const MEETING_URL_RE =
  /https?:\/\/(?:[\w-]+\.)*(?:meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|meet\.jit\.si|gotomeeting\.com|bluejeans\.com|chime\.aws|around\.co)\/[^\s<>"')\]]+/i;

/** First joinable conference URL found in free text, or null. */
export function extractMeetingUrl(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    if (!t) continue;
    const m = t.match(MEETING_URL_RE);
    if (m) return m[0].replace(/[.,;:]+$/, '');
  }
  return null;
}

export function normalizeGmailMessage(msg: any) {
  const ms = Number(msg?.internalDate);
  const date = Number.isFinite(ms) ? new Date(ms).toISOString() : new Date().toISOString();
  const snippet = (msg?.snippet || '').slice(0, 300);
  const subject = header(msg, 'Subject') || '(no subject)';
  return {
    source_ref: String(msg?.id || ''),
    subject,
    snippet,
    sender: header(msg, 'From'),
    date,
    // A calendar invite mailed to you often carries the join link in the snippet.
    meeting_url: extractMeetingUrl(snippet, subject),
    starts_at: null as string | null,
  };
}

export function normalizeSentMessage(msg: any) {
  const ms = Number(msg?.internalDate);
  const date = Number.isFinite(ms) ? new Date(ms).toISOString() : new Date().toISOString();
  return {
    source_ref: String(msg?.id || ''),
    subject: header(msg, 'Subject') || '(no subject)',
    snippet: (msg?.snippet || '').slice(0, 300),
    recipient: header(msg, 'To') || '',
    date,
  };
}

/** Google Calendar exposes the join link in several places depending on provider. */
function calendarMeetingUrl(ev: any): string | null {
  if (typeof ev?.hangoutLink === 'string' && ev.hangoutLink) return ev.hangoutLink;
  const entries: any[] = ev?.conferenceData?.entryPoints || [];
  const video = entries.find((e) => e?.entryPointType === 'video' && e?.uri);
  if (video) return String(video.uri);
  const anyUri = entries.find((e) => typeof e?.uri === 'string' && /^https?:/i.test(e.uri));
  if (anyUri) return String(anyUri.uri);
  return extractMeetingUrl(ev?.location, ev?.description);
}

export function normalizeCalendarEvent(ev: any) {
  // Timed events carry `start.dateTime`; all-day events only carry `start.date`.
  const startDateTime: string | null = ev?.start?.dateTime || null;
  const date = startDateTime || ev?.start?.date || new Date().toISOString();
  return {
    source_ref: String(ev?.id || ''),
    subject: ev?.summary || '(untitled event)',
    snippet: (ev?.description || '').slice(0, 300),
    sender: ev?.organizer?.email || '',
    date,
    meeting_url: calendarMeetingUrl(ev),
    starts_at: startDateTime,
  };
}

/**
 * The stored refresh token is permanently unusable — the user must re-consent.
 * Distinct from a transient refresh failure, which is worth retrying.
 */
export class GoogleAuthError extends Error {
  constructor(public body: string) {
    super('Google refresh token is no longer valid');
    this.name = 'GoogleAuthError';
  }
}

export function isInvalidGrant(body: string): boolean {
  return /invalid_grant|token has been expired or revoked/i.test(body);
}

/** Refresh the Google access token if expired. Mirrors the calendar edge fn. */
export async function getFreshAccessToken(
  env: Bindings,
  connection: { access_token: string | null; refresh_token: string; expires_at: string | null }
): Promise<{ accessToken: string; expiresAt: string | null } | null> {
  const expiresAt = connection.expires_at ? new Date(connection.expires_at) : null;
  const isExpired = !connection.access_token || (expiresAt && expiresAt < new Date());
  if (!isExpired && connection.access_token) {
    return { accessToken: connection.access_token, expiresAt: connection.expires_at };
  }
  if (!connection.refresh_token) return null;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: connection.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    console.error('[google] token refresh failed:', body);
    // invalid_grant means the refresh token is dead for good — revoked, or expired
    // because the OAuth app is still in "Testing" (Google expires those after 7
    // days). Retrying can never fix it; only a fresh consent can, so say so.
    if (isInvalidGrant(body)) throw new GoogleAuthError(body);
    return null;
  }
  const t = await res.json() as { expires_in?: number; access_token: string };
  const newExpiresAt = t.expires_in ? new Date(Date.now() + t.expires_in * 1000).toISOString() : null;
  return { accessToken: t.access_token, expiresAt: newExpiresAt };
}

// Cloudflare Workers cap subrequests per invocation (50 on the free plan), and a
// scan also spends calls on the token refresh, Calendar, Groq, and Supabase. These
// caps keep a full scan comfortably inside that budget.
// Also kept modest because every candidate costs prompt tokens against Groq's
// per-minute budget (see MAX_PROMPT_TOKENS in ai/inboxExtract.ts).
const MAIN_MAX = 15;
const ORDER_MAX = 6;

/**
 * Merchants and couriers whose order mail Gmail routinely files under
 * Promotions — the reason order tracking never showed up before.
 */
const ORDER_SENDERS = [
  'amazon', 'flipkart', 'myntra', 'ajio', 'meesho', 'nykaa', 'snapdeal', 'tatacliq',
  'swiggy', 'zomato', 'blinkit', 'zepto', 'bigbasket', 'dunzo', 'instamart',
  'bluedart', 'delhivery', 'ekart', 'dtdc', 'shiprocket', 'xpressbees', 'ecomexpress',
  'apple', 'croma', 'reliancedigital', 'boat-lifestyle', 'shopify',
];

const ORDER_SUBJECTS = [
  'order', 'shipped', 'dispatched', 'delivered', '"out for delivery"', 'tracking',
  '"your package"', '"has shipped"', 'refund', 'return', 'invoice', '"order confirmed"',
];

/**
 * Build the Gmail search query for the user's selected categories.
 *
 * Promotions stay excluded unless the user opts in — but when order tracking is
 * on we run a second, tightly-scoped sweep (see `orderSweepQuery`) so shipping
 * mail filed under Promotions still gets through without the marketing flood.
 */
export function buildGmailQuery(categories: InboxCategory[]): string {
  const parts = ['in:inbox', 'newer_than:7d'];
  if (!categories.includes('promotion')) parts.push('-category:promotions');
  parts.push('-category:social', '-category:forums');
  return parts.join(' ');
}

/** Targeted query for shipping/delivery mail that Gmail buries in Promotions. */
export function orderSweepQuery(): string {
  const from = ORDER_SENDERS.map((s) => `from:${s}`).join(' OR ');
  const subject = ORDER_SUBJECTS.map((s) => `subject:${s}`).join(' OR ');
  return `in:inbox newer_than:7d {(${from}) (${subject})}`;
}

/** A Gmail request that failed outright, as opposed to returning no messages. */
export class GmailApiError extends Error {
  constructor(public status: number, public body: string) {
    super(`Gmail API returned ${status}`);
    this.name = 'GmailApiError';
  }
}

/**
 * Turn a Gmail failure into something the user can act on. These are almost
 * always project configuration rather than anything the user did.
 */
export function gmailFailureHint(err: unknown): string {
  if (err instanceof GmailApiError) {
    if (err.status === 403 && /has not been used in project|is disabled/i.test(err.body)) {
      return 'The Gmail API is not enabled for this app\'s Google Cloud project. Enable it in the Google Cloud console, wait a minute, then scan again.';
    }
    if (err.status === 403) return 'Google denied access to Gmail. Reconnect your account to re-grant email permission.';
    if (err.status === 401) return 'Google access expired. Reconnect your account.';
    if (err.status === 429) return 'Google is rate-limiting us. Try again in a few minutes.';
    return `Gmail request failed (${err.status}). Try again later.`;
  }
  return 'Could not reach Gmail. Check your connection and try again.';
}

async function listMessageIds(accessToken: string, query: string, max: number): Promise<string[]> {
  const res = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${max}&q=${encodeURIComponent(query)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) {
    const body = await res.text();
    // Must not degrade to "no mail found" — that reports a broken scan as a
    // successful one and hides configuration errors indefinitely.
    console.error('[google] gmail list failed:', query, res.status, body);
    throw new GmailApiError(res.status, body);
  }
  const list = (await res.json()) as { messages?: Array<{ id: string }> };
  return (list.messages || []).map((m) => m.id).filter(Boolean);
}

async function fetchMessage(accessToken: string, id: string): Promise<any | null> {
  const r = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date&metadataHeaders=To`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (r.ok) return r.json();
  console.warn('[google] gmail message fetch failed', id, r.status);
  return null;
}

/** Fetch recent sent-mail message metadata (last 30 days). */
export async function fetchGmailSent(accessToken: string, max = 10): Promise<any[]> {
  const ids = await listMessageIds(accessToken, 'in:sent newer_than:30d', max);
  const results = await Promise.all(ids.map((id) => fetchMessage(accessToken, id)));
  return results.filter((m): m is any => m !== null);
}

/**
 * Fetch recent inbox message metadata for the user's chosen categories.
 * Two queries (general + order sweep), deduped, fetched in parallel.
 */
export async function fetchGmailCandidates(
  accessToken: string,
  categories: InboxCategory[] = []
): Promise<any[]> {
  const queries: Array<Promise<string[]>> = [
    listMessageIds(accessToken, buildGmailQuery(categories), MAIN_MAX),
  ];
  const wantsOrders = categories.includes('order');
  if (wantsOrders) queries.push(listMessageIds(accessToken, orderSweepQuery(), ORDER_MAX));

  const idGroups = await Promise.all(queries);
  const ids = [...new Set(idGroups.flat())].slice(0, MAIN_MAX + ORDER_MAX);

  const results = await Promise.all(ids.map((id) => fetchMessage(accessToken, id)));
  return results.filter((m): m is any => m !== null);
}

export type GmailListItem = ReturnType<typeof normalizeGmailMessage>;

/**
 * Inbox list for the message-list UI: cheap `format=metadata` fetch per id,
 * paginated via Gmail's own `pageToken`. Mirrors `fetchGmailCandidates`'s
 * list-then-batch-get shape, but unfiltered (plain `in:inbox`) and page-driven
 * rather than query-driven.
 */
export async function fetchGmailInboxList(
  accessToken: string,
  pageToken?: string
): Promise<{ messages: GmailListItem[]; nextPageToken: string | null }> {
  const params = new URLSearchParams({ maxResults: '20', q: 'in:inbox' });
  if (pageToken) params.set('pageToken', pageToken);
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const body = await res.text();
    console.error('[google] gmail inbox list failed:', res.status, body);
    throw new GmailApiError(res.status, body);
  }
  const list = (await res.json()) as { messages?: Array<{ id: string }>; nextPageToken?: string };
  const ids = (list.messages || []).map((m) => m.id).filter(Boolean);
  const results = await Promise.all(ids.map((id) => fetchMessage(accessToken, id)));
  const messages = results.filter((m): m is any => m !== null).map(normalizeGmailMessage);
  return { messages, nextPageToken: list.nextPageToken || null };
}

/** Decoded body of a single full message, for the reader view. */
export interface GmailFullMessage {
  id: string;
  threadId: string;
  messageId: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  body: string;
  bodyType: 'text/plain' | 'text/html';
}

/**
 * Gmail's body data is base64url (`-`/`_`, no padding). Workers' global
 * `atob` only understands standard base64, so swap the alphabet back and
 * restore padding before decoding, then read the bytes as UTF-8 (messages
 * routinely contain non-ASCII text).
 */
function base64UrlDecode(data: string): string {
  const base64 = data.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

/** Depth-first search for the first text/plain part, falling back to text/html. */
function findBodyPart(payload: any): { data: string; mimeType: 'text/plain' | 'text/html' } | null {
  if (!payload) return null;
  if (payload.body?.data && (payload.mimeType === 'text/plain' || payload.mimeType === 'text/html')) {
    return { data: payload.body.data, mimeType: payload.mimeType };
  }
  const parts: any[] = payload.parts || [];
  const plain = parts.find((p) => p.mimeType === 'text/plain' && p.body?.data);
  if (plain) return { data: plain.body.data, mimeType: 'text/plain' };
  const html = parts.find((p) => p.mimeType === 'text/html' && p.body?.data);
  if (html) return { data: html.body.data, mimeType: 'text/html' };
  for (const p of parts) {
    const found = findBodyPart(p);
    if (found) return found;
  }
  return null;
}

/** Fetch one message in full, decoded to plain text (preferred) or HTML. */
export async function fetchGmailMessageFull(accessToken: string, id: string): Promise<GmailFullMessage> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const body = await res.text();
    console.error('[google] gmail message full fetch failed:', id, res.status, body);
    throw new GmailApiError(res.status, body);
  }
  const msg = (await res.json()) as any;
  const part = findBodyPart(msg.payload);
  return {
    id: String(msg.id || ''),
    threadId: String(msg.threadId || ''),
    messageId: header(msg, 'Message-ID'),
    subject: header(msg, 'Subject') || '(no subject)',
    from: header(msg, 'From'),
    to: header(msg, 'To'),
    date: header(msg, 'Date'),
    body: part ? base64UrlDecode(part.data) : '',
    bodyType: part?.mimeType === 'text/html' ? 'text/html' : 'text/plain',
  };
}

/** Base64url-encode raw bytes for the Gmail `messages/send` `raw` field. */
function base64UrlEncode(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Reply within an existing thread. `inReplyToMessageId` is the original
 * message's own `Message-ID` header (e.g. from `fetchGmailMessageFull`) —
 * both `In-Reply-To` and `References` are set to it, and the Gmail API body's
 * `threadId` keeps the reply filed under the same thread.
 */
export async function sendGmailReply(
  accessToken: string,
  params: { threadId: string; inReplyToMessageId: string; to: string; subject: string; body: string }
): Promise<void> {
  const { threadId, inReplyToMessageId, to, subject, body } = params;
  const raw = [
    `To: ${to}`,
    `Subject: ${subject}`,
    `In-Reply-To: ${inReplyToMessageId}`,
    `References: ${inReplyToMessageId}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    body,
  ].join('\r\n');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: base64UrlEncode(raw), threadId }),
  });
  if (!res.ok) {
    const body2 = await res.text();
    console.error('[google] gmail send reply failed:', res.status, body2);
    throw new GmailApiError(res.status, body2);
  }
}

/**
 * Create a real Gmail draft (K03: draft a new email in the user's style).
 * Distinct from sendGmailReply — this never transmits anything; it only
 * creates a provider-side draft the user can open, edit and send themselves
 * from Gmail, or that a later explicit "send" action can pick up by draftId.
 */
export async function createGmailDraft(
  accessToken: string,
  params: { to: string; subject: string; body: string; threadId?: string }
): Promise<{ draftId: string; messageId: string }> {
  const { to, subject, body, threadId } = params;
  const raw = [`To: ${to}`, `Subject: ${subject}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', '', body].join(
    '\r\n'
  );
  const message: Record<string, unknown> = { raw: base64UrlEncode(raw) };
  if (threadId) message.threadId = threadId;

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });
  if (!res.ok) {
    const body2 = await res.text();
    console.error('[google] gmail create draft failed:', res.status, body2);
    throw new GmailApiError(res.status, body2);
  }
  const created = (await res.json()) as any;
  return { draftId: String(created.id || ''), messageId: String(created.message?.id || '') };
}

/**
 * Thread-level reply check for K06 (follow up on unanswered mail): a thread
 * where the newest message is still the user's own sent message has had no
 * reply. Cheap `format=metadata` thread fetch, no body download.
 */
export async function fetchGmailThreadLastSender(
  accessToken: string,
  threadId: string
): Promise<{ messageCount: number; lastMessageFromMe: boolean }> {
  const res = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/threads/${threadId}?format=metadata&metadataHeaders=From`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) {
    const body = await res.text();
    console.error('[google] gmail thread fetch failed:', threadId, res.status, body);
    throw new GmailApiError(res.status, body);
  }
  const thread = (await res.json()) as any;
  const messages: any[] = thread.messages || [];
  const last = messages[messages.length - 1];
  const labelIds: string[] = last?.labelIds || [];
  return { messageCount: messages.length, lastMessageFromMe: labelIds.includes('SENT') };
}

/** Shared by archive/mark-read: both are `messages/{id}/modify` label removals. */
async function modifyGmailMessage(accessToken: string, id: string, removeLabelIds: string[]): Promise<void> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}/modify`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ removeLabelIds }),
  });
  if (!res.ok) {
    const body = await res.text();
    console.error('[google] gmail modify failed:', id, removeLabelIds, res.status, body);
    throw new GmailApiError(res.status, body);
  }
}

/** Remove from inbox (keeps the message, just unlists it) without deleting it. */
export async function archiveGmailMessage(accessToken: string, id: string): Promise<void> {
  return modifyGmailMessage(accessToken, id, ['INBOX']);
}

/** Mark a message read. */
export async function markGmailRead(accessToken: string, id: string): Promise<void> {
  return modifyGmailMessage(accessToken, id, ['UNREAD']);
}

/** Fetch upcoming calendar events (next 14 days). */
export async function fetchCalendarCandidates(accessToken: string): Promise<any[]> {
  const timeMin = new Date().toISOString();
  const timeMax = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  const params = new URLSearchParams({ timeMin, timeMax, singleEvents: 'true', orderBy: 'startTime', maxResults: '25' });
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) {
    console.error('[google] calendar list failed:', await res.text());
    return [];
  }
  const data = await res.json() as { items?: any[] };
  return data.items || [];
}
