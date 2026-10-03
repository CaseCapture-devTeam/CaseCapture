// @vitest-environment node
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en';
import ar from '@/i18n/ar';
import type { LevelModel } from './heroModel';
import type { HeroWork } from './heroWork';
import { dayKey, inStreakDangerDays, inviteNudgeDue, INVITE_QUIET_DAYS, MAX_PATIENT_NAME, pickSmartLine, type SmartLine, type SmartLineInput } from './smartLine';

/** A local date and time (week days and "today" live in the device's own time). */
const at = (d: number, h = 12) => new Date(2026, 9, d, h).getTime();
// 2026-10-03 is a Saturday: Sat 3 ... Tue 6 are the first days of the week, Wed 7, Thu 8 and Fri 9 are the last three.
const SAT = 3;
const SUN = 4;
const MON = 5;
const TUE = 6;
const WED = 7;
const THU = 8;
const FRI = 9;

const level = (over: Partial<LevelModel> = {}): LevelModel => ({
  id: 'bronze',
  name: 'Bronze',
  cases: 8,
  next: { name: 'Silver', remaining: 17, giftCredits: 2, minCases: 25 },
  pct: 32,
  almost: false,
  ...over,
});
const FAR = level();
const ALMOST = level({ cases: 23, next: { name: 'Silver', remaining: 2, giftCredits: 2, minCases: 25 }, almost: true });
const work = (over: Partial<HeroWork> = {}): HeroWork => ({ count: 4, resume: null, ...over });
const INVITE = { visible: true, inviterCredits: 2, inviteeCredits: 0 };

/** A quiet Home: nothing special, every switch on, a Tuesday. Each test changes only what it is about. */
function input(over: Partial<SmartLineInput> = {}): SmartLineInput {
  return {
    ready: true,
    now: at(TUE),
    switches: { celebrations: true, levels: true, referrals: true },
    level: null,
    streak: null,
    newMedal: null,
    work: work(),
    invite: null,
    inviteLoading: false,
    inviteShownDay: null,
    ...over,
  };
}
const pick = (over: Partial<SmartLineInput> = {}) => pickSmartLine(input(over));
const id = (over: Partial<SmartLineInput> = {}) => pick(over)?.id ?? null;

