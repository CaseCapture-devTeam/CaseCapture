import {
  LIVE_CLOSE_REPLACED,
  LIVE_PING_EVERY_MS,
  LIVE_PING_TEXT,
  LIVE_RECONNECT_MAX_MS,
  LIVE_RECONNECT_MIN_MS,
  LIVE_SAFETY_EVERY_MS,
  liveMessageSchema,
  liveTicketResponseSchema,
  type LiveClientMessage,
  type PulsePartName,
} from '@casecapture/shared';
import { noteServerBuild } from '@/app/appUpdate';
import { authedCall, isApiError } from '@/features/auth/api';
import { forgetLiveDriveLook, onLiveDrive, type LiveDriveNotice } from '@/features/drive/beat';
import { isRefreshablePart, refreshPart } from '@/features/pulse/parts';
import { askPulseNow, setPulseLiveEveryMs } from '@/features/pulse/start';
import { currentDeviceId } from '@/features/team/device';
import { applyCaseSignal } from './caseSignal';
import { attachMirrorLine, detachMirrorLine, receiveMirror, resetMirror } from './mirror';
import { attachNotesLine, detachNotesLine, receiveNotes } from '@/features/syncnotes/appRuntime';
import { resetLive, useLive, type LiveState, type LiveStore } from './store';

/**
 * The live line, app side. While a dentist is signed in and the app is on screen, one WebSocket to the server says WHICH PART of the account changed
 * (see packages/shared/src/live.ts), and this device refreshes just that part at once, the same refresh the pulse does when a fingerprint moves.
 *
 * A `case` message (a case removed, brought back or deleted for good on another device) goes to `applyCaseSignal` (caseSignal.ts).
 * A `mirror` message (another device's locked case copy) goes to `receiveMirror`, and the mirror sends through this line (mirror.ts): only after a `hello` that says
 * `mirror: true` (an older server would close the line for a message it does not know).
 * A `notes` message (another device's locked batch of change notes) goes to `receiveNotes` (features/syncnotes), and notes are sent through this line only after a hello that says `notes: true`.
 *
 * PRIVACY: the things this device puts on the socket are `{ type: 'identify', deviceId }` (the random id of the device's team lock: no user, no
 * token, no case), the text `ping`, and the instant mirror's messages (a case copy LOCKED with the account's key, an anonymous case code, a time and a random device id;
 * see mirror.ts and packages/shared/src/live.ts). The ticket that opens the line is fetched with the normal login and travels in the address; the login itself never does.
 *
 * While the line is open the pulse is a rare safety check (`setPulseLiveEveryMs`); whenever the line is down it is the 20 seconds again.
 * Lifecycle: connect when the tab is visible and online; a new one-use ticket for every attempt; back-off 1 s, 2 s, 4 s ... 60 s (reset by a `hello`);
 * close cleanly (1000) when the page goes away or is frozen; reconnect at once when the tab is back or the internet returns;
 * close code 4001 (replaced by a newer line) waits the full 60 s before one more try.
 */

/** No `hello` within this long after the socket was asked for: give it up and try again. */
export const LIVE_HELLO_TIMEOUT_MS = 15_000;
/** A line that has been silent for this many ping periods (the server answers every ping with `pong`) is dead. */
const SILENT_PINGS = 2;
/** A little random spread on every wait, so many devices do not come back in the same second. */
const SPREAD_MS = 250;
const NORMAL_CLOSE = 1000;
/** Our own code for "no answer to our pings / no hello / the internet went" (4000-4999 is free for applications). */
export const LIVE_CLOSE_SILENT = 4000;

let stopCurrent: (() => void) | null = null;

const isVisible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** `wss:` on an `https:` page, same address, never the login in it. */
export function liveUrl(ticket: string, loc: Pick<Location, 'protocol' | 'host'> = window.location): string {
  return `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}/v1/me/live?ticket=${encodeURIComponent(ticket)}`;
}

