import { decideCards, dayOf, type CardEnv, type Decision, type NotifySupport } from './cards';
import { applyDecision, parseFacts } from './inject';
import { readMemory, type PageMemory } from './memory';
import { fetchOwnerKey } from './patientApi';
import { hasSubscription, readEnv, supportOf, type PushEnv } from './patientPush';
import type { RetentionFacts } from './types';

/**
 * WHAT THE PATIENT'S PHONE LEARNS WHEN THE PAGE OPENS, before it is drawn: whether the page carries cards at all (`parseFacts`), whether the dentist's public key is available (cards that need an answer
 * work only then) and what notifications can do on this phone. All of it is bounded: a slow server or a phone that will not say never holds the page back more than {@link WAIT_MS}.
 */

export const WAIT_MS = 2500;

export interface Retention {
  facts: RetentionFacts;
  /** The dentist's account public key, or null (cards that need an answer stay away). */
  ownerKey: string | null;
  support: NotifySupport;
}

const within = <T>(p: Promise<T>, fallback: T, ms = WAIT_MS): Promise<T> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(fallback);
      },
    );
  });

/** The retention of a decrypted page, or null when it carries none. Never throws. */
export async function resolveRetention(id: string, html: string, env: PushEnv = readEnv()): Promise<Retention | null> {
  const facts = parseFacts(html);
  if (!facts) return null;
  const memory = readMemory(id);
  const [ownerKey, subscribed] = await Promise.all([within(fetchOwnerKey(id), null), facts.on.notify ? within(hasSubscription(), false) : Promise.resolve(false)]);
  return { facts, ownerKey, support: supportOf(env, subscribed && memory.push === true) };
}

export interface Prepared {
  html: string;
  decision: Decision;
}

/** The page as the patient sees it today: the cards that are due revealed, the script that reports taps added. */
export function prepare(html: string, r: Retention, id: string, now: number = Date.now(), memory: PageMemory = readMemory(id)): Prepared {
  const env: CardEnv = { now, today: dayOf(now), answers: r.ownerKey !== null, notify: r.support, memory };
  const decision = decideCards(r.facts, env);
  return { html: applyDecision(html, decision), decision };
}