describe('the rules, one by one', () => {
  it('1. a medal reached since the last visit: "New medal: 25 cases documented.", no button', () => {
    expect(pick({ newMedal: 25 })).toEqual({ id: 'medal', textKey: 'hero.smart.medal', params: { count: 25 } });
  });

  it('2. three cases or fewer to the next level: the gift clause is there, and dropped when the gift is 0', () => {
    expect(pick({ level: ALMOST })).toEqual({ id: 'almost', textKey: 'hero.smart.toLevelGift', params: { count: 2, name: 'Silver', giftCases: 2 } });
    const noGift = level({ almost: true, next: { name: 'Silver', remaining: 3, giftCredits: 0, minCases: 25 } });
    expect(pick({ level: noGift })).toEqual({ id: 'almost', textKey: 'hero.smart.toLevel', params: { count: 3, name: 'Silver', giftCases: undefined } });
    expect(pick({ level: noGift })!.params.giftCases).toBeUndefined();
  });

  it('3. a streak of 2+ weeks without an export this week, in the last three days of the week', () => {
    const streak = { weeks: 3, doneThisWeek: false };
    expect(pick({ streak, now: at(THU) })).toEqual({ id: 'streak-keep', textKey: 'hero.smart.streakKeep', params: { count: 3 } });
  });

  it('4. no case on this device yet: "Start" opens the New case dialog', () => {
    expect(pick({ work: work({ count: 0 }) })).toEqual({ id: 'first-case', textKey: 'hero.smart.firstCase', params: {}, action: { kind: 'new-case', labelKey: 'hero.smart.start' } });
  });

  it('5. an unfinished case: "Continue Moaz\'s case." with a Continue button that names the case', () => {
    expect(pick({ work: work({ resume: { id: 'abc123', patient: 'Moaz' } }) })).toEqual({
      id: 'continue',
      textKey: 'hero.smart.continue',
      params: { patient: 'Moaz' },
      action: { kind: 'open-case', caseId: 'abc123', labelKey: 'hero.smart.continueAction' },
    });
  });

  it('6. invite a colleague: an Invite button, "you both" when the colleague gets the same, else "you"', () => {
    expect(pick({ invite: { visible: true, inviterCredits: 2, inviteeCredits: 2 } })).toEqual({
      id: 'invite',
      textKey: 'hero.smart.inviteBoth',
      params: { count: 2 },
      action: { kind: 'invite', labelKey: 'hero.smart.inviteAction' },
    });
    expect(pick({ invite: INVITE })).toMatchObject({ id: 'invite', textKey: 'hero.smart.inviteYou', params: { count: 2 } });
  });

  it('7. the default: progress to the next level, else the streak, else "Ready when you are."', () => {
    expect(pick({ level: FAR })).toEqual({ id: 'level', textKey: 'hero.smart.toLevelGift', params: { count: 17, name: 'Silver', giftCases: 2 } });
    expect(pick({ streak: { weeks: 3, doneThisWeek: true } })).toEqual({ id: 'streak', textKey: 'hero.streak', params: { count: 3 } });
    expect(pick()).toEqual({ id: 'ready', textKey: 'hero.smart.ready', params: {} });
  });

  it('the top level has no next level: it falls through to the streak, then the friendly line', () => {
    const top = level({ next: null, almost: false });
    expect(id({ level: top })).toBe('ready');
    expect(id({ level: top, streak: { weeks: 2, doneThisWeek: true } })).toBe('streak');
  });

  it('nothing at all until what the line needs has loaded', () => {
    expect(pick({ ready: false, newMedal: 25, level: ALMOST, work: work({ count: 0 }) })).toBeNull();
  });
});

describe('priority: the first match wins', () => {
  const all: SmartLineInput = input({
    newMedal: 25,
    level: ALMOST,
    streak: { weeks: 3, doneThisWeek: false },
    now: at(THU),
    work: work({ resume: { id: 'abc', patient: 'Moaz' } }),
    invite: INVITE,
  });
  it('each earlier rule beats every later one', () => {
    expect(pickSmartLine(all)!.id).toBe('medal');
    const noMedal = { ...all, newMedal: null };
    expect(pickSmartLine(noMedal)!.id).toBe('almost');
    const noAlmost = { ...noMedal, level: FAR };
    expect(pickSmartLine(noAlmost)!.id).toBe('streak-keep');
    const noStreakDanger = { ...noAlmost, now: at(TUE) };
    expect(pickSmartLine(noStreakDanger)!.id).toBe('continue');
    const noResume = { ...noStreakDanger, work: work() };
    expect(pickSmartLine(noResume)!.id).toBe('invite');
    const noInvite = { ...noResume, invite: null };
    expect(pickSmartLine(noInvite)!.id).toBe('level');
  });

  it('"no case yet" comes before "continue" and before the invite', () => {
    expect(pickSmartLine({ ...all, newMedal: null, level: null, streak: null, work: work({ count: 0, resume: { id: 'x', patient: 'p' } }) })!.id).toBe('first-case');
  });

  it('the streak reminder is not a reminder when the streak is gone, short, or already kept this week', () => {
    const base = { now: at(THU) };
    expect(id({ ...base, streak: { weeks: 1, doneThisWeek: false } })).toBe('streak'); // a reminder needs 2+ weeks: one week is just the plain line
    expect(id({ ...base, streak: { weeks: 0, doneThisWeek: false } })).toBe('ready');
    expect(id({ ...base, streak: { weeks: 3, doneThisWeek: true } })).toBe('streak'); // already exported this week
    expect(id({ ...base, streak: { weeks: 2, doneThisWeek: false } })).toBe('streak-keep');
  });
});