/** The back-off before the retry after `tries` attempts that did not reach a `hello` (1 -> 1 s, 2 -> 2 s, 3 -> 4 s ... 60 s). */
export const backoffMs = (tries: number): number => Math.min(LIVE_RECONNECT_MAX_MS, LIVE_RECONNECT_MIN_MS * 2 ** Math.max(0, Math.min(tries, 20) - 1));

/**
 * What a `changed` message does: the same refresh the pulse runs when that part's fingerprint moved. `build`, `support` and `casesElsewhere` live in the
 * pulse's own answer, so the pulse is asked at once; `drive` looks at Drive.
 */
export function applyChanged(part: PulsePartName, detail?: LiveDriveNotice): Promise<void> {
  if (part === 'drive') {
    onLiveDrive(detail);
    return Promise.resolve();
  }
  if (isRefreshablePart(part)) return refreshPart(part);
  askPulseNow();
  return Promise.resolve();
}

/** Parts that refresh the same thing share one runner (the account is refreshed once for `profile` and `licence`). */
const runnerKey = (part: PulsePartName): string => (part === 'profile' || part === 'licence' ? 'account' : part);

/**
 * Start the line for the signed-in dentist (called with the other per-account engines, stopped with them). `userId` only marks a new sign-in; it is never
 * sent anywhere. Returns the stop function.
 */
