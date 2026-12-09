import { DRIVE_BEAT_MAX_CASES, driveBeatBodySchema, driveBeatCaseSchema, driveBeatResponseSchema, type DriveBeatBody } from '@casecapture/shared';
import { authedCall } from '@/features/auth/api';
import { db } from '@/storage/db';
import type { LookTargets } from './engine';
import type { PassWhy } from './passReport';

/**
 * The signal between a dentist's devices ("drive beat"). The Google Drive is where the cases travel, never our server; but a device that has just put
 * something into Drive can say so, and the others then look at Drive at once instead of waiting for their regular look (about every 5 minutes while the app is open on the screen, every 30 minutes otherwise).
 *
 * What our server learns: "this account's Drive changed at <its own clock>". It also passes on, to the account's other open devices and to nobody else, WHICH cases
 * changed: the case's anonymous code (a random id, never a name or a note) with the time of the version, whether the library file changed, and a random id this device
 * made for itself. The server stores none of that. With it a device fetches just those cases; without it (an older app, or a change that cannot be named) the others look
 * at everything, as they always did.
 * Sending is a courtesy: it is coalesced (one request per ~2 seconds; the cases of a burst become one notice after it), a failure or being offline just drops it
 * (the regular look remains), and it never throws or delays the Drive pass.
 * Receiving: the live line carries the notice at once; the pulse carries the beat's time as the safety net; a notice from another device asks the Drive engine for a look.
 */

/** At most one notice per this long; more arrive as one trailing notice naming all the cases that changed meanwhile. */
export const BEAT_GAP_MS = 2_000;
/** The last beat time this device saw, kept on the device only (a `drive.` key never goes into a backup or the Drive library file). */
export const BEAT_SEEN_KEY = 'drive.beatSeen';
/** The random id this device made for itself (12 characters), kept on the device only. It tells a notice this device sent from one another device sent. */
export const BEAT_DEVICE_KEY = 'drive.beatDevice';

/** What a notice tells the others: one case that was just put into Drive, or that the library file was. No argument at all: "something changed" (they look at everything). */
export interface BeatNotice {
  case?: { code: string; at: number };
  library?: boolean;
}

/* ------------------------------ this device's id ------------------------------ */

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const newDeviceId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => ID_CHARS[b % ID_CHARS.length]).join('');
};
let ownId: string | null = null;
let ownIdLoading: Promise<string | null> | null = null;

/** The id of this device: read from the device's own storage, made the first time. Null where the storage cannot be used (the notice is then sent without it). */
async function deviceId(): Promise<string | null> {
  if (ownId !== null) return ownId;
  ownIdLoading ??= (async () => {
    try {
      const found = (await db.kv.get(BEAT_DEVICE_KEY))?.value;
      if (typeof found === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(found)) return (ownId = found);
      const made = await db.transaction('rw', db.kv, async () => {
        const again = (await db.kv.get(BEAT_DEVICE_KEY))?.value;
        if (typeof again === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(again)) return again;
        const id = newDeviceId();
        await db.kv.put({ key: BEAT_DEVICE_KEY, value: id });
        return id;
      });
      return (ownId = made);
    } catch {
      return null;
    }
  })().finally(() => {
    ownIdLoading = null;
  });
  return ownIdLoading;
}

/** This device's id once it is known (null before it was read). */
export const ownDeviceId = (): string | null => ownId;
/** The same, read from the device's storage (made the first time) when it is not known yet: the instant mirror names its messages with it. */
export const ensureDeviceId = (): Promise<string | null> => deviceId();

/* ------------------------------ sending ------------------------------ */

let timer: ReturnType<typeof setTimeout> | null = null;
let lastSentAt = Number.NEGATIVE_INFINITY;
let wanted = false;
let inflight = false;
let epoch = 0;
/** What is waiting to go out: "something changed" in general, the cases (code -> newest version time) and the library. */
let general = false;
let waitingLibrary = false;
const waitingCases = new Map<string, number>();

/** Something was sent to Drive: tell the account soon. Safe to call as often as you like. Without `notice` it says "something changed" and the others look at everything. */
export function tellDriveChanged(notice?: BeatNotice): void {
  if (notice?.case && driveBeatCaseSchema.safeParse(notice.case).success) waitingCases.set(notice.case.code, Math.max(waitingCases.get(notice.case.code) ?? 0, notice.case.at));
  else if (notice?.case) general = true; // a code the server would not take: the others are told in general
  if (notice?.library) waitingLibrary = true;
  if (!notice) general = true;
  wanted = true;
  void deviceId(); // (read now, so the first notice does not wait for it)
  arm();
}

function arm(): void {
  if (!wanted || inflight || timer !== null) return;
  const wait = Math.max(0, lastSentAt + BEAT_GAP_MS - Date.now());
  timer = setTimeout(() => {
    timer = null;
    void send();
  }, wait);
}

/** The body for what is waiting: the cases when they can all be named (and nothing else changed), always the library flag and this device's id. */
function bodyOf(from: string | null): DriveBeatBody {
  const body: DriveBeatBody = {};
  if (!general && waitingCases.size > 0 && waitingCases.size <= DRIVE_BEAT_MAX_CASES) body.cases = [...waitingCases].map(([code, at]) => ({ code, at }));
  if (waitingLibrary) body.library = true;
  if (from) body.from = from;
  return driveBeatBodySchema.safeParse(body).success ? body : {};
}

