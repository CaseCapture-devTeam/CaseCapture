import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/storage/db';
import { KV } from './bookkeeping';
import type { DriveStatus } from './store';

/**
 * When CaseCapture may OFFER to connect Google Drive. One shared policy for the three gentle offers:
 *  - the welcome offer, once, right after the first-sign-in questions (a one-time offer, remembered per dentist);
 *  - a small card in the export results (after an export);
 *  - the Home card (after the third case, or the first export).
 * The two repeating offers share ONE set of rules, so the dentist is never asked from two places in a row:
 *  - "Not now" (or the X) hides every offer for 14 days;
 *  - after 3 of those in total the offers stop for good, unless the dentist opens Settings > Data themselves;
 *  - never when Drive is connected, never when it is not available for this dentist.
 * A dentist whose ACCOUNT already backs up to Google Drive (connected on another device) is asked once, on a device where Drive is not
 * connected yet, with the "Your cases are in your Google Drive" dialog (`MirrorOffer`). That one is not a repeating offer: it is shown once per
 * device (`mirrorAt`), counts as the welcome offer too, and its "Not now" is an ordinary dismissal (the shared snooze). The Home card then
 * reminds such a dentist without waiting for 3 cases.
 * The record lives in this dentist's own on-device database under `drive.offer` (the `drive.` keys never go into a backup file).
 */

export const OFFER_KEY = 'drive.offer';
export const OFFER_SNOOZE_DAYS = 14;
export const OFFER_MAX_DISMISSALS = 3;
/** The Home card waits until the dentist has this many cases (or one exported case). */
export const HOME_OFFER_MIN_CASES = 3;
const DAY_MS = 86_400_000;

export interface OfferState {
  /** How many times the dentist said "Not now" to an offer. */
  dismissals: number;
  lastDismissedAt: number | null;
  /** When the one-time welcome offer was shown (answered or not). */
  welcomeAt: number | null;
  /** When this device was asked "Your cases are in your Google Drive" (once), or told never to ask (the dentist disconnected here by hand). */
  mirrorAt: number | null;
}

export const EMPTY_OFFER: OfferState = { dismissals: 0, lastDismissedAt: null, welcomeAt: null, mirrorAt: null };

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Whatever is stored, as a well-formed record (a damaged or older value never breaks a screen). */
export function normaliseOffer(raw: unknown): OfferState {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_OFFER };
  const r = raw as Record<string, unknown>;
  return { dismissals: Math.max(0, Math.floor(num(r.dismissals) ?? 0)), lastDismissedAt: num(r.lastDismissedAt), welcomeAt: num(r.welcomeAt), mirrorAt: num(r.mirrorAt) };
}

export interface OfferContext {
  /** Drive backup exists for this dentist (plan, owner switches, a Google client id). */
  available: boolean;
  /** The saved connection has been looked up. */
  ready: boolean;
  status: DriveStatus;
  state: OfferState;
  now: number;
}

/** Why the repeating offers are quiet right now: 14 days after a "Not now", or for good after the third one. */
export function offerPause(state: OfferState, now: number): 'snoozed' | 'stopped' | null {
  if (state.dismissals >= OFFER_MAX_DISMISSALS) return 'stopped';
  if (state.lastDismissedAt !== null && now - state.lastDismissedAt < OFFER_SNOOZE_DAYS * DAY_MS) return 'snoozed';
  return null;
}

/** May a repeating offer (export results, Home) show now? */
export function canOffer(i: OfferContext): boolean {
  if (!i.available || !i.ready || i.status !== 'disconnected') return false;
  return offerPause(i.state, i.now) === null;
}

/** The export-results card: the shared rules, nothing more (the dentist has just exported). */
export const shouldShowExportOffer = canOffer;

/**
 * The Home card: the shared rules, and the dentist has something worth protecting (3 cases, or an exported one). An account that already backs up
 * to Google Drive (`accountUsesDrive`) needs no such proof: its cases are in Drive, this device only has to connect.
 */
