/**
 * Tabs of the same browser tell each other what changed, so a dentist who has the app open twice on one computer sees the same thing in
 * both without reloading. One `BroadcastChannel('cc-account')` per signed-in dentist; where the browser has none, everything here is a no-op
 * (the pulse still brings the change within seconds, only through the server).
 *
 * A message only says WHAT changed, never the value: the tab that receives it reads the new value from the shared place itself (the
 * on-device database or local storage). It is also the reason a receiving tab never sends the change on to the server again.
 *
 * This file imports nothing from the app, so any store can post a message without creating an import cycle.
 */

export type AccountMessageType = 'settings' | 'theme' | 'lang' | 'library';
export interface AccountMessage {
  t: AccountMessageType;
  userId: string;
}
export type AccountHandlers = Partial<Record<AccountMessageType, () => void | Promise<void>>>;

export const ACCOUNT_CHANNEL = 'cc-account';

interface Live {
  userId: string;
  channel: BroadcastChannel;
}
let live: Live | null = null;

const isMessage = (d: unknown): d is AccountMessage => {
  if (!d || typeof d !== 'object') return false;
  const m = d as Record<string, unknown>;
  return (m.t === 'settings' || m.t === 'theme' || m.t === 'lang' || m.t === 'library') && typeof m.userId === 'string';
};

/** Tell the other tabs of this dentist that something changed. Safe to call at any time: does nothing before `startCrossTab` or without BroadcastChannel. */
export function postAccount(t: AccountMessageType): void {
  if (!live) return;
  try {
    live.channel.postMessage({ t, userId: live.userId } satisfies AccountMessage);
  } catch {
    /* a closed channel: nothing to tell */
  }
}

function stopLive() {
  if (!live) return;
  const { channel } = live;
  live = null;
  channel.onmessage = null;
  try {
    channel.close();
  } catch {
    /* already closed */
  }
}

/**
 * Listen for the other tabs of this dentist. A message from another account on the same browser is ignored. Returns the stop function.
 * A handler that throws never stops the others.
 */
export function startCrossTab(userId: string, handlers: AccountHandlers): () => void {
  stopLive();
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(ACCOUNT_CHANNEL);
  } catch {
    return () => undefined;
  }
  const mine: Live = { userId, channel };
  live = mine;
  channel.onmessage = (ev: MessageEvent) => {
    const m: unknown = ev.data;
    if (!isMessage(m) || m.userId !== userId) return;
    const run = handlers[m.t];
    if (!run) return;
    const warn = (e: unknown) => console.warn('Could not follow a change from another tab', e instanceof Error ? e.message : e);
    try {
      void Promise.resolve(run()).catch(warn);
    } catch (e) {
      warn(e);
    }
  };
  return () => {
    if (live === mine) stopLive();
  };
}
