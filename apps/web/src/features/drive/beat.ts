import { driveBeatResponseSchema } from '@casecapture/shared';
import { authedCall } from '@/features/auth/api';
import { db } from '@/storage/db';
import type { PassWhy } from './passReport';

/**
 * The signal between a dentist's devices ("drive beat"). The Google Drive is where the cases travel, never our server; but a device that has just put
 * something into Drive can say so, and the others then look at Drive at once instead of waiting for their half-hour look.
 *
 * What our server learns: "this account's Drive changed at <its own clock>". The request has no body, no id, no count, no name; the answer is the time.
 * Sending is a courtesy: it is coalesced (one request per ~10 seconds, a burst becomes one beat after it), a failure or being offline just drops it
 * (the half-hour look remains), and it never throws or delays the Drive pass.
 * Receiving: the pulse carries the beat's time; a time this device has not seen, and did not make itself, asks the Drive engine for a quiet look.
 */

/** At most one beat per this long; more arrive as one trailing beat. */
export const BEAT_GAP_MS = 10_000;
/** The last beat time this device saw, kept on the device only (a `drive.` key never goes into a backup or the Drive library file). */
export const BEAT_SEEN_KEY = 'drive.beatSeen';

/* ------------------------------ sending ------------------------------ */

let timer: ReturnType<typeof setTimeout> | null = null;
let lastSentAt = Number.NEGATIVE_INFINITY;
let wanted = false;
let inflight = false;
let epoch = 0;

/** Something was sent to Drive: tell the account soon. Safe to call as often as you like. */
export function tellDriveChanged(): void {
  wanted = true;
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

async function send(): Promise<void> {
  if (!wanted || inflight) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    // Offline: dropped. The other device's half-hour look will find it.
    wanted = false;
    return;
  }
  wanted = false;
  inflight = true;
  lastSentAt = Date.now();
  const mine = epoch;
  try {
    const raw = await authedCall<unknown>('POST', '/me/drive-beat');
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
let look: ((opts?: { ifOlderThanMs?: number; why?: PassWhy }) => boolean) | null = null;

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
export function setDriveLook(fn: ((opts?: { ifOlderThanMs?: number; why?: PassWhy }) => boolean) | null): void {
  look = fn;
}

/** Ask for a quiet look at Drive now. Does nothing when Drive is not connected on this device. Returns whether a look started. */
export function lookAtDriveNow(opts?: { ifOlderThanMs?: number; why?: PassWhy }): boolean {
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
/** A beat sent by this device within this long is its own echo from the live line. */
export const OWN_BEAT_ECHO_MS = 5_000;

/**
 * The live line says "the Drive of this account changed" (another device backed up). Look at Drive at once, like the pulse would after seeing the beat
 * time move. This device's own beat comes back through the line too: ignored while its send is fresh. Returns whether a look started.
 */
export function onLiveDrive(): boolean {
  if (Date.now() - lastSentAt < OWN_BEAT_ECHO_MS) return false;
  const started = lookAtDriveNow();
  if (started) liveLooked = true;
  return started;
}

/** The live line went down: a look it made no longer stands in for the pulse's next one. */
export function forgetLiveDriveLook(): void {
  liveLooked = false;
}

/** Sign-out or account switch: forget everything in memory (the device-only key is in the dentist's own database, which is closed with the account). */
export function resetBeat(): void {
  epoch++;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  wanted = false;
  inflight = false;
  lastSentAt = Number.NEGATIVE_INFINITY;
  seen = null;
  look = null;
  liveLooked = false;
}