describe('the owner switches', () => {
  it('celebrations off: no medal line, no streak reminder, no streak default (the level and the rest stay)', () => {
    const sw = { celebrations: false, levels: true, referrals: true };
    expect(id({ switches: sw, newMedal: 25 })).toBe('ready');
    expect(id({ switches: sw, streak: { weeks: 3, doneThisWeek: false }, now: at(THU) })).toBe('ready');
    expect(id({ switches: sw, streak: { weeks: 3, doneThisWeek: true } })).toBe('ready');
    expect(id({ switches: sw, level: FAR })).toBe('level');
    expect(id({ switches: sw, level: ALMOST })).toBe('almost');
  });

  it('levels off: no "almost there" and no level default (the medal and the streak stay)', () => {
    const sw = { celebrations: true, levels: false, referrals: true };
    expect(id({ switches: sw, level: ALMOST })).toBe('ready');
    expect(id({ switches: sw, level: FAR })).toBe('ready');
    expect(id({ switches: sw, level: FAR, streak: { weeks: 2, doneThisWeek: true } })).toBe('streak');
    expect(id({ switches: sw, newMedal: 10, level: ALMOST })).toBe('medal');
  });

  it('invites off in the owner settings, or not visible to this dentist: no invite line', () => {
    expect(id({ switches: { celebrations: true, levels: true, referrals: false }, invite: INVITE })).toBe('ready');
    expect(id({ invite: { ...INVITE, visible: false } })).toBe('ready');
    expect(id({ invite: null })).toBe('ready');
  });

  it('nothing in it for the inviter (0 cases): no invite line, never "get 0 free cases"', () => {
    expect(id({ invite: { visible: true, inviterCredits: 0, inviteeCredits: 3 } })).toBe('ready');
  });

  it('the dentist\'s own work is not an owner switch: "Start" and "Continue" show with everything off', () => {
    const off = { celebrations: false, levels: false, referrals: false };
    expect(id({ switches: off, work: work({ count: 0 }) })).toBe('first-case');
    expect(id({ switches: off, work: work({ resume: { id: 'a', patient: 'p' } }) })).toBe('continue');
  });
});

describe('the invite numbers come from the network: the line waits for them only when they could matter', () => {
  const loading = { inviteLoading: true };

  it('on a day the nudge is due, no sentence is picked past the dentist\'s own work until the numbers are in (so it cannot swap later)', () => {
    expect(pick({ ...loading, level: FAR })).toBeNull();
    expect(pick({ ...loading, streak: { weeks: 3, doneThisWeek: true } })).toBeNull();
    expect(pick({ ...loading })).toBeNull();
    // Once they are in, the very same situation gives the invite line.
    expect(id({ level: FAR, invite: INVITE })).toBe('invite');
  });

  it('rules 1 to 5 never wait: none of them depends on the invite', () => {
    expect(id({ ...loading, newMedal: 25 })).toBe('medal');
    expect(id({ ...loading, level: ALMOST })).toBe('almost');
    expect(id({ ...loading, streak: { weeks: 3, doneThisWeek: false }, now: at(THU) })).toBe('streak-keep');
    expect(id({ ...loading, work: work({ count: 0 }) })).toBe('first-case');
    expect(id({ ...loading, work: work({ resume: { id: 'a', patient: 'Moaz' } }) })).toBe('continue');
  });

  it('a quiet day does not wait: the invite could not be shown today whatever the numbers say', () => {
    expect(id({ ...loading, inviteShownDay: dayKey(at(TUE - 3)), level: FAR })).toBe('level');
    expect(id({ ...loading, inviteShownDay: dayKey(at(TUE - 3)) })).toBe('ready');
    // The day it was stamped it keeps showing, so that day it still waits for the numbers.
    expect(pick({ ...loading, inviteShownDay: dayKey(at(TUE)) })).toBeNull();
  });

  it('invites switched off by the owner do not wait', () => {
    expect(id({ ...loading, switches: { celebrations: true, levels: true, referrals: false }, level: FAR })).toBe('level');
  });
});

