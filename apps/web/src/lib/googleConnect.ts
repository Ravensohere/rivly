import { api } from '@/lib/api';

/**
 * Start the offline (auth-code) Google connect flow so a refresh token is
 * stored. Redirects the browser to Google; returns to /calendar/callback.
 *
 * `includeGmail` adds the restricted gmail.modify and gmail.send scopes. Keep it false for the
 * default connect: Calendar alone only needs Google's standard verification,
 * while Gmail additionally requires an annual CASA audit. Asking for both up
 * front blocks every user until that audit is done.
 */
export async function connectGoogleOffline(includeGmail = false): Promise<void> {
  const redirectUri = `${window.location.origin}/calendar/callback`;
  const { authUrl } = await api.googleOauth.start(redirectUri, includeGmail);
  if (!authUrl) throw new Error('Could not start Google connect.');
  window.location.href = authUrl;
}
