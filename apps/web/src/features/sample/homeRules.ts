/** The pure rules of the Home sample card (no screens): when it shows, and which specialty it starts with. */
import type { WelcomeBackState } from '@/features/dashboard/welcomeBack';

export interface SampleCardInput {
  /** The dentist is signed in. */
  signedIn: boolean;
  /** Cases of their own on this device (the sample is not one); null while the list loads. */
  realCases: number | null;
  /** What Home says to a dentist with no cases (the welcome-back card wins over everything here). */
  welcome: WelcomeBackState;
  /** Home cannot tell yet (the list or the server's answer is on its way). */
  waiting: boolean;
  /** The quiet line the connect card turned into after "Not now": the first-case card keeps showing then, and so does this one. */
  connectCollapsed: boolean;
  /** The account's memory: the card was closed, or a case of their own was made. `undefined` while it is read. */
  dismissed: boolean | undefined;
}

export function showSampleCard(i: SampleCardInput): boolean {
  if (!i.signedIn || i.waiting || i.realCases !== 0 || i.dismissed !== false) return false;
  return i.welcome === 'none' || (i.welcome === 'connect' && i.connectCollapsed);
}

/** Should the memory be written now: the dentist has a case of their own, so the card is never offered again, even if that case is deleted later. */
export const shouldRemember = (i: { realCases: number | null; dismissed: boolean | undefined }): boolean => (i.realCases ?? 0) > 0 && i.dismissed === false;

/**
 * The specialty the card starts with: the dentist's profile specialty (then the card is just that sample), else the one they picked on the home page before signing up,
 * else their default or last used one, with a picker so they can change it, else the first sample.
 */
export function startingSpecialty(i: { profile: string | null; defaultSpecialty: string | null; recent: readonly string[]; offered: readonly string[]; chosen?: string | null }): { id: string; fromProfile: boolean } {
  const ok = (id: string | null | undefined): id is string => !!id && i.offered.includes(id);
  if (ok(i.profile)) return { id: i.profile, fromProfile: true };
  // the specialty the dentist picked under the film on the home page before signing up comes before a default or a recent one (a new account has none)
  const other = [i.chosen, i.defaultSpecialty, ...i.recent].find(ok);
  return { id: other ?? i.offered[0] ?? 'ortho', fromProfile: false };
}