describe('weeks start on Saturday: the last three days are Wednesday, Thursday and Friday', () => {
  const streak = { weeks: 3, doneThisWeek: false };
  // Outside the last three days the reminder stays quiet and the plain streak line ("3 weeks in a row") shows instead.
  it.each([
    ['Saturday', SAT, 'streak'],
    ['Sunday', SUN, 'streak'],
    ['Monday', MON, 'streak'],
    ['Tuesday', TUE, 'streak'],
    ['Wednesday', WED, 'streak-keep'],
    ['Thursday', THU, 'streak-keep'],
    ['Friday', FRI, 'streak-keep'],
  ] as const)('%s', (_name, day, expected) => {
    expect(id({ streak, now: at(day) })).toBe(expected);
  });

  it('the very start of Wednesday counts, the very end of Tuesday does not', () => {
    expect(inStreakDangerDays(new Date(2026, 9, 7, 0, 0, 0).getTime())).toBe(true);
    expect(inStreakDangerDays(new Date(2026, 9, 6, 23, 59, 59).getTime())).toBe(false);
    expect(inStreakDangerDays(new Date(2026, 9, 9, 23, 59, 59).getTime())).toBe(true);
    expect(inStreakDangerDays(new Date(2026, 9, 10, 0, 0, 0).getTime())).toBe(false); // the next Saturday
  });
});

describe('"Continue" and the patient name (shown on this device only)', () => {
  const resume = (patient: string) => work({ resume: { id: 'c1', patient } });
  it('an empty or blank name falls back to "Continue your last case."', () => {
    for (const p of ['', '   ', '\n\t ']) {
      const line = pick({ work: resume(p) })!;
      expect(line.textKey).toBe('hero.smart.continueNoName');
      expect(line.params).toEqual({});
      expect(JSON.stringify(line)).not.toContain('patient');
    }
  });
  it('the name is trimmed and passed on as is', () => {
    expect(pick({ work: resume('  Moaz Abd El Fattah  ') })!.params).toEqual({ patient: 'Moaz Abd El Fattah' });
    expect(pick({ work: resume('معاذ <b>x</b>') })!.params).toEqual({ patient: 'معاذ <b>x</b>' });
  });
  it('a name too long for two lines on a small phone is left out: "Continue your last case." (the line, not the name, is what must stay short)', () => {
    const exactly = 'M'.repeat(MAX_PATIENT_NAME);
    expect(pick({ work: resume(exactly) })!.params).toEqual({ patient: exactly });
    expect(pick({ work: resume(`  ${exactly}  `) })!.params).toEqual({ patient: exactly }); // the spaces around it do not count
    for (const long of [`${exactly}x`, 'Mohamed Abdelrahman El-Sayed Ibrahim Hassan', 'محمد عبد الرحمن السيد إبراهيم حسن المهدي']) {
      const line = pick({ work: resume(long) })!;
      expect(line.id).toBe('continue');
      expect(line.textKey).toBe('hero.smart.continueNoName');
      expect(line.params).toEqual({});
      expect(line.action).toEqual({ kind: 'open-case', caseId: 'c1', labelKey: 'hero.smart.continueAction' }); // still takes them to the case
    }
    // Characters, not code units: 30 emoji-class characters are 30, even though each takes two units.
    expect(pick({ work: resume('😀'.repeat(MAX_PATIENT_NAME)) })!.params).toEqual({ patient: '😀'.repeat(MAX_PATIENT_NAME) });
  });
  it('without a case to continue (null resume), there is no Continue line', () => {
    expect(id({ work: work({ resume: null }) })).toBe('ready');
  });
  it('a page that does not tell what the cases are (work null) gets neither "Start" nor "Continue"', () => {
    expect(id({ work: null })).toBe('ready');
  });
});