async function send(): Promise<void> {
  if (!wanted || inflight) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    // Offline: dropped. The other device's regular look will find it.
    wanted = false;
    general = waitingLibrary = false;
    waitingCases.clear();
    return;
  }
  inflight = true;
  const mine = epoch;
  try {
    const from = await deviceId();
    // Taken now (after the id was read): notices that arrive from here on wait for the next one.
    wanted = false;
    lastSentAt = Date.now();
    const body = bodyOf(from);
    general = waitingLibrary = false;
    waitingCases.clear();
    const raw = Object.keys(body).length > 0 ? await authedCall<unknown>('POST', '/me/drive-beat', body) : await authedCall<unknown>('POST', '/me/drive-beat');
    const parsed = driveBeatResponseSchema.safeParse(raw);
    if (parsed.success && mine === epoch) {
      // Another device's beat came just before this one and this device never saw it (the pulse will now only show this device's own time): its change
      // must still be fetched, so look. A `prev` this device knows (its own last beat, or one the pulse already showed) means nothing was missed.
      const prev = parsed.data.prev;
      const missed = prev !== undefined && prev !== 0 && seen !== null && String(prev) !== seen;
      // The time the server answered is this device's own beat: remembered as seen, so the pulse that carries it later does not make this device look.
      remember(String(parsed.data.at));
      if (missed) lookAtDriveNow();
    }
  } catch {
    /* dropped */
  } finally {
    inflight = false;
    if (mine === epoch) arm();
  }
}

/* ------------------------------ receiving ------------------------------ */

let seen: string | null = null;
let look: ((opts?: LookOptions) => boolean) | null = null;

/** What a look at Drive may be told: how old the last look may be, why, and (from a notice) which cases to fetch. */
export interface LookOptions {
  ifOlderThanMs?: number;
  why?: PassWhy;
  targets?: LookTargets;
}

function remember(value: string): void {
  seen = value;
  try {
    void db.kv.put({ key: BEAT_SEEN_KEY, value }).catch(() => undefined);
  } catch {
    /* the database is closing */
  }
}

/** The last beat time this device saw (null before the first pulse of the session). */
export const beatSeen = (): string | null => seen;

/**
 * The Drive engine of this device offers its quiet look here while it runs (null when Drive is not connected or the dentist is signed out), so the
 * pulse and the editor can ask for one without knowing about the engine.
 */
export function setDriveLook(fn: ((opts?: LookOptions) => boolean) | null): void {
  look = fn;
  if (fn) void deviceId(); // (so a notice that comes in can be told from this device's own)
}

/** Ask for a quiet look at Drive now. Does nothing when Drive is not connected on this device. Returns whether a look started. */
export function lookAtDriveNow(opts?: LookOptions): boolean {
  try {
    return look?.(opts) ?? false;
  } catch {
    return false;
  }
}

/**
 * The pulse's `drive` part. The first answer of a session only records it (the engine looks at Drive when it starts anyway); later, a time that is not
 * the one already seen means another device sent something: look. `'0'` (never) and a missing part (an older server) do nothing.
 */
export function onPulseDrive(value: string | undefined, first: boolean): void {
  if (value === undefined) return;
  if (first) {
    remember(value);
    return;
  }
  if (value === seen) return;
  remember(value);
  if (value === '0') return;
  // The live line already sent this device to Drive for this beat: the same look is not made twice.
  if (liveLooked) {
    liveLooked = false;
    return;
  }
  lookAtDriveNow();
}

/** A look the live line started, which the next moved pulse fingerprint would otherwise repeat. */
let liveLooked = false;
/** A notice WITHOUT a device id (from an older app) sent by this device within this long is its own echo from the live line. */
export const OWN_BEAT_ECHO_MS = 5_000;

/** What the live line's `changed` message for `drive` carried (all optional: an older app sends none of it). */
export interface LiveDriveNotice {
  cases?: { code: string; at: number }[];
  library?: boolean;
  from?: string;
}

/**
 * The live line says "the Drive of this account changed" (another device backed up). Look at Drive at once, like the pulse would after seeing the beat
 * time move; when the notice names cases, only those are fetched. This device's own notice comes back through the line too: recognised by the device id it carries
 * (a notice from ANOTHER device is never ignored, however soon after this device's own it comes); a notice with no id, from an older app, is ignored while this device's
 * own send is fresh, as before. Returns whether a look started.
 */
export function onLiveDrive(notice?: LiveDriveNotice): boolean {
  if (notice?.from) {
    if (notice.from === ownId) return false; // this device's own echo
  } else if (Date.now() - lastSentAt < OWN_BEAT_ECHO_MS) {
    return false;
  }
  const cases = notice?.cases?.filter((c) => driveBeatCaseSchema.safeParse(c).success) ?? [];
  const targets: LookTargets | undefined = cases.length > 0 && cases.length === (notice?.cases?.length ?? 0) ? { cases, library: notice?.library === true } : undefined;
  const started = lookAtDriveNow(targets ? { targets } : undefined);
  if (started) liveLooked = true;
  return started;
}

/** The live line went down: a look it made no longer stands in for the pulse's next one. */
export function forgetLiveDriveLook(): void {
  liveLooked = false;
}

/** Sign-out or account switch: forget everything in memory (the device-only keys are in the dentist's own database, which is closed with the account). */
export function resetBeat(): void {
  epoch++;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  wanted = false;
  inflight = false;
  lastSentAt = Number.NEGATIVE_INFINITY;
  general = waitingLibrary = false;
  waitingCases.clear();
  seen = null;
  look = null;
  liveLooked = false;
  ownId = null;
  ownIdLoading = null;
}
