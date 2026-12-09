import { liveMessageSchema, liveMirrorSchema, liveNotesSchema, type LiveMirror } from '@casecapture/shared';
import { toBase64Url } from '@/features/share/crypto';
import { boxFor, openSealed } from '@/features/team/device';

/**
 * Test support for the instant mirror: an account's key pair (real RSA-OAEP, as the account lock makes), a device with no key, a clock the test moves, and a fake line that
 * relays like the account object does (it keeps nothing; the test reads every frame that went in and every frame that came out).
 */

export interface KeyDeps {
  lock(keyText: string): Promise<string | null>;
  unlock(box: string): Promise<string | null>;
  hasKey(): Promise<boolean>;
}

const made = new Map<number, Promise<KeyDeps>>();
/**
 * An account key pair, as `KeyDeps` (the same locking code the app uses: `boxFor` / `openSealed`). Call with Node's Web Crypto in place. The pair of a `slot` is made once
 * and kept (making an RSA pair takes a moment); another slot is another account's lock.
 */
export function makeAccountKey(slot = 0): Promise<KeyDeps> {
  let have = made.get(slot);
  if (!have) made.set(slot, (have = makeKeyPair()));
  return have;
}

async function makeKeyPair(): Promise<KeyDeps> {
  const subtle = globalThis.crypto.subtle;
  const pair = await subtle.generateKey({ name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, false, ['encrypt', 'decrypt']);
  // (the public half is exportable even when the private half is not)
  const publicKey = toBase64Url(new Uint8Array(await subtle.exportKey('spki', pair.publicKey)));
  return {
    lock: (keyText) => boxFor(publicKey, keyText),
    unlock: (box) => openSealed(pair.privateKey, box),
    hasKey: async () => true,
  };
}

/** A device that never set up the account lock. */
export const NO_KEY: KeyDeps = { lock: async () => null, unlock: async () => null, hasKey: async () => false };

/** A clock and timers the test moves by hand. */
export function makeClock(start = 1_900_000_000_000) {
  let now = start;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number): unknown => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (id: unknown): void => void timers.delete(id as number),
    /** Move time forward, running the timers that fall due (in order). */
    async advance(ms: number): Promise<void> {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].fn();
        await settle();
      }
      now = end;
    },
    set: (to: number): void => void (now = to),
    pending: (): number => timers.size,
  };
}

/** Let promises that are already on their way finish (several turns: the mirror's steps are chained). */
export async function settle(turns = 5): Promise<void> {
  for (let i = 0; i < turns; i++) await new Promise<void>((r) => (typeof setImmediate === 'function' ? setImmediate(r) : setTimeout(r, 0)));
}

export interface Member {
  id: string;
  receive(msg: LiveMirror): Promise<void>;
  /** Resolves when the device has nothing in flight. */
  idle(): Promise<void>;
}

/**
 * A fake line for one account (it relays the instant mirror and change notes). `send(memberId, frame)` is what a device's socket does: the frame is checked like the object checks it (a strict schema) and handed, unchanged,
 * to every OTHER member. `frames` holds every frame the clients sent, `relayed` every frame the line handed out. Nothing else is kept or looked at.
 */
export function makeLine() {
  const members: Member[] = [];
  const frames: string[] = [];
  const relayed: string[] = [];
  const open = new Set<string>();
  const inflight: Promise<void>[] = [];
  return {
    frames,
    relayed,
    join(m: Member): void {
      members.push(m);
      open.add(m.id);
    },
    /** A device's line goes down or comes back. */
    setOpen(id: string, on: boolean): void {
      if (on) open.add(id);
      else open.delete(id);
    },
    /** Messages to this member are lost while true (a line that dropped them). */
    lose: false,
    /** Hold the relayed messages instead of delivering them, to deliver later in any order. */
    held: null as { to: Member; msg: LiveMirror }[] | null,
    send(from: string, frame: string): boolean {
      if (!open.has(from)) return false;
      frames.push(frame);
      const raw = JSON.parse(frame) as { type?: string };
      const parsed = raw.type === 'notes' ? liveNotesSchema.safeParse(raw) : liveMirrorSchema.safeParse(raw);
      if (!parsed.success) return true; // dropped without a word, like the object does
      const text = JSON.stringify(parsed.data);
      for (const m of members) {
        if (m.id === from || !open.has(m.id)) continue;
        relayed.push(text);
        if (this.lose) continue;
        // (a change-notes message is relayed the same way; the receiving side of those tests reads it as what it is)
        const msg = liveMessageSchema.parse(JSON.parse(text)) as LiveMirror;
        if (this.held) this.held.push({ to: m, msg });
        else inflight.push(m.receive(msg));
      }
      return true;
    },
    /** Deliver messages that were held. */
    async release(order?: (i: number) => number): Promise<void> {
      const list = this.held ?? [];
      this.held = null;
      const sorted = order ? list.map((x, i) => ({ x, k: order(i) })).sort((a, b) => a.k - b.k).map((y) => y.x) : list;
      for (const h of sorted) inflight.push(h.to.receive(h.msg));
      await this.idle();
    },
    /** Wait until every device has finished what it was doing and the line has handed out everything (a few rounds: a delivery can make the receiver send). */
    async idle(): Promise<void> {
      for (let round = 0; round < 12; round++) {
        const seen = `${frames.length}|${relayed.length}`;
        await Promise.all(members.map((m) => m.idle()));
        await Promise.all(inflight.splice(0));
        await settle(3);
        if (`${frames.length}|${relayed.length}` === seen && inflight.length === 0) return;
      }
    },
  };
}
