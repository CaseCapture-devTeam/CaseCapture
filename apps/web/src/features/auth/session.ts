import { create } from 'zustand';
import { isStaffRole, licenceStatus, verifyLicence, type LicenceClaims } from '@casecapture/shared';
import { api, ApiError, isApiError, isMfaRequired, onAuthPayload, setAccessToken, type AuthPayload, type MfaProof, type RegisterBody, type UserDto } from './api';
import { metaStore, type DeviceAccount, type MetaStore } from '@/storage/metaDb';
import { closeUserDb, openUserDb, db } from '@/storage/db';
import { useEditor } from '@/app/stores';
import { claimLegacyData } from '@/storage/legacy';

/**
 * Who is using the app on this device.
 *  - booting:   checking what is stored (a few milliseconds — nothing here needs the internet)
 *  - signedOut: nobody yet → login screen
 *  - signedIn:  a dentist with a valid licence card → the app (works fully offline)
 *  - locked:    a remembered dentist whose offline time ran out (or whose clock was set back) → "connect to continue"
 */
type JWK = Parameters<typeof verifyLicence>[1];

export type SessionStatus = 'booting' | 'signedOut' | 'signedIn' | 'locked';
export type LockReason = 'grace_expired' | 'clock_rollback';

/** What a login attempt led to: signed in, or "the password was right, now the authenticator code" (staff). */
export type LoginOutcome = { kind: 'done' } | { kind: 'mfa'; mfaToken: string; remember: boolean };

export interface SessionState {
  status: SessionStatus;
  user: UserDto | null;
  /** Staff whose two-step login is not on yet: the Owner Console shows the mandatory set-up screen. */
  mfaSetupRequired: boolean;
  licence: LicenceClaims | null;
  online: boolean;
  lockReason: LockReason | null;
  /** One-off message for the login screen, e.g. the server ended this sign-in. */
  notice: 'session_expired' | null;
  boot: () => Promise<void>;
  login: (identifier: string, password: string, remember?: boolean) => Promise<LoginOutcome>;
  /** Second step of a staff login. */
  completeMfa: (mfaToken: string, proof: MfaProof, remember?: boolean) => Promise<void>;
  /** Replace the signed-in user with a fresher copy (e.g. after saving the profile answers). */
  setUser: (user: UserDto) => Promise<void>;
  register: (body: RegisterBody) => Promise<void>;
  /** Ask the server for a fresh user + licence (cookie-based). Never signs anyone out just because the network is down. */
  refresh: () => Promise<void>;
  /** Always keeps this device's cases (each account has its own on-device database); only the sign-in is removed. */
  logout: () => Promise<void>;
  setOnline: (online: boolean) => void;
  clearNotice: () => void;
  /** Take a payload that arrived from a silent refresh made by some other API call. */
  adopt: (payload: AuthPayload) => Promise<void>;
  /** Take a fresh licence card that arrived from the sync answer: verified on this device, then stored. */
  applyLicence: (token: string) => Promise<void>;
}

/** Everything the session needs from the outside world — swapped for fakes in tests. */
export interface SessionDeps {
  meta: MetaStore;
  api: Pick<typeof api, 'login' | 'register' | 'refresh' | 'logout'> & Partial<Pick<typeof api, 'mfa'>>;
  publicJwk: JWK | undefined;
  now: () => number;
  /** Opens the private on-device database of this dentist (resolves when ready). */
  openUserDb: (userId: string) => Promise<unknown>;
  /** Copies pre-accounts data into the new user's database, the first time only. */
  claimLegacy: (userId: string) => Promise<unknown>;
  closeUserDb: () => void;
  setAccessToken: (token: string | null) => void;
  /** Saves any pending editor autosave before the database is closed. */
  flushPending?: () => Promise<void>;
  /** Tells the server to forget this device's lock for shared cases (its boxes go too). Best effort, runs BEFORE the sign-out call while the session still works; never blocks sign-out. */
  forgetTeamDevice?: () => Promise<void>;
  /** Removes this phone's notification subscription from the account (server and browser). Best effort, runs BEFORE the sign-out call like the line above, so the next person on this phone never gets this dentist's notices. */
  forgetPush?: () => Promise<void>;
  /**
   * Called right after a SUCCESSFUL sign-in or sign-up of a dentist with the password that was just typed (never for staff, never on a silent refresh), so the
   * shared cases can open on this device with just the password. NOT awaited: sign-in neither waits for it nor fails because of it. It must not keep the password.
   */
  onPassword?: (password: string) => unknown;
  /** Forgets what must not stay behind when the dentist signs out (the finished export files kept on this device). Runs before the database is closed. */
  clearKept?: () => Promise<void>;
  /** Waits a while (replaced in tests). */
  wait?: (ms: number) => Promise<void>;
}

