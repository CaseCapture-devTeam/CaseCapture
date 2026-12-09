import { DRIVE_REDIRECT_PATH, DRIVE_SCOPE, type DriveTokenRequest, type DriveTokenResponse } from '@casecapture/shared';
import { api, isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { db } from '@/storage/db';
import { fetchDriveAccountEmail } from './google';
import { fetchLimited } from '@/lib/timeLimit';
import { AuthExpired, Offline, RateLimited, ServerError, TimedOut } from './provider';

/**
 * Connecting the dentist's Google Drive: the OAuth "authorization code with PKCE" flow, by FULL-PAGE redirect (no Google script,
 * no pop-up). Step by step:
 *  1. `startConnect` makes a random `verifier` and `state`, keeps them (and where the dentist was) in sessionStorage, and sends
 *     the browser to Google with the SHA-256 `challenge` of the verifier.
 *  2. The dentist agrees; Google sends the browser back to `/oauth/drive?code=…&state=…`.
 *  3. `completeConnect` checks the `state`, then asks OUR server (POST /v1/drive/token) to swap the code (with the verifier)
 *     for tokens. The server holds the Google client secret; it stores and logs nothing.
 *  4. The refresh token, access token and expiry are saved in this dentist's own on-device database (key `drive.auth` in the
 *     per-user `kv` table), never in localStorage and never in the device-wide meta database.
 * `getAccessToken` hands out a valid access token, refreshing it through the server shortly before it expires.
 */

export const AUTH_KEY = 'drive.auth';
export const OAUTH_SESSION_KEY = 'cc.drive.oauth';
export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
/** A token is renewed when it has less than this left. */
const EXPIRY_MARGIN_MS = 60_000;

export interface DriveAuthRecord {
  refreshToken: string;
  accessToken: string;
  /** ms epoch when the access token stops working. */
  expiresAt: number;
  scope: string;
  /** The Google account's email, when Drive told us (a label only). */
  email: string | null;
  connectedAt: number;
  /** Google no longer accepts the refresh token (revoked, expired, password changed): the dentist must connect again. */
  revoked?: boolean;
}

/** What the page that Google sends the dentist back to ends up with. */
export type ConnectOutcome =
  | { kind: 'ok'; returnTo: string; email: string | null; intent?: ConnectIntent | null }
  | { kind: 'denied' }
  | { kind: 'state_mismatch' }
  | { kind: 'no_refresh' }
  | { kind: 'scope_missing' }
  | { kind: 'offline' }
  | { kind: 'error'; code: string };

/** Why the dentist is connecting: `mirror` = from the "Your cases are in your Google Drive" dialog (the cases are brought here without a further question). */
export type ConnectIntent = 'mirror';

interface PendingConnect {
  state: string;
  verifier: string;
  returnTo: string;
  userId: string | null;
  at: number;
  intent?: ConnectIntent;
}

export interface AuthDeps {
  api: { driveToken: (body: DriveTokenRequest) => Promise<DriveTokenResponse> };
  kv: { get: (key: string) => Promise<unknown>; set: (key: string, value: unknown) => Promise<void>; delete: (key: string) => Promise<void> };
  session: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  fetch: typeof fetch;
  now: () => number;
  origin: () => string;
  /** Where the dentist is now (path + search + hash). */
  here: () => string;
  /** Full-page navigation. */
  navigate: (url: string) => void;
  userId: () => string | null;
  random: (n: number) => Uint8Array;
  email: (accessToken: string) => Promise<string | null>;
  /** The Google e-mail this dentist's account already backs up to (the hint from the server), so Google can pick that account. */
  loginHint?: () => string | null;
}

/* ------------------------------ PKCE helpers ------------------------------ */

export function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** PKCE S256: BASE64URL(SHA-256(verifier)). */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export function buildAuthUrl(o: { clientId: string; redirectUri: string; state: string; challenge: string; loginHint?: string | null }): string {
  const p = new URLSearchParams({
    client_id: o.clientId,
    redirect_uri: o.redirectUri,
    response_type: 'code',
    scope: DRIVE_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state: o.state,
    code_challenge: o.challenge,
    code_challenge_method: 'S256',
  });
  // Tells Google which account to pre-select (the one the dentist's cases are in). A hint only: the dentist can still pick another one.
  if (o.loginHint) p.set('login_hint', o.loginHint);
  return `${GOOGLE_AUTH_URL}?${p}`;
}

/** The dentist goes back to where they were; anything that is not an address inside the app (or is the return page itself) goes to the Data settings. */
export function safeReturnTo(path: string | null | undefined): string {
  const fallback = '/settings/data';
  if (!path || !path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return fallback;
  if (path === DRIVE_REDIRECT_PATH || path.startsWith(`${DRIVE_REDIRECT_PATH}?`) || path.startsWith(`${DRIVE_REDIRECT_PATH}/`)) return fallback;
  return path;
}

/* ------------------------------ the flow ------------------------------ */

export function createDriveAuth(deps: AuthDeps) {
  let inflight: Promise<string> | null = null;

  const readRecord = async (): Promise<DriveAuthRecord | null> => ((await deps.kv.get(AUTH_KEY)) as DriveAuthRecord | undefined) ?? null;

  return {
    readRecord,

    /** Leaves for Google. Resolves only if the navigation did not happen (tests); in a browser the page is replaced. */
    async startConnect(clientId: string, returnTo?: string, opts: { intent?: ConnectIntent; loginHint?: string | null } = {}): Promise<string> {
      const verifier = base64url(deps.random(32));
      const state = base64url(deps.random(16));
      const pending: PendingConnect = { state, verifier, returnTo: safeReturnTo(returnTo ?? deps.here()), userId: deps.userId(), at: deps.now(), ...(opts.intent ? { intent: opts.intent } : {}) };
      deps.session.setItem(OAUTH_SESSION_KEY, JSON.stringify(pending));
      const loginHint = opts.loginHint === undefined ? (deps.loginHint?.() ?? null) : opts.loginHint;
      const url = buildAuthUrl({ clientId, redirectUri: `${deps.origin()}${DRIVE_REDIRECT_PATH}`, state, challenge: await pkceChallenge(verifier), loginHint });
      deps.navigate(url);
      return url;
    },

    /** Runs on the return page with `location.search`. Always forgets the one-time secrets, whatever the outcome. */
    async completeConnect(search: string): Promise<ConnectOutcome> {
      const params = new URLSearchParams(search);
      let pending: PendingConnect | null;
      try {
        pending = JSON.parse(deps.session.getItem(OAUTH_SESSION_KEY) ?? 'null') as PendingConnect | null;
      } catch {
        pending = null;
      }
      deps.session.removeItem(OAUTH_SESSION_KEY);

      const state = params.get('state');
      if (!pending || !state || state !== pending.state || pending.userId !== deps.userId()) return { kind: 'state_mismatch' };
      const err = params.get('error');
      if (err) return err === 'access_denied' ? { kind: 'denied' } : { kind: 'error', code: err.slice(0, 40) };
      const code = params.get('code');
      if (!code) return { kind: 'error', code: 'no_code' };

      let tokens: DriveTokenResponse;
      try {
        tokens = await deps.api.driveToken({ grant: 'code', code, codeVerifier: pending.verifier, redirectUri: `${deps.origin()}${DRIVE_REDIRECT_PATH}` });
      } catch (e) {
        if (isApiError(e)) return e.code === 'offline' ? { kind: 'offline' } : { kind: 'error', code: e.code };
        return { kind: 'error', code: 'unknown' };
      }
      if (!tokens.refreshToken) return { kind: 'no_refresh' };
      if (!tokens.scope.split(' ').includes(DRIVE_SCOPE)) return { kind: 'scope_missing' };

      const email = await deps.email(tokens.accessToken);
      const record: DriveAuthRecord = {
        refreshToken: tokens.refreshToken,
        accessToken: tokens.accessToken,
        expiresAt: deps.now() + tokens.expiresIn * 1000,
        scope: tokens.scope,
        email,
        connectedAt: deps.now(),
      };
      await deps.kv.set(AUTH_KEY, record);
      return { kind: 'ok', returnTo: pending.returnTo, email, intent: pending.intent === 'mirror' ? 'mirror' : null };
    },

    /**
     * A valid access token. Renewed through our server when it has under a minute left (or `force`). Concurrent callers share ONE
     * renewal. Throws `AuthExpired` when the dentist must connect again, `Offline` / `RateLimited` / `ServerError` otherwise.
     */
    getAccessToken(opts: { force?: boolean } = {}): Promise<string> {
      if (inflight) return inflight;
      const run = (async () => {
        const rec = await readRecord();
        if (!rec || rec.revoked) throw new AuthExpired('Google Drive is not connected.');
        if (!opts.force && rec.expiresAt - deps.now() > EXPIRY_MARGIN_MS) return rec.accessToken;
        let t: DriveTokenResponse;
        try {
          t = await deps.api.driveToken({ grant: 'refresh', refreshToken: rec.refreshToken });
        } catch (e) {
          if (!isApiError(e)) throw new ServerError('Could not renew the Google sign-in.', 0);
          if (e.code === 'invalid_grant') {
            await deps.kv.set(AUTH_KEY, { ...rec, revoked: true } satisfies DriveAuthRecord);
            throw new AuthExpired('Google no longer accepts the sign-in.');
          }
          if (e.reason === 'timeout') throw new TimedOut('Our server did not answer in time.', 'server');
          if (e.code === 'offline' || e.status === 0) throw new Offline('The server could not be reached.', 'server');
          if (e.code === 'rate_limited') throw new RateLimited('Too many renewals.');
          throw new ServerError('Could not renew the Google sign-in.', e.status);
        }
        const next: DriveAuthRecord = { ...rec, accessToken: t.accessToken, expiresAt: deps.now() + t.expiresIn * 1000, refreshToken: t.refreshToken ?? rec.refreshToken, scope: t.scope || rec.scope };
        await deps.kv.set(AUTH_KEY, next);
        return next.accessToken;
      })();
      inflight = run.finally(() => {
        inflight = null;
      });
      return inflight;
    },

    /** Stops the connection: tells Google to forget the key (best effort) and removes the tokens. Files already in Drive stay there. */
    async disconnect(): Promise<void> {
      const rec = await readRecord();
      if (rec) {
        try {
          await deps.fetch(GOOGLE_REVOKE_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: rec.refreshToken }).toString(),
          });
        } catch {
          /* best effort: the dentist can also remove the app at myaccount.google.com */
        }
      }
      await deps.kv.delete(AUTH_KEY);
    },
  };
}

export type DriveAuth = ReturnType<typeof createDriveAuth>;

/** The real thing: this dentist's database, the real server and browser. */
export const driveAuth: DriveAuth = createDriveAuth({
  api,
  kv: {
    get: async (key) => (await db.kv.get(key))?.value,
    set: async (key, value) => void (await db.kv.put({ key, value })),
    delete: async (key) => db.kv.delete(key),
  },
  session: typeof sessionStorage === 'undefined' ? { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } : sessionStorage,
  fetch: (input, init) => fetchLimited((...a) => fetch(...a), input, init),
  now: () => Date.now(),
  origin: () => location.origin,
  here: () => location.pathname + location.search + location.hash,
  navigate: (url) => location.assign(url),
  userId: () => useSession.getState().user?.id ?? null,
  random: (n) => crypto.getRandomValues(new Uint8Array(n)),
  email: (token) => fetchDriveAccountEmail(token),
  loginHint: () => useSession.getState().user?.driveAccountHint?.trim() || null,
});
