import type { AdminInsightsResponse, OpportunityId } from '../insights.js';
import type { Permission } from '../admin.js';
import { biggestLeak, busiest, continueShare, journeySteps, knownGovernorates, lostAt, monthMoney, ratio, week4 } from './logic.js';

/**
 * The sentences under "What the numbers say". This file only decides WHICH ones apply and with which numbers; the words are in `words.ts`
 * (`say.<id>.title` / `.body`) and `render.ts` turns both into text. Pure, so the console page and the weekly e-mail share it.
 */

/** What the engine reads: the Insights answer (the cache flag and the computed time are never used). */
export type InsightsData = Omit<AdminInsightsResponse, 'fromCache'>;

export type Tone = 'fix' | 'keep' | 'grow';

export type ConclusionAction =
  /** The same buttons an opportunity card has (message them, WhatsApp list, see the list), with the same permission checks. */
  | { kind: 'opportunity'; id: OpportunityId }
  /** A plain link for people who hold `permission`; `labelKey` is a translation key. */
  | { kind: 'link'; to: string; permission: Permission; labelKey: string };

export interface Conclusion {
  id: string;
  tone: Tone;
  /** Raw numbers and codes only (percents are whole numbers 0..100, money is piasters, places and specialties are codes); the words come later. */
  params: Record<string, string | number>;
  action?: ConclusionAction;
}

/** Every sentence the engine can write (each has `say.<id>.title` and `.body` in both languages). */
export const CONCLUSION_IDS = [
  'leak_case',
  'leak_export',
  'leak_pay',
  'quiet',
  'trialEnded',
  'planEnds',
  'moneyDown',
  'week4Low',
  'sharingWorks',
  'moneyUp',
  'moneyFirst',
  'week4Good',
  'wordOfMouth',
  'sharingUnopened',
  'sharingNone',
  'bestSpecialty',
  'geography',
  'bestTime',
] as const;

/** The most sentences shown. */
export const MAX_CONCLUSIONS = 7;
/** Places each kind keeps when there are more sentences than fit (they add up to MAX_CONCLUSIONS). */
export const TONE_PLACES: Record<Tone, number> = { fix: 3, keep: 2, grow: 2 };

const pct = (share: number): number => Math.round(share * 100);