function readPublicJwk(): JWK | undefined {
  const raw = import.meta.env.VITE_LICENCE_PUBLIC_JWK as string | undefined;
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as JWK;
  } catch {
    return undefined;
  }
}

export const defaultSessionDeps: SessionDeps = {
  meta: metaStore,
  api,
  publicJwk: readPublicJwk(),
  now: () => Date.now(),
  openUserDb,
  claimLegacy: (userId) => claimLegacyData(userId, db, metaStore),
  closeUserDb,
  setAccessToken,
  onPassword: async (password) => {
    const { ensureAccountLock } = await import('@/features/team/accountLock');
    await ensureAccountLock(password);
  },
  forgetTeamDevice: async () => {
    const [{ forgetDevice }, { teamApi }] = await Promise.all([import('@/features/team/device'), import('@/features/team/api')]);
    await forgetDevice(teamApi);
  },
  forgetPush: async () => {
    const { usePush } = await import('@/features/push/store');
    await usePush.getState().forgetForSignOut();
  },
  clearKept: async () => {
    await (await import('@/features/export/kept')).dropAllKept();
    // the keys of the shared links (device only) go with the finished files
    await (await import('@/features/share/store')).dropAllShares();
    // ...and so are the team cases this device opened as a colleague: their keys, the decrypted copies, the pictures and the entries waiting to be sent
    await (await import('@/features/team/cache')).dropAllTeam();
  },
  flushPending: async () => {
    await useEditor.getState().flush();
    // Best effort: send waiting usage events before the database is closed (max 4 s, never blocks logout).
    const { flushOutbox } = await import('@/features/sync/engine');
    await Promise.race([flushOutbox().catch(() => undefined), new Promise((r) => setTimeout(r, 4000))]);
  },
};

type LicenceCheck = { kind: 'ok'; claims: LicenceClaims } | { kind: 'locked'; reason: LockReason; claims?: LicenceClaims } | { kind: 'invalid' };

/** Check a stored or fresh licence card entirely on this device: signature, offline window, clock set back. */
export async function checkLicence(deps: Pick<SessionDeps, 'publicJwk' | 'now'>, token: string, lastServerTime: number): Promise<LicenceCheck> {
  if (!deps.publicJwk) return { kind: 'invalid' };
  try {
    const claims = await verifyLicence(token, deps.publicJwk);
    const status = licenceStatus(claims, deps.now(), Math.max(lastServerTime, claims.serverTime));
    return status === 'ok' ? { kind: 'ok', claims } : { kind: 'locked', reason: status, claims };
  } catch (e) {
    // The card's own expiry equals the end of the offline window, so an out-of-date card fails verification with this code.
    if ((e as { code?: string })?.code === 'ERR_JWT_EXPIRED') return { kind: 'locked', reason: 'grace_expired' };
    return { kind: 'invalid' };
  }
}

/** Devices that signed in before the console existed remember the owner as 'admin'; the server now says 'owner'. */
const normaliseRole = (role: string): UserDto['role'] => (role === 'admin' ? 'owner' : (role as UserDto['role']));