export function shouldShowHomeOffer(i: OfferContext & { caseCount: number; exportedCount: number; accountUsesDrive?: boolean }): boolean {
  if (!canOffer(i)) return false;
  return i.accountUsesDrive === true || i.caseCount >= HOME_OFFER_MIN_CASES || i.exportedCount >= 1;
}

/**
 * "Your cases are in your Google Drive": this account backs up to Drive (another device connected it), Drive is available here and not connected,
 * and this device was never asked. No case-count rule. It follows the shared pause (a recent "Not now" elsewhere, or three of them).
 */
export function shouldShowMirrorOffer(i: OfferContext & { accountUsesDrive: boolean }): boolean {
  if (!i.accountUsesDrive || i.state.mirrorAt !== null) return false;
  return canOffer(i);
}

/** The one-time welcome offer: Drive available and not connected, and never shown to this dentist before. */
export function shouldShowWelcomeOffer(i: Omit<OfferContext, 'now'>): boolean {
  return i.available && i.ready && i.status === 'disconnected' && i.state.welcomeAt === null;
}

/* ------------------------------ state changes (pure) ------------------------------ */

export const afterDismissal = (s: OfferState, now: number): OfferState => ({ ...s, dismissals: s.dismissals + 1, lastDismissedAt: now });

/** The welcome offer was shown. `dismissed`: the dentist chose "Not now" (that counts like any other "Not now"). */
export const afterWelcome = (s: OfferState, now: number, dismissed: boolean): OfferState => ({ ...(dismissed ? afterDismissal(s, now) : s), welcomeAt: now });

/**
 * The mirror dialog was shown (or this device was told never to ask). It also counts as the welcome offer, so the dentist is never asked twice.
 * `dismissed`: the dentist chose "Not now" (an ordinary dismissal).
 */
export const afterMirror = (s: OfferState, now: number, dismissed: boolean): OfferState => ({
  ...(dismissed ? afterDismissal(s, now) : s),
  mirrorAt: s.mirrorAt ?? now,
  welcomeAt: s.welcomeAt ?? now,
});

/** The dentist opened Settings > Data themselves: offers that had stopped for good may come back (after the 14 days). */
export const afterSettingsVisit = (s: OfferState): OfferState => (s.dismissals >= OFFER_MAX_DISMISSALS ? { ...s, dismissals: 0 } : s);

/* ------------------------------ storage ------------------------------ */

/** Reads the record (a card dismissed before this existed counts as one "Not now"). */
export async function readOffer(): Promise<OfferState> {
  const row = await db.kv.get(OFFER_KEY);
  if (row) return normaliseOffer(row.value);
  const legacy = num((await db.kv.get(KV.protectDismissedAt))?.value);
  return legacy === null ? { ...EMPTY_OFFER } : { ...EMPTY_OFFER, dismissals: 1, lastDismissedAt: legacy };
}

async function update(fn: (s: OfferState) => OfferState): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const now = await readOffer();
    const next = fn(now);
    if (next !== now) await db.kv.put({ key: OFFER_KEY, value: next });
  });
}

export const recordDismissal = (now = Date.now()): Promise<void> => update((s) => afterDismissal(s, now));
export const recordWelcome = (dismissed: boolean, now = Date.now()): Promise<void> => update((s) => afterWelcome(s, now, dismissed));
export const recordMirror = (dismissed: boolean, now = Date.now()): Promise<void> => update((s) => afterMirror(s, now, dismissed));
export const recordSettingsVisit = (): Promise<void> => update(afterSettingsVisit);

/** The record for the screens: undefined while it is being read, null when it cannot be read (then no offer shows). */
export function useOfferState(): OfferState | null | undefined {
  return useLiveQuery(
    async () => {
      try {
        return await readOffer();
      } catch {
        return null;
      }
    },
    [],
    undefined,
  );
}
