import { z } from 'zod';
import { FEATURES, type Feature } from './events.js';

/**
 * Owner Console "Insights" (GET /v1/admin/insights): the shapes of the answer, the range switch, the opportunity ids and
 * the tiny device classifier. Privacy rule: accounts, payments and anonymous usage only - never patient data.
 */

// ---------------------------------------------------------------- request

/** The range switch of the page (days back from now). Funnel, specialties, formats, features, hours and devices follow it. */
export const INSIGHT_RANGES = [30, 90, 365] as const;
export type InsightRange = (typeof INSIGHT_RANGES)[number];
export const DEFAULT_INSIGHT_RANGE: InsightRange = 30;

/** `?range=30|90|365` (default 30) and `?refresh=1` (skip the 10-minute cache). */
export const insightsQuerySchema = z.object({
  range: z
    .enum(INSIGHT_RANGES.map(String) as [string, ...string[]])
    .default(String(DEFAULT_INSIGHT_RANGE))
    .transform((v) => Number(v) as InsightRange),
  refresh: z.enum(['0', '1']).optional(),
});

// ---------------------------------------------------------------- opportunities

/**
 * Named groups of dentists the owner could act on. The ids are the contract with the later "segments" feature
 * (`/admin/messaging?segment=<id>`), so they never change meaning. The SQL definition of each lives in
 * apps/api/src/services/insightOpportunities.ts.
 */
export const OPPORTUNITY_IDS = [
  'trial_used_up_unpaid',
  'plan_ends_7d',
  'credits_would_save_on_monthly',
  'one_credit_left',
  'quiet_14d',
  'never_created_case',
] as const;
export type OpportunityId = (typeof OPPORTUNITY_IDS)[number];
export const isOpportunityId = (v: string): v is OpportunityId => (OPPORTUNITY_IDS as readonly string[]).includes(v);

// ---------------------------------------------------------------- devices

export const DEVICE_TYPES = ['iphone', 'ipad', 'android_phone', 'android_tablet', 'windows', 'mac', 'other'] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];

/**
 * A deliberately tiny User-Agent classifier (no library): enough to tell phones from tablets from computers.
 * Order matters: an iPhone/iPad UA also says "like Mac OS X", and an Android phone says "Mobile" where a tablet does not.
 * (iPadOS 13+ in desktop mode sends a Mac UA and cannot be told apart; it counts as Mac.)
 */
export function classifyDevice(userAgent: string | null | undefined): DeviceType {
  const ua = userAgent ?? '';
  if (/iPad/i.test(ua)) return 'ipad';
  if (/iPhone|iPod/i.test(ua)) return 'iphone';
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? 'android_phone' : 'android_tablet';
  if (/Windows NT|Windows Phone/i.test(ua)) return 'windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'mac';
  return 'other';
}

// ---------------------------------------------------------------- response

const count = z.number().int().nonnegative();
const piasters = z.number().int().nonnegative();
const share = z.number().min(0).nullable();

export const FUNNEL_STEP_IDS = ['registered', 'created_case', 'exported', 'paid'] as const;
/** Where a new dentist first met us, in the order the page lists them. Each dentist has exactly one (the first rule that fits). */
export const SIGNUP_SOURCE_IDS = ['share', 'file', 'invite', 'portfolio', 'direct'] as const;
export type SignupSourceId = (typeof SIGNUP_SOURCE_IDS)[number];
export const EXPORT_FORMATS = ['pptx', 'pdf', 'html'] as const;

/**
 * The share-link funnel for one period. Visits are counted by the time the page was first opened (`share_visits.opened_at`); a visitor counts as
 * signed up / made a first case / paid when the account they created from that browser did it (at any later time). Nothing here identifies a person.
 */
