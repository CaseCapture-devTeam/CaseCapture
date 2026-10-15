import { z } from 'zod';
import type { ShareFunnel } from './insights.js';

/**
 * Owner Console "Marketing" (owner only). Built from data the server already has (accounts, where they signed up from, payments, expenses, anonymous usage
 * events, share-visit counters, campaigns). Nothing here is about a patient or a case, and no dentist is named.
 *
 * "Channel" = where a new dentist first met us. One label per dentist, the first rule that fits:
 *   share (opened a shared case link), file (received an exported file), portfolio (came from a public portfolio), team (invited to a team case),
 *   invite (a colleague's invite code or a stage-specialist invite), direct (none of these: the home page, a search, word of mouth, an event; we cannot tell them apart).
 * Money is integer piasters; times are UTC.
 */

export const MARKETING_CHANNELS = ['share', 'file', 'invite', 'team', 'portfolio', 'direct'] as const;
export type MarketingChannel = (typeof MARKETING_CHANNELS)[number];
export const isMarketingChannel = (v: unknown): v is MarketingChannel => typeof v === 'string' && (MARKETING_CHANNELS as readonly string[]).includes(v);

/** The page looks at this many whole UTC months, ending with the current one. */
export const MARKETING_MONTH_CHOICES = [1, 3, 6, 12] as const;
export const MARKETING_DEFAULT_MONTHS = 3;
export const MARKETING_WEEKS = 12;
export const MARKETING_SERIES_MONTHS = 6;

/** The go-to-market plan's numbers (docs/go-to-market-plan.md). */
export const MARKETING_TARGET_PAYING = 100;
export const MARKETING_BETA_DAYS = 90;
export const MARKETING_WEEKLY_TARGET_MAX = 1_000_000;

export const marketingQuerySchema = z.object({
  months: z.coerce
    .number()
    .int()
    .refine((v) => (MARKETING_MONTH_CHOICES as readonly number[]).includes(v), 'months_invalid')
    .default(MARKETING_DEFAULT_MONTHS),
});

/**
 * The plan as weekly actions, grouped by the plan's phases. The words live in the console's translations (`console.marketing.plan.task.<id>`);
 * `weeks` is where in the first 90 days the plan puts the phase (for the order and the label only).
 */
export const MARKETING_PLAN = [
  { phase: 'readiness', weeks: [1, 2], tasks: ['journeys_tested', 'bugs_fixed', 'phone_list_green', 'beta_start_set'] },
  { phase: 'network', weeks: [3, 4], tasks: ['list_30_50', 'segments_covered', 'invites_sent', 'first_case_helped', 'feedback_collected'] },
  { phase: 'fixes', weeks: [5, 8], tasks: ['weekly_fixes', 'ask_share_case', 'ask_invite_colleague', 'first_stories', 'first_videos'] },
  { phase: 'launch', weeks: [9, 12], tasks: ['event_booked', 'live_demo_ready', 'launch_stories'] },
  { phase: 'gulf', weeks: [9, 12], tasks: ['gulf_contacts', 'gulf_readiness_check'] },
] as const;
export type MarketingPhase = (typeof MARKETING_PLAN)[number]['phase'];
export const MARKETING_TASK_IDS: readonly string[] = MARKETING_PLAN.flatMap((p) => p.tasks);
export const isMarketingTaskId = (v: string): boolean => MARKETING_TASK_IDS.includes(v);

export const marketingTaskPutSchema = z.object({ done: z.boolean() });
export type MarketingTaskPut = z.infer<typeof marketingTaskPutSchema>;

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'date_invalid')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v, 'date_invalid');
export const marketingSettingsPutSchema = z.object({
  /** The day the paid closed beta started (the 90 days count from it); null = not set yet. */
  betaStart: dateOnly.nullable(),
  /** Cases exported per week the owner wants to reach (the line on the weekly chart); null = no line. */
  weeklyExportTarget: z.number().int().min(1).max(MARKETING_WEEKLY_TARGET_MAX).nullable(),
});
export type MarketingSettingsPut = z.infer<typeof marketingSettingsPutSchema>;

// ---------------------------------------------------------------- the answer

export interface MarketingChannelRow {
  channel: MarketingChannel;
  /** Dentists who registered in the range through this channel. */
  signedUp: number;
  /** Of them: made a case / exported one / paid at any time / paid within 30 days of signing up / were active in the last 30 days. Each is counted on its own. */
  firstCase: number;
  exported: number;
  paid: number;
  paid30: number;
  active30: number;
  /** Piasters they have paid so far (approved payments; a wallet top-up counts what was paid, not the bonus). */
  money: number;
}

export interface MarketingSeriesPoint {
  /** A week's Monday (YYYY-MM-DD) or a month (YYYY-MM). */
  key: string;
  counts: Record<MarketingChannel, number>;
}

export interface MarketingCostRow {
  channel: MarketingChannel;
  /** Piasters spent (expenses tagged with this channel, counted in the months of the range). */
  spend: number;
  /** Dentists in this channel whose FIRST payment fell in the range. */
  newPaying: number;
  /** Piasters those dentists have paid so far. */
  money: number;
}

export interface MarketingTaskState {
  id: string;
  doneAt: string | null;
}

export interface MarketingContent {
  email: { campaigns: number; sent: number; failed: number };
  whatsapp: { campaigns: number; contacted: number };
  inApp: { campaigns: number; delivered: number; seen: number; clicked: number };
  share: ShareFunnel;
  portfolios: { published: number; newInRange: number; opensSoFar: number };
  /** Uses of the spreading features inside the range: how many times and by how many dentists. */
  features: { feature: string; uses: number; dentists: number }[];
}

export interface AdminMarketingResponse {
  months: number;
  /** The first day of the range (YYYY-MM-DD, UTC). */
  since: string;
  computedAt: string;
  totals: { dentists: number; newDentists: number };
  channels: MarketingChannelRow[];
  weekly: MarketingSeriesPoint[];
  monthly: MarketingSeriesPoint[];
  viral: { newDentists: number; brought: number; sponsors: number; baseDentists: number };
  cost: {
    channels: MarketingCostRow[];
    /** Marketing-group expenses that name no channel. */
    untaggedSpend: number;
    /** Dollar expenses left out because no exchange rate exists for their month. */
    skipped: number;
    /** Dentists whose first payment fell in the range, and the money they have paid so far, over all channels. */
    newPaying: number;
    money: number;
  };
  plan: {
    tasks: MarketingTaskState[];
    betaStart: string | null;
    weeklyExportTarget: number | null;
    payingAllTime: number;
    /** Dentists whose first payment came on or after the beta start; null while no start day is set. */
    payingSinceBeta: number | null;
    exportsWeekly: { key: string; count: number }[];
  };
  content: MarketingContent;
}
