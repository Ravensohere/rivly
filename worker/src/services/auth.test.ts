import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { extractBearerToken, isPublicPath, verifySession, getAdminEmails, __clearVerifyCache } from './auth';
import { PUBLIC_ENDPOINTS } from '../config/constants';
import type { Bindings } from '../types';

const getSessionMock = vi.fn();
vi.mock('../auth', () => ({
  createAuth: () => ({ api: { getSession: getSessionMock } }),
}));

const ENV = {} as Bindings;

function headersWithToken(token: string | null): Headers {
  const h = new Headers();
  if (token) h.set('Authorization', `Bearer ${token}`);
  return h;
}

const futureExpiry = () => new Date(Date.now() + 3600_000).toISOString();

describe('extractBearerToken', () => {
  it('pulls the token out of a well-formed header', () => {
    expect(extractBearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
  });

  it('is case-insensitive on the scheme', () => {
    expect(extractBearerToken('bearer abc.def.ghi')).toBe('abc.def.ghi');
  });

  it('rejects a missing, empty, or non-bearer header', () => {
    expect(extractBearerToken(undefined)).toBeNull();
    expect(extractBearerToken('')).toBeNull();
    expect(extractBearerToken('Bearer ')).toBeNull();
    expect(extractBearerToken('Basic abc')).toBeNull();
  });
});

describe('isPublicPath', () => {
  it('matches the prefix itself and paths beneath it', () => {
    expect(isPublicPath('/api/health', PUBLIC_ENDPOINTS)).toBe(true);
    expect(isPublicPath('/api/waitlist/join', PUBLIC_ENDPOINTS)).toBe(true);
  });

  it('does not let a nested route inherit a public prefix by substring', () => {
    expect(isPublicPath('/api/admin/health', PUBLIC_ENDPOINTS)).toBe(false);
    expect(isPublicPath('/api/health-secrets', PUBLIC_ENDPOINTS)).toBe(false);
    expect(isPublicPath('/api/tasks', PUBLIC_ENDPOINTS)).toBe(false);
  });
});

describe('verifySession', () => {
  beforeEach(() => {
    __clearVerifyCache();
    getSessionMock.mockReset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the identity Better Auth confirms', async () => {
    getSessionMock.mockResolvedValue({
      user: { id: 'user-1', email: 'a@b.com' },
      session: { expiresAt: futureExpiry() },
    });
    const result = await verifySession(ENV, headersWithToken('tok-1'));
    expect(result).toEqual({ userId: 'user-1', email: 'a@b.com' });
  });

  it('rejects a request with no bearer token without calling Better Auth', async () => {
    const result = await verifySession(ENV, headersWithToken(null));
    expect(result).toBeNull();
    expect(getSessionMock).not.toHaveBeenCalled();
  });

  it('rejects a session Better Auth does not recognise', async () => {
    getSessionMock.mockResolvedValue(null);
    const result = await verifySession(ENV, headersWithToken('tok-2'));
    expect(result).toBeNull();
  });

  it('rejects a result with no user id', async () => {
    getSessionMock.mockResolvedValue({ user: { email: 'a@b.com' }, session: {} });
    const result = await verifySession(ENV, headersWithToken('tok-3'));
    expect(result).toBeNull();
  });

  it('returns null instead of throwing when getSession throws', async () => {
    getSessionMock.mockRejectedValue(new Error('d1 unavailable'));
    const result = await verifySession(ENV, headersWithToken('tok-4'));
    expect(result).toBeNull();
  });

  it('caches a verified session so repeat calls cost one lookup', async () => {
    getSessionMock.mockResolvedValue({
      user: { id: 'user-1', email: 'a@b.com' },
      session: { expiresAt: futureExpiry() },
    });
    const headers = headersWithToken('tok-5');

    await verifySession(ENV, headers);
    await verifySession(ENV, headers);

    expect(getSessionMock).toHaveBeenCalledTimes(1);
  });

  it('does not cache a rejected session', async () => {
    getSessionMock.mockResolvedValue(null);
    const headers = headersWithToken('tok-6');

    await verifySession(ENV, headers);
    await verifySession(ENV, headers);

    expect(getSessionMock).toHaveBeenCalledTimes(2);
  });
});

describe('getAdminEmails', () => {
  it('parses and normalises the configured allowlist', () => {
    const env = { ADMIN_EMAILS: ' A@b.com , c@d.com ' } as Bindings;
    expect(getAdminEmails(env, [])).toEqual(['a@b.com', 'c@d.com']);
  });

  it('falls back to the bundled list when unset', () => {
    expect(getAdminEmails({} as Bindings, ['Admin@Vivly.app'])).toEqual(['admin@vivly.app']);
  });
});
