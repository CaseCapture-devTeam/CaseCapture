import { weekDay } from '@/features/engagement/weekStreak';
import type { LevelModel } from './heroModel';
import type { HeroWork } from './heroWork';

/**
 * The "smart line" of the Home box: ONE short line with ONE nudge, picked from what this device already knows (no network call,
 * so it works offline). Pure: no React, no wording; the component turns `textKey` + `params` into words.
 *
 * The owner allowed only two kinds of nudge: rewards and streak, and the next step in the dentist's own work. It never carries a
 * renew or recharge reminder, nor money-saving advice (those stay on the rows and notices of the box).
 *
 * First match wins (the invite numbers are the one thing that comes from the network; see `inviteLoading`):
 *  1. a medal was reached since the last visit            (needs celebrations)
 *  2. 3 cases or fewer to the next level                  (needs levels)
 *  3. a streak of 2+ weeks in danger, in its last 3 days  (needs celebrations)
 *  4. no case on this device yet                          -> "Start"
 *  5. an unfinished case                                  -> "Continue"
 *  6. invite a colleague, at most one day in eight        (needs referrals)
 *  7. otherwise: progress to the next level, else the streak, else "Ready when you are."
 * A new gift keeps its own glowing row in the rewards box and is never repeated here.
 */

/**
 * Whether the Home box shows the smart line. Hidden at the owner's request, 2026-10-03: the box is simpler and calmer without it.
 * Everything else (`pickSmartLine`, `useSmartLine`, `SmartLineRow` and their tests) is kept: set this to `true` to bring it back.
 * While it is `false` nothing is worked out: the line is not mounted, so it waits for nothing and stamps nothing on the device.
 */
export const SHOW_SMART_LINE = false;

export type SmartLineId = 'medal' | 'almost' | 'streak-keep' | 'first-case' | 'continue' | 'invite' | 'level' | 'streak' | 'ready';

export type SmartAction =
  | { kind: 'new-case'; labelKey: string }
  | { kind: 'open-case'; caseId: string; labelKey: string }
  | { kind: 'invite'; labelKey: string };

export interface SmartLine {
  id: SmartLineId;
  /** The translation key of the sentence. */
  textKey: string;
  /**
   * Its values. `giftCases` is the free cases a level gift is worth: the component turns it into "+2 free cases" for the
   * `{{gift}}` of the `...Gift` sentences. `patient` is shown on this device only; it is never logged, tracked or sent.
   */
  params: { count?: number; name?: string; giftCases?: number; patient?: string };
  /** At most one small button at the end of the line. */
  action?: SmartAction;
}

export interface SmartLineInput {
  /** False while something the line needs (the device notes, the cases list) is still loading: there is no line yet. */
  ready: boolean;
  now: number;
  /** The owner's switches (`engagement` in the app config). */
  switches: { celebrations: boolean; levels: boolean; referrals: boolean };
  level: LevelModel | null;
  streak: { weeks: number; doneThisWeek: boolean } | null;
  /**
   * The medal reached since the last visit, or null. `useRewards` reports it for only about 4 seconds (then it counts as seen), so
   * the hook that feeds this function keeps the first one it saw for as long as the page is open; the line therefore does not
   * change under the dentist's eyes while they read it. It is gone on the next visit.
   */
  newMedal: number | null;
  /** The cases on this device; null when the page does not tell (no rule 4 and 5 then). */
  work: HeroWork | null;
  /** The invite programme as this dentist sees it; null when not known. `visible` = loaded and switched on for them. */
  invite: { visible: boolean; inviterCredits: number; inviteeCredits: number } | null;
  /**
   * The invite numbers are still on their way (the one network request behind the line). On a day the invite could be shown, the
   * line is not picked past rule 5 until they are in: whatever it said instead, it would be swapped for the invite a moment later
   * (and on a phone the box would grow with it). Rules 1 to 5 do not depend on the invite and never wait; neither does a quiet day
   * nor a switched-off programme. The caller stops waiting for an answer that never comes (see `useSmartLine`).
   */
  inviteLoading: boolean;
  /** The day (local "YYYY-MM-DD") the invite nudge was first shown; null = never. */
  inviteShownDay: string | null;
}

/**
 * Not in a backup (the `hero.` prefix) but synced with the account (`features/prefs/flags.ts`): the day the invite nudge was first shown, "2026-10-02".
 * The exact rule (see `inviteNudgeDue`): stamped with day D when it is first shown; it keeps showing the whole of day D; it stays
 * quiet on D+1 to D+7; it may show again on D+8 (and is stamped again). A stamp from the future, or one that cannot be read, never
 * silences it.
 */
export const INVITE_NUDGE_KEY = 'hero.inviteNudge';
/** After the day it was shown, the invite nudge stays quiet for this many days. */
export const INVITE_QUIET_DAYS = 7;
/**
 * The longest patient name (in characters, after trimming) the "Continue {{patient}}'s case." sentence carries. Measured at 320px
 * (13px text, beside the icon and the Continue button): names of up to 27 characters made of ordinary words wrapped to two lines,
 * 28 and more to three (Arabic is narrower and stayed on one line at 29). 24 leaves room for wider words. A longer name is the one
 * input that could make the sentence three or more lines, so it falls back to the sentence without a name; the case's full name
 * is on the "continue where you left off" card.
 */