export const shareFunnelSchema = z.object({
  /** Share links dentists created in the period. */
  linksCreated: count,
  /** Different links somebody opened (a visit was recorded). */
  linksOpened: count,
  /** Visits: one per (link, browser). */
  visits: count,
  /** Different browsers (a browser that opened two links counts once). */
  uniqueVisitors: count,
  /** Median seconds on the page over all visits (a visit that never reported counts as 0). */
  medianSeconds: count,
  /** Furthest scroll reached per visit: under 25 %, 25-49 %, 50-74 %, 75 % or more. The four add up to `visits`. */
  scrollBuckets: z.object({ under25: count, under50: count, under75: count, over75: count }),
  /** Visits that tapped the sign-up button (in ANY of its three places) / "Log in" on the shared page. */
  ctaSignup: count,
  /** ...of the sign-up taps, the ones on the card at the end of the case, and on the bar that slides up while reading (the rest are the top button). */
  ctaSignupEnd: count,
  ctaSignupNudge: count,
  ctaLogin: count,
  /** Visits whose last button was "Forward" (the visitor passed the case on to somebody). Never part of the sign-up numbers. */
  ctaForward: count,
  /** Visits whose browser went on to create an account. */
  signedUp: count,
  /** ...of those, the account created a case. */
  firstCase: count,
  /** ...of those, the account paid (an approved payment). */
  paid: count,
});
export type ShareFunnel = z.infer<typeof shareFunnelSchema>;

/**
 * Dentists who registered in one period, by where they came from: `share` = opened a shared case link, `file` = received an exported file,
 * `invite` = joined with another dentist's invite code (and neither of the two above), `direct` = none of these. The four add up to the number registered.
 */
export const signupSourceCountsSchema = z.object({ share: count, file: count, invite: count, portfolio: count.optional(), direct: count });
export type InsightsSignupSourceCounts = z.infer<typeof signupSourceCountsSchema>;

export const adminInsightsResponseSchema = z.object({
  range: z.union([z.literal(30), z.literal(90), z.literal(365)]),
  /** ISO time the numbers were computed (the page says "Updated N min ago" from this). */
  computedAt: z.string(),
  /** True when this answer came from the 10-minute cache. */
  fromCache: z.boolean(),
  totals: z.object({ dentists: count }),

  /** Dentists who registered inside the range, and how far they got. Each step counts only dentists who also did the steps before it. */
  funnel: z.object({
    steps: z.array(
      z.object({
        id: z.enum(FUNNEL_STEP_IDS),
        count,
        /** The same step for the dentists who registered in the previous period of the same length (the `range` days before this one), as of now. */
        prevCount: count,
        /** Share of the step before (null for the first step or when that step is 0). 0..1 */
        ofPrevious: share,
        /** Share of everyone who registered (null when nobody registered). 0..1 */
        ofRegistered: share,
      }),
    ),
  }),

  /** Signup-week cohorts (oldest first, ISO weeks starting Monday, UTC) by weeks since signup. `active[k]` = dentists active in week k, null = that week has not happened yet. */
  retention: z.object({
    weeks: count,
    cohorts: z.array(z.object({ weekStart: z.string(), size: count, active: z.array(count.nullable()) })),
  }),

  /** Approved payments by the UTC month they were approved (last 12 months, oldest first), in piasters. */
  revenue: z.object({
    months: z.array(z.object({ month: z.string(), plan: piasters, topup: piasters, pack: piasters, total: piasters })),
    totals: z.object({ plan: piasters, topup: piasters, pack: piasters, total: piasters }),
  }),

  /** Ranked by dentists (all dentists with that main specialty); cases and exports are the cases first created / first exported inside the range. */
  specialties: z.object({
    items: z.array(z.object({ specialty: z.string(), dentists: count, cases: count, exports: count })),
    dentistsWithoutSpecialty: count,
  }),

  /** Exports by format and feature use inside the range. */
  formats: z.array(z.object({ format: z.enum(EXPORT_FORMATS), exports: count })),
  /** Legacy shape (kept so existing pages keep working): the range only, every feature listed, most used first. `featureAdoption` carries the previous range too. */
  features: z.array(z.object({ feature: z.enum(FEATURES), uses: count, dentists: count })),

  /**
   * Adoption of every feature: distinct dentists and uses inside the range and inside the previous range of the same length
   * (the `range` days before it). Every feature in FEATURES is listed (zeros included), most used first.
   */
  featureAdoption: z.object({
    items: z.array(z.object({ feature: z.enum(FEATURES), dentists: count, uses: count, prevDentists: count, prevUses: count })),
  }),

  /** The anonymous funnel of OUTSIDERS who opened a share link, for the range and for the previous range of the same length. */
  shareFunnel: shareFunnelSchema.extend({ prev: shareFunnelSchema }),

  /** Cases created + exported inside the range, by weekday (0 = Monday) and hour (0-23) in `timezone`. */
  activity: z.object({
    timezone: z.string(),
    total: count,
    grid: z.array(z.array(count)),
    /**
     * Dentists active inside the range (their last sign-in or any usage event falls in it) and inside the previous range of the same length.
     * Only the LAST sign-in is kept, so the previous number under-counts dentists who signed in again later; that is accepted.
     */
    activeDentists: count,
    prevActiveDentists: count,
  }),

  /** Cases exported (export events) inside the range and inside the previous range of the same length. */
  exports: z.object({ count, prevCount: count }),

  /** Where the dentists who registered inside the range came from; `prev` is the same for the previous range. Each set adds up to that period's registered dentists (funnel step 1). */
  signupSources: signupSourceCountsSchema.extend({ prev: signupSourceCountsSchema }),

  /** All dentists by where they practise; `unknown` = did not say. */
  geography: z.object({
    governorates: z.array(z.object({ code: z.string(), dentists: count })),
    governoratesUnknown: count,
    clinicTypes: z.array(z.object({ code: z.string(), dentists: count })),
    clinicTypesUnknown: count,
  }),

  /** Distinct dentists that signed in from each kind of device inside the range (one dentist can use several). */
  devices: z.object({
    dentists: count,
    items: z.array(z.object({ type: z.enum(DEVICE_TYPES), dentists: count })),
  }),

  opportunities: z.array(z.object({ id: z.enum(OPPORTUNITY_IDS), count })),
});

