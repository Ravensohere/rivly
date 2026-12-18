// Change this to your deployed worker URL when going to production
const API_BASE_URL = import.meta.env.VITE_API_URL || 'https://rivly-api.ravenso-here.workers.dev/api';

/**
 * Perform an authenticated fetch to the Cloudflare Worker API
 */
export async function fetchWithAuth(endpoint: string, options: RequestInit = {}) {
  const token = localStorage.getItem('bearer_token');

  if (!token) {
    throw new Error('User not authenticated');
  }

  // The worker derives identity from this token — it does not trust any
  // user id we send alongside it.
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    ...options.headers,
  };

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    const message = errorData.error || `API Error: ${response.statusText}`;
    throw new Error(errorData.details ? `${message} (${errorData.details})` : message);
  }

  return response.json();
}

// --- API Methods ---

export const api = {
  tasks: {
    list: (dateKey?: string) => fetchWithAuth(dateKey ? `/tasks?date=${encodeURIComponent(dateKey)}` : '/tasks'),
    create: (task: { title: string; date_key?: string; due_date?: string; status?: string }) =>
      fetchWithAuth('/tasks', {
        method: 'POST',
        body: JSON.stringify({ ...task, due_date: task.due_date ?? task.date_key }),
      }),
    update: (id: string, updates: any) =>
      fetchWithAuth(`/tasks/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(updates) }),
    delete: (id: string) => fetchWithAuth(`/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  },

  focus: {
    recordSession: (session: {
      duration_minutes: number;
      outcome?: 'good' | 'some' | 'notReally';
      started_at: string;
      ended_at: string;
    }) => fetchWithAuth('/focus', { method: 'POST', body: JSON.stringify(session) }),
  },

  events: {
    list: () => fetchWithAuth('/data/events'),
    create: (event: any) => fetchWithAuth('/data/events', { method: 'POST', body: JSON.stringify(event) }),
    update: (id: string, updates: any) =>
      fetchWithAuth(`/data/events/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(updates) }),
    delete: (id: string) => fetchWithAuth(`/data/events/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  },

  profile: {
    get: () => fetchWithAuth('/data/profile'),
    update: (updates: { name?: string; avatar_url?: string; riva_memory?: unknown }) =>
      fetchWithAuth('/data/profile', { method: 'PATCH', body: JSON.stringify(updates) }),
  },

  parkedThoughts: {
    list: () => fetchWithAuth('/data/parked-thoughts'),
    create: (id: string, text: string, category: string, tags?: string[]) =>
      fetchWithAuth('/data/parked-thoughts', { method: 'POST', body: JSON.stringify({ id, text, category, tags }) }),
    update: (id: string, updates: any) =>
      fetchWithAuth(`/data/parked-thoughts/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(updates) }),
    delete: (id: string) => fetchWithAuth(`/data/parked-thoughts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    clearAll: () => fetchWithAuth('/data/parked-thoughts', { method: 'DELETE' }),
  },

  morningBridge: {
    get: () => fetchWithAuth('/data/morning-bridge/settings'),
    save: (payload: unknown) =>
      fetchWithAuth('/data/morning-bridge/settings', { method: 'PUT', body: JSON.stringify(payload) }),
  },

  googleCalendarConnection: {
    get: () => fetchWithAuth('/data/google-calendar-connections'),
    save: (tokens: { access_token: string; refresh_token?: string | null; expires_at?: string | null; email?: string | null }) =>
      fetchWithAuth('/data/google-calendar-connections', { method: 'POST', body: JSON.stringify(tokens) }),
    disconnect: () => fetchWithAuth('/data/google-calendar-connections', { method: 'DELETE' }),
  },

  googleOauth: {
    start: (redirectUri: string, includeGmail = false) =>
      fetchWithAuth('/google-oauth/start', { method: 'POST', body: JSON.stringify({ redirectUri, includeGmail }) }),
    callback: (code: string, redirectUri: string) =>
      fetchWithAuth('/google-oauth/callback', { method: 'POST', body: JSON.stringify({ code, redirectUri }) }),
  },

  feedback: {
    send: (payload: { rating?: number; feedback: string; userEmail?: string; userName?: string }) =>
      fetch(`${API_BASE_URL}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then((r) => r.json()),
  },

  focusRooms: {
    list: () => fetchWithAuth('/data/focus-rooms'),
    join: (roomId: string) => fetchWithAuth(`/data/focus-rooms/${encodeURIComponent(roomId)}/join`, { method: 'POST' }),
    heartbeat: (roomId: string) =>
      fetchWithAuth(`/data/focus-rooms/${encodeURIComponent(roomId)}/heartbeat`, { method: 'POST' }),
    leave: (roomId: string) => fetchWithAuth(`/data/focus-rooms/${encodeURIComponent(roomId)}/leave`, { method: 'POST' }),
  },

  riva: {
    plan: (transcript: string, context: any = {}) => {
      return fetchWithAuth('/riva/plan', {
        method: 'POST',
        body: JSON.stringify({ transcript, context }),
      });
    },
    morningBriefing: (checkIn: any, userName: string = 'Friend') => {
      return fetchWithAuth('/riva/morning-briefing', {
        method: 'POST',
        body: JSON.stringify({ checkIn, userName }),
      });
    },
    searchVideo: (query: string, maxResults: number = 3) => {
      return fetchWithAuth('/riva/search-video', {
        method: 'POST',
        body: JSON.stringify({ query, maxResults }),
      });
    },
    sessionEnd: () => fetchWithAuth('/riva/session-end', { method: 'POST', body: '{}' }),
    rhythmGuide: (focusHistory: unknown[], userName: string, idempotencyKey: string) => {
      return fetchWithAuth('/orb-guide', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ focusHistory, userName }),
      });
    },
  },

  payment: {
    /** Create a Cashfree order. The server decides the price from the plan id. */
    createOrder: (planId: string) =>
      fetchWithAuth('/payment/create-order', {
        method: 'POST',
        body: JSON.stringify({ planId }),
      }),
    verify: (orderId: string, paymentId?: string) =>
      fetchWithAuth('/payment/verify-payment', {
        method: 'POST',
        body: JSON.stringify({ orderId, paymentId }),
      }),
    status: () => fetchWithAuth('/payment/status'),
    cancel: () => fetchWithAuth('/payment/cancel-subscription', { method: 'POST', body: '{}' }),
  },

  pairing: {
    info: (code: string) => fetchWithAuth(`/pair/${encodeURIComponent(code)}/info`),
    approve: (code: string) => fetchWithAuth(`/pair/${encodeURIComponent(code)}/approve`, { method: 'POST' }),
    listDevices: () => fetchWithAuth('/pair/devices'),
    revoke: (deviceId: string) => fetchWithAuth(`/pair/devices/${encodeURIComponent(deviceId)}/revoke`, { method: 'POST' }),
  },

  inbox: {
    status: () => fetchWithAuth('/inbox/status'),
    scan: () => fetchWithAuth('/inbox/scan', { method: 'POST', body: '{}' }),
    suggestions: () => fetchWithAuth('/inbox/suggestions'),
    sent: () => fetchWithAuth('/inbox/sent'),
    accept: (id: string) => fetchWithAuth(`/inbox/suggestions/${id}/accept`, { method: 'POST', body: '{}' }),
    dismiss: (id: string) => fetchWithAuth(`/inbox/suggestions/${id}/dismiss`, { method: 'POST', body: '{}' }),
    setSettings: (patch: { enabled?: boolean; categories?: string[] }) =>
      fetchWithAuth('/inbox/settings', { method: 'POST', body: JSON.stringify(patch) }),
  },

  // Family-care feature (catalogue G01-G12) — worker/src/routes/family.ts.
  family: {
    listMembers: () => fetchWithAuth('/family/members'),
    invite: (member: { name: string; relationship?: string; email?: string; whatsapp_chat_name?: string; language?: string }) =>
      fetchWithAuth('/family/members', { method: 'POST', body: JSON.stringify(member) }),
    acceptInvite: (id: string, token: string) =>
      fetchWithAuth(`/family/members/${encodeURIComponent(id)}/accept`, { method: 'POST', body: JSON.stringify({ token }) }),
    revokeMember: (id: string) => fetchWithAuth(`/family/members/${encodeURIComponent(id)}/revoke`, { method: 'POST' }),
    setPermissions: (id: string, patch: { share_status?: boolean; share_journal?: boolean; share_memory?: boolean }) =>
      fetchWithAuth(`/family/members/${encodeURIComponent(id)}/permissions`, { method: 'PATCH', body: JSON.stringify(patch) }),
    listReminders: () => fetchWithAuth('/family/reminders'),
    createReminder: (reminder: {
      family_member_id?: string; label: string; dosage_instructions: string; schedule_time: string;
      schedule_days?: string[]; timezone?: string; escalate_after_minutes?: number; escalation_contact_id?: string;
    }) => fetchWithAuth('/family/reminders', { method: 'POST', body: JSON.stringify(reminder) }),
    markDueNow: (reminderId: string) =>
      fetchWithAuth(`/family/reminders/${encodeURIComponent(reminderId)}/occurrences`, { method: 'POST', body: '{}' }),
    ack: (reminderId: string, occurrenceId: string, acknowledgement_text?: string) =>
      fetchWithAuth(`/family/reminders/${encodeURIComponent(reminderId)}/occurrences/${encodeURIComponent(occurrenceId)}/ack`, {
        method: 'POST',
        body: JSON.stringify({ acknowledgement_text }),
      }),
    overview: () => fetchWithAuth('/family/overview'),
    entitlements: () => fetchWithAuth('/family/entitlements'),
    assistRecipe: (query: string, family_member_id?: string) =>
      fetchWithAuth('/family/assist/recipe', { method: 'POST', body: JSON.stringify({ query, family_member_id }) }),
    assistAppGuidance: (query: string) =>
      fetchWithAuth('/family/assist/app-guidance', { method: 'POST', body: JSON.stringify({ query }) }),
    assistHealthExplain: (report_text: string) =>
      fetchWithAuth('/family/assist/health-explain', { method: 'POST', body: JSON.stringify({ report_text }) }),
  },

  mail: {
    list: (pageToken?: string) =>
      fetchWithAuth(pageToken ? `/mail/messages?pageToken=${encodeURIComponent(pageToken)}` : '/mail/messages'),
    get: (id: string) => fetchWithAuth(`/mail/messages/${encodeURIComponent(id)}`),
    reply: (id: string, body: string) =>
      fetchWithAuth(`/mail/messages/${encodeURIComponent(id)}/reply`, { method: 'POST', body: JSON.stringify({ body }) }),
    archive: (id: string) => fetchWithAuth(`/mail/messages/${encodeURIComponent(id)}/archive`, { method: 'POST' }),
    markRead: (id: string) => fetchWithAuth(`/mail/messages/${encodeURIComponent(id)}/read`, { method: 'POST' }),
    // K03: create a real Gmail draft (never sends).
    draft: (to: string, subject: string, body: string, threadId?: string) =>
      fetchWithAuth('/mail/draft', { method: 'POST', body: JSON.stringify({ to, subject, body, threadId }) }),
    // K06: sent threads with no reply after `days` (default 3) - read-only, user-triggered.
    unanswered: (days?: number) => fetchWithAuth(`/mail/unanswered${days ? `?days=${days}` : ''}`),
  },
};