describe('the invite nudge: once a week at most', () => {
  const D = (n: number) => dayKey(at(n));
  it('the exact rule: due when never shown; the whole of day D; quiet on D+1 to D+7; due again on D+8', () => {
    expect(INVITE_QUIET_DAYS).toBe(7);
    const shown = '2026-10-01';
    const on = (y: number, m: number, d: number) => inviteNudgeDue(shown, new Date(y, m - 1, d, 12).getTime());
    expect(inviteNudgeDue(null, at(TUE))).toBe(true);
    expect(on(2026, 10, 1)).toBe(true); // D: the day it was first shown keeps showing it
    for (const d of [2, 3, 4, 5, 6, 7, 8]) expect(on(2026, 10, d), `D+${d - 1}`).toBe(false); // D+1 ... D+7
    expect(on(2026, 10, 9)).toBe(true); // D+8
    expect(on(2026, 10, 30)).toBe(true);
  });

  it('crosses a month end and a year end', () => {
    expect(inviteNudgeDue('2026-09-28', new Date(2026, 9, 5, 12).getTime())).toBe(false); // D+7
    expect(inviteNudgeDue('2026-09-28', new Date(2026, 9, 6, 12).getTime())).toBe(true); // D+8
    expect(inviteNudgeDue('2026-12-28', new Date(2027, 0, 4, 12).getTime())).toBe(false);
    expect(inviteNudgeDue('2026-12-28', new Date(2027, 0, 5, 12).getTime())).toBe(true);
  });

  it('is calendar days, not 24-hour blocks (the evening of D+7 is still quiet, the first minute of D+8 is not)', () => {
    expect(inviteNudgeDue('2026-10-01', new Date(2026, 9, 8, 23, 59).getTime())).toBe(false);
    expect(inviteNudgeDue('2026-10-01', new Date(2026, 9, 9, 0, 1).getTime())).toBe(true);
  });

  it('a stamp from the future (the clock was set back) or one that cannot be read never silences it', () => {
    expect(inviteNudgeDue('2027-01-01', at(TUE))).toBe(true);
    for (const junk of ['yesterday', '', '2026-1-1', '2026/10/01', '20261001']) expect(inviteNudgeDue(junk, at(TUE)), junk).toBe(true);
  });

  it('inside the line: shown the day it is stamped, silent for a week, back on the 8th day', () => {
    const inv = { invite: INVITE };
    expect(id({ ...inv, inviteShownDay: D(TUE), now: at(TUE, 18) })).toBe('invite');
    expect(id({ ...inv, inviteShownDay: D(TUE), now: at(TUE + 1) })).toBe('ready');
    expect(id({ ...inv, inviteShownDay: D(TUE), now: at(TUE + 7) })).toBe('ready');
    expect(id({ ...inv, inviteShownDay: D(TUE), now: at(TUE + 8) })).toBe('invite');
  });

  it('dayKey is the local calendar day', () => {
    expect(dayKey(new Date(2026, 9, 2, 0, 5).getTime())).toBe('2026-10-02');
    expect(dayKey(new Date(2026, 9, 2, 23, 55).getTime())).toBe('2026-10-02');
    expect(dayKey(new Date(2026, 0, 9, 12).getTime())).toBe('2026-01-09');
  });
});