export type AdminInsightsResponse = z.infer<typeof adminInsightsResponseSchema>;
export type InsightsFunnelStep = AdminInsightsResponse['funnel']['steps'][number];
export type InsightsOpportunity = AdminInsightsResponse['opportunities'][number];
export type InsightsFeatureAdoption = AdminInsightsResponse['featureAdoption']['items'][number];

// ---------------------------------------------------------------- one dentist's features (GET /v1/admin/users/:id/features)

/** The features one dentist used (all time), most used first, with the last time, plus how their share links did. Needs `users.view`. */
export interface AdminUserFeaturesResponse {
  items: Array<{ feature: Feature; uses: number; lastAt: number }>;
  shareStats: {
    /** Share links created (the larger of their device's events and the links still on the server). */
    links: number;
    /** Different links somebody opened. */
    opens: number;
    /** Visits to their links (one per link and browser). */
    visits: number;
    /** Visits whose browser went on to create an account. */
    signups: number;
  };
}

// ---------------------------------------------------------------- the weekly e-mail (GET/PUT/POST /v1/admin/insights/digest)

/** `GET /v1/admin/insights/digest` (needs `insights.view`) and the answer of the PUT. Numbers about the owner's own switch only, nothing about dentists. */
export interface InsightsDigestStatus {
  /** The owner's switch "Weekly e-mail, Sundays 8:00". On unless an owner turned it off. */
  enabled: boolean;
  /** ISO time the last weekly e-mail was sent (null: never). */
  lastSentAt: string | null;
  /** True when a mail service key is set up on the server. False: the server only writes the e-mail to its log. */
  mailReady: boolean;
  /** How many active owner accounts the e-mail goes to. */
  owners: number;
}

/** `PUT /v1/admin/insights/digest`. Only an owner may send it. */
export const insightsDigestSettingSchema = z.strictObject({ enabled: z.boolean() });
export type InsightsDigestSetting = z.infer<typeof insightsDigestSettingSchema>;

/** `POST /v1/admin/insights/digest/send`: the digest was sent to the caller's own address. `delivered` false = only written to the server log (no mail key). */
export interface InsightsDigestSendResponse {
  delivered: boolean;
  /** The e-mail address of the person who asked (never anybody else's). */
  to: string;
}