export function startLive(userId: string): () => void {
  stopLive();
  void userId;

  let stopped = false;
  /** A 401 even after the silent refresh: the session layer signs out, nothing more to do here. */
  let halted = false;
  /** Bumped by every attempt and every close: an old attempt that finishes late finds itself out of date. */
  let generation = 0;
  /** A ticket is being fetched. */
  let attempting = false;
  let ws: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let helloTimer: ReturnType<typeof setTimeout> | null = null;
  let lastHeardAt = 0;
  /** Do not connect before this time (after code 4001). */
  let blockedUntil = 0;
  /** Messages of one part never run two refreshes at the same time; a message that arrives meanwhile earns exactly one more after. */
  const running = new Map<string, { again: boolean }>();

  const now = () => Date.now();
  const setState = (state: LiveState, patch: Partial<LiveStore> = {}) => {
    const was = useLive.getState().state;
    useLive.setState({ state, ...(was !== state ? { since: now() } : {}), ...patch });
  };
  const clearTimers = () => {
    if (retryTimer) clearTimeout(retryTimer);
    if (pingTimer) clearInterval(pingTimer);
    if (helloTimer) clearTimeout(helloTimer);
    retryTimer = pingTimer = helloTimer = null;
  };
  const canConnect = () => !stopped && !halted && isVisible() && isOnline() && now() >= blockedUntil;

  const planRetry = (ms: number, afterBlock = false) => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (afterBlock) blockedUntil = 0;
      void connect();
    }, ms);
  };

  /** Let go of the socket without reacting to its close any more. */
  const release = (socket: WebSocket | null, code: number) => {
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    try {
      socket.close(code);
    } catch {
      /* already closed */
    }
  };

  /** The line is down (closed, errored, silent or never opened): the pulse goes back to its normal pace and the next try is planned. */
  const down = (socket: WebSocket | null, code: number | null) => {
    if (socket && socket !== ws) return; // an old socket closing late
    generation++;
    if (socket) {
      release(socket, code === null || code === LIVE_CLOSE_SILENT ? LIVE_CLOSE_SILENT : NORMAL_CLOSE);
      ws = null;
    }
    clearTimers();
    setPulseLiveEveryMs(null);
    forgetLiveDriveLook();
    detachMirrorLine();
    detachNotesLine();
    if (stopped) return;
    if (code !== null) useLive.setState({ lastClose: { code, at: now() } });
    if (code === LIVE_CLOSE_REPLACED) {
      // Another line of this device (or too many on the account) pushed this one out: do not fight, one more try after the full wait.
      blockedUntil = now() + LIVE_RECONNECT_MAX_MS;
      setState('retry');
      planRetry(LIVE_RECONNECT_MAX_MS, true);
      return;
    }
    setState('retry');
    if (!isVisible() || !isOnline()) return; // coming back (visibility / online) reconnects at once
    planRetry(backoffMs(useLive.getState().tries) + Math.random() * SPREAD_MS);
  };

  const send = (socket: WebSocket, data: string) => {
    try {
      socket.send(data);
    } catch {
      /* the close event follows */
    }
  };
  /** What the instant mirror sends through: false when the line is not open (or is already holding too much unsent), so the mirror drops it and Drive carries the change. */
  const sendMirrorFrame = (data: string): boolean => {
    const socket = ws;
    if (!socket || useLive.getState().state !== 'open' || (socket.bufferedAmount ?? 0) > 1_000_000) return false;
    try {
      socket.send(data);
      return true;
    } catch {
      return false;
    }
  };

  const runChanged = (part: PulsePartName) => {
    const key = runnerKey(part);
    const busy = running.get(key);
    if (busy) {
      busy.again = true;
      return;
    }
    const slot = { again: false };
    running.set(key, slot);
    void applyChanged(part)
      .catch(() => undefined)
      .finally(() => {
        running.delete(key);
        if (slot.again && !stopped) runChanged(part);
      });
  };

  const onMessage = (socket: WebSocket, data: unknown) => {
    if (socket !== ws || typeof data !== 'string') return;
    lastHeardAt = now();
    let parsed: ReturnType<typeof liveMessageSchema.safeParse>;
    try {
      parsed = liveMessageSchema.safeParse(JSON.parse(data));
    } catch {
      return; // `pong`
    }
    if (!parsed.success) return; // a message from a newer server that this app does not know
    const msg = parsed.data;
    useLive.setState({ lastMessageAt: now() });
    if (msg.type === 'hello') {
      if (helloTimer) clearTimeout(helloTimer);
      helloTimer = null;
      setState('open', { tries: 0 });
      // The pulse becomes the safety check, and looks once now (a change may have happened while the line was down).
      setPulseLiveEveryMs(msg.everyMs > 0 ? msg.everyMs : LIVE_SAFETY_EVERY_MS);
      // After a deploy every line drops and reconnects: the new line says which build it runs, so a device that is behind starts downloading at once.
      noteServerBuild(msg.build);
      askPulseNow();
      // The instant mirror may use the line now (and only if this server said it relays it).
      attachMirrorLine(sendMirrorFrame, msg.mirror === true);
      attachNotesLine(sendMirrorFrame, msg.notes === true);
      return;
    }
    if (msg.type === 'mirror') {
      // Another device's locked case copy (see mirror.ts): opened, judged and merged by the same code as a case file from Drive. Never throws.
      void receiveMirror(msg);
      return;
    }
    if (msg.type === 'notes') {
      // Another device's locked batch of change notes (see features/syncnotes/runtime.ts): applied by the rules that make devices agree. Never throws.
      void receiveNotes(msg);
      return;
    }
    if (msg.type === 'case') {
      // A removal on another device (see caseSignal.ts): applied at once, by the same rules as the Drive pass.
      void applyCaseSignal(msg).catch(() => undefined);
      return;
    }
    // The Drive notice may name the cases (and the device) it is about: each notice is handled as it comes (the engine merges what is asked for), never folded into another.
    if (msg.part === 'drive') {
      void applyChanged('drive', { ...(msg.cases ? { cases: msg.cases } : {}), ...(msg.library !== undefined ? { library: msg.library } : {}), ...(msg.from ? { from: msg.from } : {}) });
      return;
    }
    runChanged(msg.part);
  };

  async function connect(): Promise<void> {
    if (!canConnect() || ws || attempting) return;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    const mine = ++generation;
    attempting = true;
    setState('connecting', { tries: useLive.getState().tries + 1 });
    let ticket: string;
    try {
      // Every attempt takes a fresh ticket: it works once.
      const raw = await authedCall<unknown>('POST', '/me/live-ticket');
      const parsed = liveTicketResponseSchema.safeParse(raw);
      if (!parsed.success) throw new Error('live_ticket_invalid');
      ticket = parsed.data.ticket;
    } catch (e) {
      attempting = false;
      if (mine !== generation) {
        if (!stopped && !ws) wake();
        return;
      }
      if (isApiError(e) && e.status === 401) {
        halted = true;
        setState('off');
        return;
      }
      down(null, null);
      return;
    }
    attempting = false;
    if (mine !== generation) {
      // The page was hidden and shown again while the ticket was on its way (that wake-up found an attempt running and did nothing): go on now.
      if (!stopped && !ws) wake();
      return;
    }
    if (!canConnect()) {
      setState('retry'); // hidden or offline meanwhile: waking up connects
      return;
    }
    let socket: WebSocket;
    try {
      socket = new WebSocket(liveUrl(ticket));
    } catch {
      down(null, null);
      return;
    }
    ws = socket;
    lastHeardAt = now();
    helloTimer = setTimeout(() => {
      helloTimer = null;
      down(socket, LIVE_CLOSE_SILENT);
    }, LIVE_HELLO_TIMEOUT_MS);
    socket.onopen = () => {
      if (socket !== ws) return;
      const deviceId = currentDeviceId();
      if (deviceId) {
        const message: LiveClientMessage = { type: 'identify', deviceId };
        send(socket, JSON.stringify(message));
      }
      pingTimer = setInterval(() => {
        if (socket !== ws) return;
        if (now() - lastHeardAt > LIVE_PING_EVERY_MS * SILENT_PINGS) {
          down(socket, LIVE_CLOSE_SILENT);
          return;
        }
        send(socket, LIVE_PING_TEXT);
      }, LIVE_PING_EVERY_MS);
    };
    socket.onmessage = (ev) => onMessage(socket, ev.data);
    socket.onerror = () => down(socket, null);
    socket.onclose = (ev) => down(socket, typeof ev?.code === 'number' ? ev.code : null);
  }

  /** The tab is back / the internet is back / the page was restored: connect now (a pending wait is cut short; the 60 s after code 4001 is not). */
  const wake = () => {
    if (!canConnect() || ws) return;
    void connect();
  };
  const onVisibility = () => {
    if (isVisible()) wake();
  };
  const onOffline = () => {
    if (ws) down(ws, LIVE_CLOSE_SILENT);
  };
  /** The page is going away or being frozen: say goodbye properly (1000), no retry; `pageshow` / `resume` bring it back. */
  const onHide = () => {
    const socket = ws;
    generation++;
    ws = null;
    clearTimers();
    release(socket, NORMAL_CLOSE);
    setPulseLiveEveryMs(null);
    forgetLiveDriveLook();
    detachMirrorLine();
    detachNotesLine();
    if (!stopped) {
      if (socket) useLive.setState({ lastClose: { code: NORMAL_CLOSE, at: now() } });
      setState('off');
    }
  };

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', wake);
  window.addEventListener('offline', onOffline);
  window.addEventListener('pageshow', wake);
  window.addEventListener('pagehide', onHide);
  document.addEventListener('freeze', onHide);
  document.addEventListener('resume', wake);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    generation++;
    clearTimers();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', wake);
    window.removeEventListener('offline', onOffline);
    window.removeEventListener('pageshow', wake);
    window.removeEventListener('pagehide', onHide);
    document.removeEventListener('freeze', onHide);
    document.removeEventListener('resume', wake);
    release(ws, NORMAL_CLOSE);
    ws = null;
    setPulseLiveEveryMs(null);
    forgetLiveDriveLook();
    resetMirror();
    resetLive();
    if (stopCurrent === stop) stopCurrent = null;
  };
  stopCurrent = stop;

  if (isVisible() && isOnline()) void connect();
  else setState('retry');
  return stop;
}

/** Stop the line (sign-out, account switch). Safe to call when it is not running. */
export function stopLive(): void {
  stopCurrent?.();
}
