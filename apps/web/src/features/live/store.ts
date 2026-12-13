import { create } from 'zustand';

/**
 * Where the live line stands, for the sync panel and the Sync details screen (and nothing else).
 *  - off: not running (signed out, or the page was hidden for good)
 *  - connecting: a ticket was asked for or the socket is opening, no `hello` yet
 *  - open: the server said `hello`; changes arrive at once
 *  - retry: it was down; the next try is planned (back-off)
 */
export type LiveState = 'off' | 'connecting' | 'open' | 'retry';

export interface LiveStore {
  state: LiveState;
  /** When the line entered this state (ms). */
  since: number | null;
  /** The last `hello` or `changed` from the server (ms). */
  lastMessageAt: number | null;
  /** Attempts made since the last `hello` (0 while open). */
  tries: number;
  lastClose?: { code: number; at: number };
}

export const initialLive = (): LiveStore => ({ state: 'off', since: null, lastMessageAt: null, tries: 0 });

export const useLive = create<LiveStore>(() => initialLive());

export const resetLive = (): void => useLive.setState(initialLive(), true);
