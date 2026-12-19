// Supabase Auth password sign-in and refresh (POST /auth/v1/token?grant_type=password | refresh_token). The session is
// kept in sessionStorage, so closing the tab signs out. The backend verifies every token; nothing here is trusted by it.

const KEY = 'iss.session';
export const authUrl = import.meta.env.SUPABASE_URL?.replace(/\/$/, '') ?? '';
const publishableKey = import.meta.env.SUPABASE_PUBLISHABLE_KEY ?? '';

export interface Session {
  access_token: string;
  refresh_token?: string; // rotated by Supabase on every refresh
  expires_at: number; // seconds since epoch
  email: string;
}

const EARLY_MS = 60_000; // refresh a minute before expiry so a request never carries a token about to lapse

export function isAuthConfigured(): boolean {
  return authUrl !== '';
}

/** The stored session, or null when there is none or it has expired with no way to refresh it. */
export function getSession(): Session | null {
  const raw = sessionStorage.getItem(KEY);
  if (!raw) return null;
  const session = JSON.parse(raw) as Session;
  if (session.expires_at * 1000 <= Date.now() && !session.refresh_token) {
    sessionStorage.removeItem(KEY);
    return null;
  }
  return session;
}

let refreshing: Promise<Session | null> | null = null;

/** A session whose access token is still valid, refreshing it first when it is about to expire. */
export async function refreshSession(): Promise<Session | null> {
  const session = getSession();
  if (!session || session.expires_at * 1000 > Date.now() + EARLY_MS) return session;
  if (!session.refresh_token) return session.expires_at * 1000 > Date.now() ? session : null;
  // One refresh at a time: a refresh token is single-use, so parallel requests must share the result.
  refreshing ??= tokenRequest('refresh_token', {refresh_token: session.refresh_token}, session.email)
    .catch(() => { signOut(); return null; })
    .finally(() => { refreshing = null; });
  return refreshing;
}

export function signOut(): void {
  sessionStorage.removeItem(KEY);
}

export async function signIn(email: string, password: string): Promise<Session> {
  if (!isAuthConfigured()) throw new Error('Sign-in is not configured: SUPABASE_URL is not set.');
  return tokenRequest('password', {email, password}, email);
}

async function tokenRequest(grant: 'password' | 'refresh_token', payload: object, email: string): Promise<Session> {
  let response: Response;
  try {
    response = await fetch(`${authUrl}/auth/v1/token?grant_type=${grant}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', ...(publishableKey ? {apikey: publishableKey} : {})},
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error('The sign-in service could not be reached.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || typeof body.access_token !== 'string') {
    throw new Error(body.error_description ?? body.msg ?? 'Sign-in failed.');
  }
  const session: Session = {access_token: body.access_token, refresh_token: body.refresh_token || undefined,
    expires_at: body.expires_at, email};
  sessionStorage.setItem(KEY, JSON.stringify(session));
  return session;
}
