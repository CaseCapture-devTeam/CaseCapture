import { PATIENT_PAGE_ID_RE, SHARE_VISITOR_RE, SHARE_VISIT_MAX_SECONDS, type PatientBeaconBody, type PatientBeaconTap, type ShareDevice } from '@casecapture/shared';
import { deviceKind, makeVisitorId } from '@/features/share/visit';
import type { FrameMessage } from './messages';

/**
 * WHAT A PATIENT'S PHONE TELLS THE SERVER ABOUT A VISIT, and how it measures it. The dentist learns how often a page was opened, for how long, how far it was read, on what kind of screen and which cards were tapped:
 * counts, nothing else. The phone makes up a random visit id (it names nobody) and keeps it in its own storage; no beacon ever holds a word the patient typed, a rating, a note or the page's text. Cloudflare reports the
 * country and region of the first request by itself; the server keeps no IP address.
 */

export const PATIENT_VISITOR_KEY = 'cc.pp.visitor';
/** A beacon is sent this often while the page is on screen. */
export const PATIENT_BEACON_EVERY_MS = 15_000;

/** Used when storage is blocked: the same id for the life of this page view, never written anywhere. */
let pageVisitor: string | null = null;

/** This browser's visit id; made on first use. A blocked or damaged store falls back to an id for this page view only. */
export function patientVisitorId(): string {
  try {
    const kept = localStorage.getItem(PATIENT_VISITOR_KEY);
    if (kept && SHARE_VISITOR_RE.test(kept)) return kept;
    const fresh = makeVisitorId();
    localStorage.setItem(PATIENT_VISITOR_KEY, fresh);
    return fresh;
  } catch {
    return (pageVisitor ??= makeVisitorId());
  }
}

/**
 * The card a tap of the page's frame stands for, as the insights count it (the NAME of a card), or null when the tap is not one of those (calendar included: it is). Notifications are counted by what the phone
 * ended up with (on / off), not by the tap, so `notify_on` / `notify_off` are not here.
 */
export function tapOf(msg: Pick<FrameMessage, 'act'>): PatientBeaconTap | null {
  switch (msg.act) {
    case 'confirm':
      return 'confirm';
    case 'open_other':
    case 'other':
      return 'other_time';
    case 'feel':
      return 'feel';
    case 'rate':
    case 'note':
      return 'rate';
    case 'calendar':
      return 'calendar';
    case 'care_wa':
    case 'book':
      return 'whatsapp';
    case 'review_google':
    case 'review':
      return 'review_google';
    case 'review_facebook':
      return 'review_facebook';
    default:
      return null;
  }
}

/** Exactly the fields the server accepts, and nothing else. `scroll` is left out by a page that cannot measure it; `tap` unless a card was tapped. */
export function patientBeaconBody(visitor: string, seconds: number, o: { scroll?: number | null; device?: ShareDevice | null; tap?: PatientBeaconTap } = {}): PatientBeaconBody {
  const body: PatientBeaconBody = { visitor, seconds: Math.min(SHARE_VISIT_MAX_SECONDS, Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))) };
  if (typeof o.scroll === 'number' && Number.isFinite(o.scroll)) body.scroll = Math.min(100, Math.max(0, Math.round(o.scroll)));
  if (o.device) body.device = o.device;
  if (o.tap) body.tap = o.tap;
  return body;
}

export interface VisitTracker {
  /** A card was tapped (or notifications turned on / off): reported at once. */
  tap: (t: PatientBeaconTap) => void;
  /** How far the page was scrolled (0..100), when the page can say. */
  scroll: (pct: number) => void;
  stop: () => void;
}

/** The phone says "do not track me" (Do Not Track, or Global Privacy Control): the visit is not counted at all. */
export function optedOut(nav: { doNotTrack?: string | null; globalPrivacyControl?: boolean } | undefined = typeof navigator === 'undefined' ? undefined : (navigator as unknown as { doNotTrack?: string | null; globalPrivacyControl?: boolean })): boolean {
  return nav?.doNotTrack === '1' || nav?.globalPrivacyControl === true;
}

export interface VisitDeps {
  fetch?: typeof fetch;
  sendBeacon?: (url: string, data: string) => boolean;
  now?: () => number;
  visible?: () => boolean;
  device?: () => ShareDevice | null;
  /** Overrides the phone's own "do not track" answer (tests). */
  optOut?: () => boolean;
}

/**
 * Starts counting this visit: one `visit` call, then a `beacon` every 15 seconds while the page is on screen, one when it is hidden or closed, and one at once for every tap. Every call is fire and forget: a phone that is
 * offline or a server that says no simply counts nothing, and the page is never held back or changed by it. Returns a handle to report taps and scrolling, and to stop.
 */
export function startVisit(pageId: string, deps: VisitDeps = {}): VisitTracker {
  const none: VisitTracker = { tap: () => undefined, scroll: () => undefined, stop: () => undefined };
  if (!PATIENT_PAGE_ID_RE.test(pageId) || (deps.optOut ?? optedOut)()) return none;
  const doFetch = deps.fetch ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  if (!doFetch) return none;
  const now = deps.now ?? (() => Date.now());
  const visible = deps.visible ?? (() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const device = deps.device ?? (() => deviceKind());
  const visitor = patientVisitorId();
  const base = `/v1/public/patient-page/${pageId}`;
  const json = { 'Content-Type': 'application/json', Accept: 'application/json' } as const;

  let stopped = false;
  let known = false;
  let scrolled: number | null = null;
  let shown = 0;
  let since: number | null = visible() ? now() : null;
  const pending: PatientBeaconTap[] = [];

  const seconds = (): number => Math.round((shown + (since !== null ? now() - since : 0)) / 1000);
  const send = (tap?: PatientBeaconTap, leaving = false) => {
    if (stopped || !known) {
      if (tap) pending.push(tap);
      return;
    }
    const body = JSON.stringify(patientBeaconBody(visitor, seconds(), { scroll: scrolled, device: device(), ...(tap ? { tap } : {}) }));
    try {
      const beacon = deps.sendBeacon ?? (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' ? navigator.sendBeacon.bind(navigator) : null);
      if (leaving && beacon && beacon(`${base}/beacon`, body)) return;
      void doFetch(`${base}/beacon`, { method: 'POST', cache: 'no-store', credentials: 'omit', headers: json, body, keepalive: true }).catch(() => undefined);
    } catch {
      /* counting must never disturb the page */
    }
  };

  void doFetch(`${base}/visit`, { method: 'POST', cache: 'no-store', credentials: 'omit', headers: json, body: JSON.stringify({ visitor }) }).then(
    (res) => {
      if (stopped || !res.ok) return;
      known = true;
      send();
      for (const t of pending.splice(0)) send(t);
    },
    () => undefined,
  );

  const timer = setInterval(() => {
    if (visible()) send();
  }, PATIENT_BEACON_EVERY_MS);
  const onVisibility = () => {
    if (visible()) {
      since ??= now();
    } else {
      if (since !== null) shown += now() - since;
      since = null;
      send(undefined, true);
    }
  };
  const onHide = () => send(undefined, true);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onHide);

  return {
    tap: (t) => send(t),
    scroll: (pct) => {
      if (Number.isFinite(pct)) scrolled = Math.max(scrolled ?? 0, Math.min(100, Math.max(0, Math.round(pct))));
    },
    stop: () => {
      stopped = true;
      clearInterval(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      if (typeof window !== 'undefined') window.removeEventListener('pagehide', onHide);
    },
  };
}