describe('what the line may and may not say', () => {
  /** Walk many situations and collect every line the function can produce. */
  function everyLine(): SmartLine[] {
    const lines: SmartLine[] = [];
    const levels = [null, FAR, ALMOST, level({ next: null }), level({ almost: true, next: { name: 'Gold', remaining: 1, giftCredits: 0, minCases: 100 } })];
    const streaks = [null, { weeks: 3, doneThisWeek: false }, { weeks: 3, doneThisWeek: true }, { weeks: 1, doneThisWeek: false }];
    const works: (HeroWork | null)[] = [null, work(), work({ count: 0 }), work({ resume: { id: 'a', patient: 'Moaz' } }), work({ resume: { id: 'a', patient: '' } })];
    const invites = [null, INVITE, { visible: true, inviterCredits: 3, inviteeCredits: 3 }, { visible: false, inviterCredits: 2, inviteeCredits: 2 }];
    for (const celebrations of [true, false])
      for (const lv of [true, false])
        for (const referrals of [true, false])
          for (const l of levels)
            for (const s of streaks)
              for (const w of works)
                for (const invite of invites)
                  for (const newMedal of [null, 1, 10, 25, 100])
                    for (const day of [TUE, THU]) {
                      const line = pick({ switches: { celebrations, levels: lv, referrals }, level: l, streak: s, work: w, invite, newMedal, now: at(day) });
                      if (line) lines.push(line);
                    }
    return lines;
  }

  it('never a renew, recharge, plan or money-saving line, and never a plan or credit number', () => {
    const lines = everyLine();
    expect(lines.length).toBeGreaterThan(1000);
    for (const line of lines) {
      const keys = [line.textKey, line.action?.labelKey ?? ''].join(' ');
      expect(keys).not.toMatch(/renew|recharge|plan|credit|price|save|saving|money|pay/i);
    }
    expect(new Set(lines.map((l) => l.id))).toEqual(new Set(['medal', 'almost', 'streak-keep', 'first-case', 'continue', 'invite', 'level', 'streak', 'ready']));
  });

  it('every sentence and button label it can produce exists in English and Arabic', () => {
    const lookup = (dict: unknown, key: string): boolean => {
      let node = dict as Record<string, unknown> | undefined;
      const parts = key.split('.');
      for (const [i, p] of parts.entries()) {
        if (!node || typeof node !== 'object') return false;
        if (i === parts.length - 1) return p in node || `${p}_other` in node || `${p}_one` in node;
        node = node[p] as Record<string, unknown>;
      }
      return false;
    };
    const keys = new Set<string>();
    for (const line of everyLine()) {
      keys.add(line.textKey);
      if (line.action) keys.add(line.action.labelKey);
    }
    for (const key of keys) {
      expect(lookup(en, key), `en ${key}`).toBe(true);
      expect(lookup(ar, key), `ar ${key}`).toBe(true);
    }
  });

  it('the words themselves stay clear of renew, recharge and money (English and Arabic)', () => {
    const smart = (en as unknown as { hero: { smart: Record<string, string> } }).hero.smart;
    for (const [key, text] of Object.entries(smart)) expect(text, key).not.toMatch(/renew|recharge|price|save|EGP|discount|plan\b/i);
    const smartAr = (ar as unknown as { hero: { smart: Record<string, string> } }).hero.smart;
    for (const [key, text] of Object.entries(smartAr)) expect(text, key).not.toMatch(/جدّد|اشحن|وفّر|خصم|باقة|جنيه/);
  });

  it('the streak reminder names Friday as the last day to export, in all six Arabic forms (it shows on Friday too, and Friday still counts)', () => {
    const smartAr = (ar as unknown as { hero: { smart: Record<string, string> } }).hero.smart;
    const forms = Object.entries(smartAr).filter(([key]) => key.startsWith('streakKeep_'));
    expect(forms.map(([key]) => key).sort()).toEqual(['streakKeep_few', 'streakKeep_many', 'streakKeep_one', 'streakKeep_other', 'streakKeep_two', 'streakKeep_zero']);
    for (const [key, text] of forms) {
      expect(text, key).toContain('حتى نهاية يوم الجمعة'); // "until the end of Friday"
      expect(text, key).not.toContain('قبل الجمعة'); // "before Friday" would say Friday itself is too late
    }
    const smartEn = (en as unknown as { hero: { smart: Record<string, string> } }).hero.smart;
    expect(smartEn.streakKeep_other).toContain('by Friday'); // the English "by" includes the day itself
  });

  it('does not touch its input', () => {
    const i = input({ newMedal: 25, level: ALMOST, work: work({ resume: { id: 'a', patient: 'Moaz' } }), invite: INVITE });
    const copy = JSON.stringify(i);
    pickSmartLine(i);
    expect(JSON.stringify(i)).toBe(copy);
  });
});