export function conclude(data: InsightsData): Conclusion[] {
  const out: Conclusion[] = [];
  const opp = new Map(data.opportunities.map((o) => [o.id, o.count]));
  const oppCount = (id: OpportunityId) => opp.get(id) ?? 0;

  const steps = journeySteps(data);
  const registered = steps[0]!.count;
  const money = monthMoney(data.revenue);
  const w4 = week4(data.retention.cohorts);
  const f = data.shareFunnel;
  const sources = data.signupSources;

  // 1. the biggest leak of the journey
  let leakAction: OpportunityId | null = null;
  const leak = biggestLeak(steps);
  if (leak !== null) {
    const share = continueShare(steps, leak) ?? 0;
    const id = leak === 1 ? 'leak_case' : leak === 2 ? 'leak_export' : 'leak_pay';
    const action: OpportunityId | null = leak === 1 ? 'never_created_case' : leak === 3 && oppCount('trial_used_up_unpaid') > 0 ? 'trial_used_up_unpaid' : null;
    leakAction = action;
    out.push({
      id,
      tone: 'fix',
      params: { lost: lostAt(steps, leak), from: steps[leak - 1]!.count, kept: steps[leak]!.count, percent: pct(share) },
      ...(action ? { action: { kind: 'opportunity' as const, id: action } } : {}),
    });
  }

  // 2-4. groups worth a message
  if (oppCount('quiet_14d') >= 1) out.push({ id: 'quiet', tone: 'fix', params: { n: oppCount('quiet_14d') }, action: { kind: 'opportunity', id: 'quiet_14d' } });
  if (oppCount('trial_used_up_unpaid') >= 1 && leakAction !== 'trial_used_up_unpaid') {
    out.push({ id: 'trialEnded', tone: 'fix', params: { n: oppCount('trial_used_up_unpaid') }, action: { kind: 'opportunity', id: 'trial_used_up_unpaid' } });
  }
  if (oppCount('plan_ends_7d') >= 1) out.push({ id: 'planEnds', tone: 'fix', params: { n: oppCount('plan_ends_7d') }, action: { kind: 'opportunity', id: 'plan_ends_7d' } });

  // 5. money fell
  if (money.lastMonth > 0 && money.thisMonth <= money.lastMonth * 0.9) {
    out.push({ id: 'moneyDown', tone: 'fix', params: { percent: Math.round(((money.lastMonth - money.thisMonth) / money.lastMonth) * 100), thisMonth: money.thisMonth, lastMonth: money.lastMonth } });
  }

  // 6. few stay
  if (w4.share !== null && w4.share < 0.25) out.push({ id: 'week4Low', tone: 'fix', params: { percent: pct(w4.share), active: w4.active, size: w4.size } });

  // 7. sharing brings dentists in
  if (f.signedUp >= 1) {
    const params: Record<string, string | number> = { n: f.signedUp };
    const ofNew = ratio(sources.share, registered);
    if (ofNew !== null) params.percentOfNew = pct(ofNew);
    if (f.linksOpened > 0) params.perLink = Math.round((f.uniqueVisitors / f.linksOpened) * 10) / 10;
    if (f.uniqueVisitors > 0) params.oneIn = Math.max(1, Math.round(f.uniqueVisitors / f.signedUp));
    out.push({ id: 'sharingWorks', tone: 'keep', params });
  }

  // 8. money grew
  if (money.thisMonth > 0 && money.thisMonth >= money.lastMonth * 1.05) {
    const track = { topTrack: money.topTrack ?? 'plan', topShare: pct(money.topShare) };
    if (money.lastMonth === 0) out.push({ id: 'moneyFirst', tone: 'keep', params: { thisMonth: money.thisMonth, ...track } });
    else out.push({ id: 'moneyUp', tone: 'keep', params: { percent: Math.round(((money.thisMonth - money.lastMonth) / money.lastMonth) * 100), thisMonth: money.thisMonth, lastMonth: money.lastMonth, ...track } });
  }

  // 9. many stay
  if (w4.share !== null && w4.share >= 0.4) out.push({ id: 'week4Good', tone: 'keep', params: { percent: pct(w4.share), active: w4.active, size: w4.size } });

  // 10. dentists bring dentists
  const people = sources.share + sources.file + sources.invite;
  if (registered >= 5 && people / registered >= 0.5) out.push({ id: 'wordOfMouth', tone: 'keep', params: { percent: pct(people / registered) } });

  // 11. nobody uses share links (or nobody opens them)
  if (f.linksCreated >= 1 && f.visits === 0) out.push({ id: 'sharingUnopened', tone: 'grow', params: { links: f.linksCreated } });
  if (f.linksCreated === 0 && data.totals.dentists >= 5) out.push({ id: 'sharingNone', tone: 'grow', params: {} });

  // 12. the specialty whose dentists export the most each
  const big = data.specialties.items.filter((s) => s.dentists >= 3);
  if (big.length >= 2) {
    const ranked = big.filter((s) => s.exports >= 1).sort((a, b) => b.exports / b.dentists - a.exports / a.dentists || b.exports - a.exports);
    const best = ranked[0];
    if (best) {
      const allDentists = data.specialties.items.reduce((sum, s) => sum + s.dentists, 0);
      const allExports = data.specialties.items.reduce((sum, s) => sum + s.exports, 0);
      out.push({
        id: 'bestSpecialty',
        tone: 'grow',
        params: { specialty: best.specialty, dentists: best.dentists, exports: best.exports, shareOfDentists: pct(best.dentists / allDentists), shareOfExports: pct(best.exports / allExports) },
      });
    }
  }

  // 13. two governorates hold most of the dentists
  const places = knownGovernorates(data.geography);
  if (places.total >= 10 && places.items.length >= 2) {
    const [a, b] = places.items;
    const share = (a!.dentists + b!.dentists) / places.total;
    if (share >= 0.6) out.push({ id: 'geography', tone: 'grow', params: { first: a!.code, second: b!.code, percent: pct(share) } });
  }

  // 14. when dentists work
  const busy = busiest(data.activity.grid);
  if (busy.weekday !== null && busy.hour !== null && data.activity.total >= 10) out.push({ id: 'bestTime', tone: 'grow', params: { weekday: busy.weekday, hour: busy.hour } });

  return pick(out);
}

/**
 * Which sentences are shown when more than MAX_CONCLUSIONS apply. Every kind keeps a few places (TONE_PLACES), so a busy month of problems never
 * hides the good news or the ideas to grow; places a kind does not need go to the others, in the order fix, keep, grow.
 */
function pick(all: Conclusion[]): Conclusion[] {
  const tones: Tone[] = ['fix', 'keep', 'grow'];
  const byTone = (tone: Tone) => all.filter((c) => c.tone === tone);
  const taken = new Map<Tone, number>(tones.map((tone) => [tone, Math.min(TONE_PLACES[tone], byTone(tone).length)]));
  let spare = MAX_CONCLUSIONS - tones.reduce((sum, tone) => sum + taken.get(tone)!, 0);
  for (const tone of tones) {
    const extra = Math.min(spare, byTone(tone).length - taken.get(tone)!);
    taken.set(tone, taken.get(tone)! + extra);
    spare -= extra;
  }
  return tones.flatMap((tone) => byTone(tone).slice(0, taken.get(tone)!));
}