const accountUser = (a: DeviceAccount): UserDto => ({
  id: a.userId,
  name: a.name,
  email: a.email,
  phone: a.phone,
  role: normaliseRole(a.role),
  emailVerified: a.emailVerified,
  createdAt: '',
  governorate: a.governorate,
  city: a.city,
  mainSpecialty: a.mainSpecialty,
  clinicType: a.clinicType,
  marketingOptIn: a.marketingOptIn,
  driveConnectedAt: a.driveConnectedAt,
  driveAccountHint: a.driveAccountHint,
});

const profileOf = (u: UserDto) => ({ governorate: u.governorate, city: u.city, mainSpecialty: u.mainSpecialty, clinicType: u.clinicType, marketingOptIn: u.marketingOptIn, driveConnectedAt: u.driveConnectedAt, driveAccountHint: u.driveAccountHint });

/** The server ended this sign-in (password changed elsewhere, key reuse, 30 days passed). */
const SESSION_ENDED = new Set(['invalid_refresh', 'refresh_expired', 'refresh_reused']);
/** How long to wait before looking again after the server says the sign-in ended. */
export const REFRESH_RETRY_MS = 1500;

export function createSessionStore(deps: SessionDeps) {
  /** The licence card last applied — stops a refresh and its listener from applying the same answer twice. */
  let applied: string | null = null;

  return create<SessionState>((set, get) => {
    /** Hand the typed password on (see `SessionDeps.onPassword`): not for staff, only when the app really opened, never awaited, never allowed to fail the sign-in. */
    function handOver(password: string, user: UserDto): void {
      if (!deps.onPassword || isStaffRole(user.role) || get().status !== 'signedIn') return;
      try {
        void Promise.resolve(deps.onPassword(password)).catch(() => undefined);
      } catch {
        /* the shared cases open at the next sign-in instead */
      }
    }

    /** Verify the payload's licence, remember the account on this device, open its database, show the app. */
    async function enter(payload: AuthPayload, freshSignIn: boolean, remember?: boolean) {
      if (payload.licence === applied && get().status === 'signedIn' && get().user?.id === payload.user.id) {
        set({ user: payload.user, mfaSetupRequired: payload.mfaSetupRequired === true });
        return;
      }
      applied = payload.licence;
      const prev = await deps.meta.getAccount(payload.user.id);
      const check = await checkLicence(deps, payload.licence, prev?.lastServerTime ?? 0);
      if (check.kind === 'invalid') {
        applied = null;
        throw new ApiError(0, 'licence_invalid', 'The licence card could not be verified.');
      }
      const serverTime = check.claims?.serverTime ?? prev?.lastServerTime ?? deps.now();
      const u = payload.user;
      await deps.meta.putAccount({
        userId: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone,
        role: u.role,
        emailVerified: u.emailVerified,
        ...profileOf(u),
        licenceToken: payload.licence,
        lastServerTime: Math.max(prev?.lastServerTime ?? 0, serverTime),
        lastSignedInAt: freshSignIn ? deps.now() : (prev?.lastSignedInAt ?? deps.now()),
        rememberMe: remember ?? prev?.rememberMe ?? true,
      });
      await deps.meta.setCurrentUserId(u.id);

      if (check.kind === 'locked') {
        set({ status: 'locked', user: u, licence: check.claims ?? null, lockReason: check.reason, notice: null, mfaSetupRequired: payload.mfaSetupRequired === true });
        return;
      }
      await deps.openUserDb(u.id);
      try {
        await deps.claimLegacy(u.id);
      } catch (e) {
        // Not fatal: the old data is untouched and the copy is retried on the next sign-in.
        console.error('Could not copy earlier cases into this account yet', e);
      }
      set({ status: 'signedIn', user: u, licence: check.claims, lockReason: null, notice: null, mfaSetupRequired: payload.mfaSetupRequired === true });
    }

    /** Leave the account on this device. The on-device database stays; only the licence card is cleared. */
    async function leave(notice: SessionState['notice']) {
      const uid = get().user?.id ?? (await deps.meta.getCurrentUserId());
      applied = null;
      // Save the last edits into this dentist's database before it is closed.
      await deps.flushPending?.().catch(() => undefined);
      deps.setAccessToken(null);
      // Finished export files (patient data) are not left on the device after sign-out.
      await deps.clearKept?.().catch(() => undefined);
      // Show the signed-out screen first so the app unmounts before its database is closed underneath it.
      set({ status: 'signedOut', user: null, licence: null, lockReason: null, notice, mfaSetupRequired: false });
      await new Promise((r) => setTimeout(r, 0));
      deps.closeUserDb();
      if (uid) {
        const acc = await deps.meta.getAccount(uid);
        if (acc) await deps.meta.putAccount({ ...acc, licenceToken: null });
      }
      await deps.meta.setCurrentUserId(null);
    }

    return {
      status: 'booting',
      user: null,
      mfaSetupRequired: false,
      licence: null,
      online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
      lockReason: null,
      notice: null,

      async boot() {
        try {
          const uid = await deps.meta.getCurrentUserId();
          const acc = uid ? await deps.meta.getAccount(uid) : undefined;
          if (!acc || !acc.licenceToken) {
            if (uid) await deps.meta.setCurrentUserId(null);
            set({ status: 'signedOut', user: null, licence: null, lockReason: null });
            return;
          }
          const user = accountUser(acc);
          const check = await checkLicence(deps, acc.licenceToken, acc.lastServerTime);
          if (check.kind === 'invalid') {
            // A card that fails its signature check is treated as absent: sign in again to get a new one.
            await deps.meta.putAccount({ ...acc, licenceToken: null });
            await deps.meta.setCurrentUserId(null);
            set({ status: 'signedOut', user: null, licence: null, lockReason: null });
            return;
          }
          if (check.kind === 'locked') {
            set({ status: 'locked', user, licence: check.claims ?? null, lockReason: check.reason });
          } else {
            await deps.openUserDb(acc.userId);
            applied = acc.licenceToken;
            set({ status: 'signedIn', user, licence: check.claims, lockReason: null });
          }
        } catch (e) {
          console.error('Could not read the saved sign-in', e);
          set({ status: 'signedOut', user: null, licence: null, lockReason: null });
          return;
        }
        // Quietly bring the user and licence up to date whenever the internet is there.
        if (get().online) void get().refresh();
      },

      async login(identifier, password, remember = true) {
        const result = await deps.api.login(identifier, password, remember);
        if (isMfaRequired(result)) return { kind: 'mfa', mfaToken: result.mfaToken, remember };
        try {
          await enter(result, true, remember);
        } catch (e) {
          setAccessToken(null);
          throw e;
        }
        handOver(password, result.user);
        return { kind: 'done' };
      },

      async completeMfa(mfaToken, proof, remember = true) {
        if (!deps.api.mfa) throw new ApiError(0, 'unknown', 'Two-step login is not available');
        const payload = await deps.api.mfa(mfaToken, proof);
        await enter(payload, true, remember);
      },

      async setUser(user) {
        const { status } = get();
        if (status !== 'signedIn' && status !== 'locked') return;
        set({ user });
        const acc = await deps.meta.getAccount(user.id);
        if (acc) await deps.meta.putAccount({ ...acc, name: user.name, emailVerified: user.emailVerified, ...profileOf(user) });
      },

      async register(body) {
        const payload = await deps.api.register(body);
        try {
          await enter(payload, true);
        } catch (e) {
          setAccessToken(null);
          throw e;
        }
        handOver(body.password, payload.user);
      },

      async refresh() {
        const { status } = get();
        if (status !== 'signedIn' && status !== 'locked') return;
        try {
          let payload: AuthPayload;
          try {
            payload = await deps.api.refresh();
          } catch (first) {
            // "Your sign-in ended" can be a reload or another tab swapping the key at the same moment: look again
            // once, a moment later, before signing anyone out. A suspended account is final.
            if (!(isApiError(first) && SESSION_ENDED.has(first.code))) throw first;
            await (deps.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(REFRESH_RETRY_MS);
            const now = get().status;
            if (now !== 'signedIn' && now !== 'locked') return;
            payload = await deps.api.refresh();
          }
          set({ online: true });
          await enter(payload, false);
        } catch (e) {
          if (isApiError(e) && (SESSION_ENDED.has(e.code) || e.code === 'account_suspended')) {
            await leave('session_expired');
          } else if (isApiError(e) && e.code === 'offline') {
            // The browser may say "online" while the server is unreachable (weak wifi, captive portal).
            set({ online: false });
          }
          // Either way keep working on the licence already on this device.
        }
      },

      async logout() {
        // The device's lock for shared cases is forgotten on the server first (it needs the session; at most 3 seconds, and sign-out goes on whatever happens).
        const forgetting = [deps.forgetTeamDevice, deps.forgetPush].filter((f): f is () => Promise<void> => !!f);
        if (forgetting.length > 0) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          // This phone's notifications go the same way (in parallel): both need the session, so both finish before the pass is dropped.
          await Promise.race([Promise.all(forgetting.map((f) => f().catch(() => undefined))), new Promise((r) => (timer = setTimeout(r, 3000)))]);
          clearTimeout(timer);
        }
        try {
          await deps.api.logout();
        } catch {
          // Signing out on this device must work with no internet; the server key expires by itself.
        }
        await leave(null);
      },

      setOnline(online) {
        set({ online });
        if (online) void get().refresh();
      },

      clearNotice: () => set({ notice: null }),

      async applyLicence(token) {
        const { status, user, licence: current } = get();
        if (status !== 'signedIn' || !user || token === applied) return;
        try {
          const prev = await deps.meta.getAccount(user.id);
          const check = await checkLicence(deps, token, prev?.lastServerTime ?? 0);
          if (check.kind === 'invalid' || !check.claims) return;
          const claims = check.claims;
          // A card for somebody else, or an older answer that arrived late, must never replace what we have.
          if (claims.sub !== user.id || (current && claims.serverTime < current.serverTime)) return;
          applied = token;
          if (prev) {
            await deps.meta.putAccount({
              ...prev,
              licenceToken: token,
              lastServerTime: Math.max(prev.lastServerTime, claims.serverTime),
            });
          }
          if (check.kind === 'locked') set({ status: 'locked', licence: claims, lockReason: check.reason });
          else set({ licence: claims });
        } catch (e) {
          console.error('Could not store the fresh licence card', e);
        }
      },

      async adopt(payload) {
        const { status } = get();
        if (status !== 'signedIn' && status !== 'locked') return;
        try {
          await enter(payload, false);
        } catch (e) {
          console.error(e);
        }
      },
    };
  });
}

export const useSession = createSessionStore(defaultSessionDeps);

const REFRESH_EVERY_MS = 30 * 60 * 1000;
let started = false;

/** Called once at app start: reads the stored sign-in, then keeps it fresh (on reconnect, and every 30 minutes). */
export function startSession() {
  if (started) return;
  started = true;
  onAuthPayload((p) => void useSession.getState().adopt(p));
  window.addEventListener('online', () => useSession.getState().setOnline(true));
  window.addEventListener('offline', () => useSession.getState().setOnline(false));
  window.setInterval(() => {
    if (document.visibilityState === 'visible') void useSession.getState().refresh();
  }, REFRESH_EVERY_MS);
  // While the server is unreachable, check again every 30 seconds so the "Offline" badge clears by itself.
  window.setInterval(() => {
    if (document.visibilityState === 'visible' && !useSession.getState().online && navigator.onLine !== false) void useSession.getState().refresh();
  }, 30_000);
  void useSession.getState().boot();
}