export const MAX_PATIENT_NAME = 24;
/** A streak is "in danger" in the last this many days of the week (Wednesday to Friday; the week starts on Saturday). */
export const STREAK_DANGER_DAYS = 3;

const pad = (n: number) => String(n).padStart(2, '0');
/** The local calendar day of `ms`, "2026-10-02". */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Whole calendar days from `a` to `b` (both "YYYY-MM-DD"); null when either is not one. Calendar maths, so daylight saving is no problem. */
function daysBetween(a: string, b: string): number | null {
  const x = DAY_KEY.exec(a);
  const y = DAY_KEY.exec(b);
  if (!x || !y) return null;
  return Math.round((Date.UTC(+y[1]!, +y[2]! - 1, +y[3]!) - Date.UTC(+x[1]!, +x[2]! - 1, +x[3]!)) / 86_400_000);
}

/**
 * Is the invite nudge due? The rule: it is stamped with the day it is first shown and keeps showing for that whole day; then it
 * stays quiet for the next 7 days (D+1 to D+7) and may show again from D+8, when it is stamped again. A stamp from the future (the
 * device clock was set back) or one that cannot be read does not silence it.
 */
export function inviteNudgeDue(shownDay: string | null, now: number): boolean {
  if (!shownDay) return true;
  const gap = daysBetween(shownDay, dayKey(now));
  if (gap === null) return true;
  return gap <= 0 || gap > INVITE_QUIET_DAYS;
}

/** The last days of the week, when a streak that has no export yet this week is worth a nudge: Wednesday, Thursday and Friday. */
export function inStreakDangerDays(now: number): boolean {
  return weekDay(now) >= 7 - STREAK_DANGER_DAYS;
}

const toLevel = (level: LevelModel, id: 'almost' | 'level'): SmartLine => {
  const next = level.next!;
  return {
    id,
    textKey: next.giftCredits > 0 ? 'hero.smart.toLevelGift' : 'hero.smart.toLevel',
    params: { count: next.remaining, name: next.name, giftCases: next.giftCredits > 0 ? next.giftCredits : undefined },
  };
};

export function pickSmartLine(input: SmartLineInput): SmartLine | null {
  if (!input.ready) return null;
  const { switches, level, streak, work, invite } = input;
  const celebrations = switches.celebrations;
  const levels = switches.levels && !!level && !!level.next;

  // 1. A medal reached since the last visit.
  if (celebrations && input.newMedal !== null && input.newMedal > 0) return { id: 'medal', textKey: 'hero.smart.medal', params: { count: input.newMedal } };

  // 2. Almost at the next level.
  if (levels && level!.almost) return toLevel(level!, 'almost');

  // 3. A streak of two weeks or more with no export yet this week, in the last days of the week.
  if (celebrations && streak && streak.weeks >= 2 && !streak.doneThisWeek && inStreakDangerDays(input.now)) {
    return { id: 'streak-keep', textKey: 'hero.smart.streakKeep', params: { count: streak.weeks } };
  }

  // 4. No case on this device yet.
  if (work && work.count === 0) return { id: 'first-case', textKey: 'hero.smart.firstCase', params: {}, action: { kind: 'new-case', labelKey: 'hero.smart.start' } };

  // 5. An unfinished case: pick it up again. The name is shown on this device only. A name that is blank, or too long for the
  // sentence to stay within two lines on a small phone, gives "Continue your last case." (the full name is on the card below).
  if (work?.resume) {
    const trimmed = work.resume.patient.trim();
    const patient = [...trimmed].length <= MAX_PATIENT_NAME ? trimmed : '';
    return {
      id: 'continue',
      textKey: patient ? 'hero.smart.continue' : 'hero.smart.continueNoName',
      params: patient ? { patient } : {},
      action: { kind: 'open-case', caseId: work.resume.id, labelKey: 'hero.smart.continueAction' },
    };
  }

  // 6. Invite a colleague: only when there is something in it for the dentist, and not more than one day in eight.
  if (switches.referrals && inviteNudgeDue(input.inviteShownDay, input.now)) {
    // Its numbers are not here yet: no line rather than one that is swapped a moment later.
    if (input.inviteLoading) return null;
    if (invite?.visible && invite.inviterCredits > 0) {
      return {
        id: 'invite',
        textKey: invite.inviteeCredits === invite.inviterCredits ? 'hero.smart.inviteBoth' : 'hero.smart.inviteYou',
        params: { count: invite.inviterCredits },
        action: { kind: 'invite', labelKey: 'hero.smart.inviteAction' },
      };
    }
  }

  // 7. The default: how far to the next level, else the streak, else a friendly line.
  if (levels) return toLevel(level!, 'level');
  if (celebrations && streak && streak.weeks > 0) return { id: 'streak', textKey: 'hero.streak', params: { count: streak.weeks } };
  return { id: 'ready', textKey: 'hero.smart.ready', params: {} };
}
