import { z } from 'zod';
import { isEmail, normalizePhone } from './phone.js';
import { TEAM_CASE_FREE_DEFAULT, TEAM_CASE_FREE_MAX, TEAM_CASE_FREE_MIN } from './teamCase.js';
import { CASE_VIDEO_FREE_DEFAULT, CASE_VIDEO_FREE_MAX, CASE_VIDEO_FREE_MIN } from './caseVideo.js';
import { PATIENT_ENGINE_FREE_DEFAULT, PATIENT_ENGINE_FREE_MAX, PATIENT_ENGINE_FREE_MIN } from './patientRetention.js';
import { PATIENT_PAGES_MAX_DEFAULT, PATIENT_PAGES_MAX_MAX, PATIENT_PAGES_MAX_MIN, PATIENT_PAGE_FREE_DEFAULT, PATIENT_PAGE_FREE_MAX, PATIENT_PAGE_FREE_MIN } from './patientPage.js';
import { PULSE_DEFAULT_MS, PULSE_MAX_MS, PULSE_MIN_MS } from './pulse.js';
import { SHARE_LINKS_DEFAULTS, SHARE_LINKS_MAX, SHARE_LINKS_MIN } from './share.js';

/**
 * Owner-editable app settings, grouped as they appear in the console. One strict schema per group; the API
 * validates every PUT /v1/admin/settings/:group with the matching schema.
 */

export const SETTINGS_GROUPS = [
  'payments',
  'trial',
  'rules',
  'features',
  'registration',
  'support',
  'legal',
  'maintenance',
  'credits',
  'engagement',
] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

const text = (code: string, max: number) => z.string(code).trim().max(max, code);

const phoneOrEmpty = (code: string) =>
  z
    .string(code)
    .trim()
    .transform((value, ctx) => {
      if (value === '') return '';
      const normalized = normalizePhone(value);
      if (!normalized) {
        ctx.addIssue({ code: 'custom', message: code });
        return z.NEVER;
      }
      return normalized;
    });

const httpsUrlOrEmpty = (code: string) =>
  z
    .string(code)
    .trim()
    .max(300, code)
    .refine((value) => {
      if (value === '') return true;
      try {
        return new URL(value).protocol === 'https:';
      } catch {
        return false;
      }
    }, code);

const emailOrEmpty = (code: string) =>
  z
    .string(code)
    .trim()
    .max(200, code)
    .refine((value) => value === '' || isEmail(value), code);

const instapayShape = {
  ipa: text('ipa_invalid', 100),
  link: httpsUrlOrEmpty('link_invalid'),
  holder: text('holder_invalid', 100),
  /** The phone number dentists may send to instead of the address (an Egyptian mobile number, or empty). The automatic payment check uses it to recognise the receiver on the screenshot. */
  number: phoneOrEmpty('phone_invalid'),
  /** An id returned by POST /v1/admin/settings/payments/qr (or null = no QR image). */
  qrFileId: z.uuid('qr_invalid').nullable(),
};
const paymentsShape = {
  vodafone_cash: z.strictObject({
    number: phoneOrEmpty('phone_invalid'),
    holder: text('holder_invalid', 100),
  }),
  note_en: text('note_invalid', 1000),
  note_ar: text('note_invalid', 1000),
};
export const paymentsSettingsSchema = z.strictObject({
  instapay: z.strictObject(instapayShape),
  ...paymentsShape,
});
export type PaymentsSettings = z.infer<typeof paymentsSettingsSchema>;

/**
 * The body the console may send for PUT /v1/admin/settings/payments: the same as {@link paymentsSettingsSchema}, except that `instapay.number`
 * may be MISSING (an older console tab does not know it). Missing means "keep what is stored"; the server fills it in before saving.
 */
export const paymentsSettingsPutSchema = z.strictObject({
  instapay: z.strictObject({ ...instapayShape, number: instapayShape.number.optional() }),
  ...paymentsShape,
});
export type PaymentsSettingsPut = z.infer<typeof paymentsSettingsPutSchema>;

export const trialSettingsSchema = z.strictObject({
  cases: z.number('cases_invalid').int('cases_invalid').min(0, 'cases_invalid').max(1000, 'cases_invalid'),
  features: z.strictObject({
    formats: z.array(z.enum(['pptx', 'pdf', 'html'], 'format_invalid')).min(1, 'formats_invalid'),
    watermark: z.boolean('flag_invalid'),
    branding: z.boolean('flag_invalid'),
    driveBackup: z.boolean('flag_invalid'),
    templates: z.boolean('flag_invalid'),
  }),
});
export type TrialSettings = z.infer<typeof trialSettingsSchema>;

const rulesShape = {
  countRule: z.enum(['export', 'create'], 'count_rule_invalid'),
  offlineGraceDays: z.number('grace_invalid').int('grace_invalid').min(1, 'grace_invalid').max(60, 'grace_invalid'),
  /** How often an open app asks the server "did anything change?" (the pulse, see pulse.ts), in milliseconds. */
  pulseEveryMs: z.number('pulse_invalid').int('pulse_invalid').min(PULSE_MIN_MS, 'pulse_invalid').max(PULSE_MAX_MS, 'pulse_invalid'),
  /** How many live patient pages (see patientPage.ts) one dentist may have at once. */
  patientPagesMax: z
    .number('patient_pages_max_invalid')
    .int('patient_pages_max_invalid')
    .min(PATIENT_PAGES_MAX_MIN, 'patient_pages_max_invalid')
    .max(PATIENT_PAGES_MAX_MAX, 'patient_pages_max_invalid'),
  /** How many patient pages are free for every dentist (their first N); after that a page costs one case, once per case. */
  patientPageFree: z
    .number('patient_page_free_invalid')
    .int('patient_page_free_invalid')
    .min(PATIENT_PAGE_FREE_MIN, 'patient_page_free_invalid')
    .max(PATIENT_PAGE_FREE_MAX, 'patient_page_free_invalid'),
  /** How many cases a dentist WITHOUT Pro may use the patient engine on (reminders, check-ins, phone notifications, review buttons, full feedback details); Pro is unlimited. */
  patientEngineFree: z
    .number('patient_engine_free_invalid')
    .int('patient_engine_free_invalid')
    .min(PATIENT_ENGINE_FREE_MIN, 'patient_engine_free_invalid')
    .max(PATIENT_ENGINE_FREE_MAX, 'patient_engine_free_invalid'),
  /** How many team cases (see teamCase.ts) are free for every dentist (their first N); after that a shared case costs one case, once per case. */
  teamCaseFree: z
    .number('team_case_free_invalid')
    .int('team_case_free_invalid')
    .min(TEAM_CASE_FREE_MIN, 'team_case_free_invalid')
    .max(TEAM_CASE_FREE_MAX, 'team_case_free_invalid'),
  /** How many case videos (see caseVideo.ts) are free for every dentist (their first N); after that a case video costs one case, once per case. */
  videoFree: z
    .number('video_free_invalid')
    .int('video_free_invalid')
    .min(CASE_VIDEO_FREE_MIN, 'video_free_invalid')
    .max(CASE_VIDEO_FREE_MAX, 'video_free_invalid'),
  /** How many share links (see share.ts) the free trial may keep alive at once. */
  shareLinksTrial: z
    .number('share_links_invalid')
    .int('share_links_invalid')
    .min(SHARE_LINKS_MIN, 'share_links_invalid')
    .max(SHARE_LINKS_MAX, 'share_links_invalid'),
  /** The same for a dentist who only has wallet credit (no plan, the trial used or topped up). A plan's own number is `features.shareLinks`. */
  shareLinksWallet: z
    .number('share_links_invalid')
    .int('share_links_invalid')
    .min(SHARE_LINKS_MIN, 'share_links_invalid')
    .max(SHARE_LINKS_MAX, 'share_links_invalid'),
};
export const rulesSettingsSchema = z.strictObject(rulesShape);
export type RulesSettings = z.infer<typeof rulesSettingsSchema>;
export const DEFAULT_PULSE_EVERY_MS = PULSE_DEFAULT_MS;
export const DEFAULT_PATIENT_PAGES_MAX = PATIENT_PAGES_MAX_DEFAULT;
export const DEFAULT_PATIENT_PAGE_FREE = PATIENT_PAGE_FREE_DEFAULT;
export const DEFAULT_PATIENT_ENGINE_FREE = PATIENT_ENGINE_FREE_DEFAULT;
export const DEFAULT_TEAM_CASE_FREE = TEAM_CASE_FREE_DEFAULT;
export const DEFAULT_VIDEO_FREE = CASE_VIDEO_FREE_DEFAULT;
export const DEFAULT_SHARE_LINKS_TRIAL = SHARE_LINKS_DEFAULTS.trial;
export const DEFAULT_SHARE_LINKS_WALLET = SHARE_LINKS_DEFAULTS.wallet;

/**
 * The body the console may send for PUT /v1/admin/settings/rules: the same as {@link rulesSettingsSchema}, except that `pulseEveryMs`,
 * `patientPagesMax`, `patientPageFree`, `patientEngineFree`, `teamCaseFree`, `videoFree`, `shareLinksTrial` and `shareLinksWallet` may be MISSING (an older console tab does not know them). Missing means "keep what is stored".
 */
export const rulesSettingsPutSchema = z.strictObject({
  ...rulesShape,
  pulseEveryMs: rulesShape.pulseEveryMs.optional(),
  patientPagesMax: rulesShape.patientPagesMax.optional(),
  patientPageFree: rulesShape.patientPageFree.optional(),
  patientEngineFree: rulesShape.patientEngineFree.optional(),
  teamCaseFree: rulesShape.teamCaseFree.optional(),
  videoFree: rulesShape.videoFree.optional(),
  shareLinksTrial: rulesShape.shareLinksTrial.optional(),
  shareLinksWallet: rulesShape.shareLinksWallet.optional(),
});
export type RulesSettingsPut = z.infer<typeof rulesSettingsPutSchema>;

const globalFeaturesShape = {
  ocr: z.boolean('flag_invalid'),
  htmlExport: z.boolean('flag_invalid'),
  templates: z.boolean('flag_invalid'),
  backup: z.boolean('flag_invalid'),
  driveBackup: z.boolean('flag_invalid'),
  /** The treatment journey (stages with step status) in the case editor. */
  journey: z.boolean('flag_invalid'),
  /** The patient page (a shareable page made for the patient). */
  patientPage: z.boolean('flag_invalid'),
  /** Team cases. Not ready: OFF by default, and a missing value anywhere means OFF. */
  teams: z.boolean('flag_invalid'),
  /** The connected case flow: the editor's three chapters Diagnose, Plan, Track instead of ten separate steps. On by default; off = the earlier ten steps. */
  cycle: z.boolean('flag_invalid'),
  /** The public portfolio (`/dr/<handle>`). On by default; a missing value means ON. Off = every portfolio page answers "not available". */
  portfolio: z.boolean('flag_invalid').optional(),
  /** "Portfolios may appear on Google". Off by default; a missing value means OFF (pages say `noindex`). */
  portfolioIndexable: z.boolean('flag_invalid').optional(),
  /**
   * Change notes (the fast lane of sync): a tick or a typed word travels between the dentist's devices as a few small locked notes instead of the whole case. On by default on the test site;
   * a missing value means the default. Off = exactly the earlier way (the whole case through the instant mirror and Google Drive). A single device can also be switched off on its own (Settings, Sync details).
   */
  syncNotes: z.boolean('flag_invalid').optional(),
};
/** Global kill switches: turning one off disables the feature for every dentist, whatever their plan. */
export const globalFeaturesSchema = z.strictObject(globalFeaturesShape);
export type GlobalFeatures = z.infer<typeof globalFeaturesSchema>;
export const DEFAULT_GLOBAL_FEATURES: GlobalFeatures = { ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true, journey: true, patientPage: true, teams: false, cycle: true, portfolio: true, portfolioIndexable: false, syncNotes: false };

/**
 * The body the console may send for PUT /v1/admin/settings/features: the same as {@link globalFeaturesSchema}, except that the keys added
 * later (`journey`, `patientPage`, `teams`, `cycle`) may be MISSING (an older console tab does not know them and would get a 422 on every save).
 * Missing means "keep what is stored"; the server fills them in before saving.
 */
export const globalFeaturesPutSchema = z.strictObject({
  ...globalFeaturesShape,
  journey: globalFeaturesShape.journey.optional(),
  patientPage: globalFeaturesShape.patientPage.optional(),
  teams: globalFeaturesShape.teams.optional(),
  cycle: globalFeaturesShape.cycle.optional(),
});
export type GlobalFeaturesPut = z.infer<typeof globalFeaturesPutSchema>;

export const registrationSettingsSchema = z.strictObject({
  open: z.boolean('flag_invalid'),
  emailVerificationRequired: z.boolean('flag_invalid'),
});
export type RegistrationSettings = z.infer<typeof registrationSettingsSchema>;

const hhmm = z.string('hours_invalid').regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'hours_invalid');
const validTimeZone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

/** The in-app support chat: on/off, when staff are around (shown to dentists as the expected reply time) and how fast they usually answer. */
export const supportChatSchema = z.strictObject({
  enabled: z.boolean('flag_invalid'),
  hours: z
    .strictObject({
      /** 0 = Sunday ... 6 = Saturday. */
      days: z
        .array(
          z.number('workdays_invalid').int('workdays_invalid').min(0, 'workdays_invalid').max(6, 'workdays_invalid'),
          'workdays_invalid',
        )
        .max(7, 'workdays_invalid')
        .refine((d) => new Set(d).size === d.length, 'workdays_invalid'),
      from: hhmm,
      to: hhmm,
    })
    .refine((h) => h.from < h.to, { message: 'hours_invalid', path: ['to'] }),
  tz: z.string('tz_invalid').max(64, 'tz_invalid').refine(validTimeZone, 'tz_invalid'),
  replyMinutes: z.number('minutes_invalid').int('minutes_invalid').min(1, 'minutes_invalid').max(1440, 'minutes_invalid'),
});
export type SupportChatSettings = z.infer<typeof supportChatSchema>;

export const DEFAULT_SUPPORT_CHAT: SupportChatSettings = {
  enabled: true,
  // Sunday to Thursday is the Egyptian working week; 10:00 to 20:00 Cairo time.
  hours: { days: [0, 1, 2, 3, 4], from: '10:00', to: '20:00' },
  tz: 'Africa/Cairo',
  replyMinutes: 15,
};

export const supportSettingsSchema = z.strictObject({
  whatsapp: phoneOrEmpty('phone_invalid'),
  email: emailOrEmpty('email_invalid'),
  helpEn: text('help_invalid', 5000),
  helpAr: text('help_invalid', 5000),
  /** Older saved settings have no chat block: the defaults apply. */
  chat: supportChatSchema.default(DEFAULT_SUPPORT_CHAT),
});
export type SupportSettings = z.infer<typeof supportSettingsSchema>;

/** What the owner edits: the four texts (Markdown). The version is bumped by the server whenever a text changes. */
export const legalInputSchema = z.strictObject({
  termsEn: text('legal_invalid', 50_000),
  termsAr: text('legal_invalid', 50_000),
  privacyEn: text('legal_invalid', 50_000),
  privacyAr: text('legal_invalid', 50_000),
});
export type LegalInput = z.infer<typeof legalInputSchema>;
export interface LegalSettings extends LegalInput {
  version: number;
}

export const maintenanceSettingsSchema = z.strictObject({
  active: z.boolean('flag_invalid'),
  messageEn: text('message_invalid', 500),
  messageAr: text('message_invalid', 500),
});
export type MaintenanceSettings = z.infer<typeof maintenanceSettingsSchema>;

/** One bonus tier of the wallet: paying at least `pay` piasters in one top-up earns `bonus` piasters on top. */
export const creditsTierSchema = z.strictObject({
  pay: z.number('tier_invalid').int('tier_invalid').min(1, 'tier_invalid').max(100_000_000, 'tier_invalid'),
  bonus: z.number('tier_invalid').int('tier_invalid').min(0, 'tier_invalid').max(100_000_000, 'tier_invalid'),
});
export type CreditsTier = z.infer<typeof creditsTierSchema>;

/**
 * Pay-as-you-go wallet settings (all money in piasters). Tiers must be listed from the smallest to the largest `pay`,
 * with no two equal, so "the highest tier whose pay is at most the amount" is unambiguous.
 */
/** Largest number of suggested recharge amounts the dentist sees as chips. */
export const TOPUP_AMOUNTS_MAX = 6;

export const creditsSettingsSchema = z
  .strictObject({
    enabled: z.boolean('flag_invalid'),
    pricePerCase: z.number('price_invalid').int('price_invalid').min(1, 'price_invalid').max(10_000_000, 'price_invalid'),
    tiers: z
      .array(creditsTierSchema, 'tiers_invalid')
      .max(10, 'tiers_invalid')
      .refine((tiers) => tiers.every((t, i) => i === 0 || t.pay > tiers[i - 1]!.pay), 'tiers_invalid'),
    minTopup: z.number('min_topup_invalid').int('min_topup_invalid').min(100, 'min_topup_invalid').max(100_000_000, 'min_topup_invalid'),
    /** Suggested recharge amounts (piasters), shown as chips: 1-6 amounts, ascending, each at least `minTopup`. */
    topupAmounts: z
      .array(
        z.number('amounts_invalid').int('amounts_invalid').min(1, 'amounts_invalid').max(100_000_000, 'amounts_invalid'),
        'amounts_invalid',
      )
      .min(1, 'amounts_invalid')
      .max(TOPUP_AMOUNTS_MAX, 'amounts_invalid')
      .refine((a) => a.every((v, i) => i === 0 || v > a[i - 1]!), 'amounts_invalid'),
    freeWindowDays: z.number('window_invalid').int('window_invalid').min(1, 'window_invalid').max(365, 'window_invalid'),
    photoChangeThresholdPct: z
      .number('threshold_invalid')
      .int('threshold_invalid')
      .min(1, 'threshold_invalid')
      .max(100, 'threshold_invalid'),
  })
  .refine((v) => v.topupAmounts.every((a) => a >= v.minTopup), { message: 'amounts_invalid', path: ['topupAmounts'] });
export type CreditsSettings = z.infer<typeof creditsSettingsSchema>;

export const DEFAULT_CREDITS_SETTINGS: CreditsSettings = {
  enabled: true,
  // Egypt prices (owner decision 2026-10-15): 20 EGP per case, recharge from 100 EGP, a 500 EGP recharge adds 50 EGP free.
  pricePerCase: 2_000,
  tiers: [{ pay: 50_000, bonus: 5_000 }],
  minTopup: 10_000,
  topupAmounts: [10_000, 20_000, 50_000],
  freeWindowDays: 30,
  photoChangeThresholdPct: 50,
};

// ---------------------------------------------------------------- engagement (celebrations + loyalty levels)

/** The loyalty levels the owner can use, in their natural order. The default tiers use the first three; platinum and diamond are for the owner to switch on. */
export const LEVEL_IDS = ['bronze', 'silver', 'gold', 'platinum', 'diamond'] as const;
export type LevelId = (typeof LEVEL_IDS)[number];

export const levelTierSchema = z.strictObject({
  id: z.enum(LEVEL_IDS, 'level_invalid'),
  name: z.strictObject({ en: text('level_invalid', 30).min(1, 'level_invalid'), ar: text('level_invalid', 30).min(1, 'level_invalid') }),
  /** Charged cases needed to reach this level. */
  minCases: z.number('level_invalid').int('level_invalid').min(0, 'level_invalid').max(1_000_000, 'level_invalid'),
  /** One-time gift of free credits (cases) when the level is reached; paid in wallet value at the price per case of that day. */
  giftCredits: z.number('level_invalid').int('level_invalid').min(0, 'level_invalid').max(1_000, 'level_invalid'),
});
export type LevelTier = z.infer<typeof levelTierSchema>;

/** When the invite reward is paid (the owner picks one; only the selected one pays at that moment). */
export const REFERRAL_TRIGGERS = ['register', 'first_export', 'first_payment'] as const;
export type ReferralTrigger = (typeof REFERRAL_TRIGGERS)[number];

/**
 * "Keep it going": a streak gift every `everyWeeks` weeks in a row with at least one case (a reward week is defined in rewards.ts).
 * `giftCredits` = cases given (0 = the streak is shown but pays nothing).
 */
export const streakSettingsSchema = z.strictObject({
  enabled: z.boolean('flag_invalid'),
  everyWeeks: z.number('streak_invalid').int('streak_invalid').min(2, 'streak_invalid').max(12, 'streak_invalid'),
  giftCredits: z.number('streak_invalid').int('streak_invalid').min(0, 'streak_invalid').max(100, 'streak_invalid'),
});
export type StreakSettings = z.infer<typeof streakSettingsSchema>;
export const DEFAULT_STREAK_SETTINGS: StreakSettings = { enabled: true, everyWeeks: 4, giftCredits: 0 };

/** "Weekly goal": reach `cases` charged cases in one reward week and get `giftCredits` free cases (0 = the goal is shown but pays nothing). The gift must be smaller than the goal. */
export const weeklyGoalSettingsSchema = z
  .strictObject({
    enabled: z.boolean('flag_invalid'),
    cases: z.number('weekly_goal_invalid').int('weekly_goal_invalid').min(1, 'weekly_goal_invalid').max(50, 'weekly_goal_invalid'),
    giftCredits: z.number('weekly_goal_invalid').int('weekly_goal_invalid').min(0, 'weekly_goal_invalid').max(100, 'weekly_goal_invalid'),
  })
  .refine((v) => v.giftCredits < v.cases, { message: 'weekly_goal_invalid', path: ['giftCredits'] });
export type WeeklyGoalSettings = z.infer<typeof weeklyGoalSettingsSchema>;
export const DEFAULT_WEEKLY_GOAL_SETTINGS: WeeklyGoalSettings = { enabled: true, cases: 3, giftCredits: 0 };

/** The invite settings without the share reward (shared by the stored shape and the console's PUT body). */
const referralsBase = {
  enabled: z.boolean('flag_invalid'),
  inviterCredits: z.number('referral_invalid').int('referral_invalid').min(0, 'referral_invalid').max(100, 'referral_invalid'),
  inviteeCredits: z.number('referral_invalid').int('referral_invalid').min(0, 'referral_invalid').max(100, 'referral_invalid'),
  monthlyCap: z.number('referral_invalid').int('referral_invalid').min(0, 'referral_invalid').max(1000, 'referral_invalid').default(10),
  trigger: z.enum(REFERRAL_TRIGGERS, 'referral_invalid').default('first_export'),
};
/**
 * "Share a case": free cases for the dentist whose shared case brought in a new colleague (`users.signup_share_owner`, e-mail confirmed). Paid at the same
 * `trigger` as an invite and counted in the same `monthlyCap`; only the sharer gets them; 0 = off. One reward per new colleague: an invite code wins.
 * Settings saved before it existed get 1 (the owner's choice, 2026-11-28).
 */
const shareCreditsSchema = z.number('referral_invalid').int('referral_invalid').min(0, 'referral_invalid').max(100, 'referral_invalid').default(1);

/** Tiers: 1-5 (one per level id), ids unique, ordered by `minCases` strictly ascending, the first one starts at 0 cases. */
const engagementShape = {
  celebrations: z.boolean('flag_invalid'),
  /**
   * "Invite a colleague": both dentists get free cases when `trigger` happens to the invited dentist (they register, export their
   * first case, or make their first approved payment). A dentist who shared a case can also be rewarded when a colleague joins from
   * it. `monthlyCap` is the most rewarded invites and shared-case joins one dentist can earn per calendar month (UTC); 0 = no limit.
   * Settings saved before the cap / the trigger existed get 10 / 'first_export'.
   */
  referrals: z.strictObject({ ...referralsBase, shareCredits: shareCreditsSchema }),
  /** Device-only "getting started" checklist on the Dashboard. */
  checklist: z.boolean('flag_invalid'),
  /** Device-only "Your practice in <month>" card on the Dashboard. */
  monthlySummary: z.boolean('flag_invalid'),
  levels: z.strictObject({
    enabled: z.boolean('flag_invalid'),
    tiers: z
      .array(levelTierSchema, 'level_invalid')
      .min(1, 'level_invalid')
      .max(LEVEL_IDS.length, 'level_invalid')
      .refine(
        (tiers) =>
          tiers[0]?.minCases === 0 &&
          tiers.every((t, i) => i === 0 || t.minCases > tiers[i - 1]!.minCases) &&
          new Set(tiers.map((t) => t.id)).size === tiers.length,
        'level_invalid',
      ),
  }),
  /** Streak and weekly goal: settings saved before they existed get the defaults (so an older stored value, or an older console's save, still parses). */
  streak: streakSettingsSchema.default(DEFAULT_STREAK_SETTINGS),
  weeklyGoal: weeklyGoalSettingsSchema.default(DEFAULT_WEEKLY_GOAL_SETTINGS),
};
export const engagementSettingsSchema = z.strictObject(engagementShape);
export type EngagementSettings = z.infer<typeof engagementSettingsSchema>;

/**
 * The body the console may send for PUT /v1/admin/settings/engagement: the same as {@link engagementSettingsSchema}, except that `streak` and
 * `weeklyGoal` (and `referrals.shareCredits`) may be MISSING (an older console tab does not know them). Missing means "keep what is stored"; the server fills them in before
 * saving (it must not turn a missing key into the defaults, which would wipe the owner's streak and weekly-goal choices).
 */
export const engagementSettingsPutSchema = z.strictObject({
  ...engagementShape,
  // An older console tab does not know the share reward: missing = keep what is stored (never the default, which could switch an owner's 0 back on).
  referrals: z.strictObject({ ...referralsBase, shareCredits: shareCreditsSchema.unwrap().optional() }),
  streak: streakSettingsSchema.optional(),
  weeklyGoal: weeklyGoalSettingsSchema.optional(),
});
export type EngagementSettingsPut = z.infer<typeof engagementSettingsPutSchema>;

export const DEFAULT_ENGAGEMENT_SETTINGS: EngagementSettings = {
  celebrations: true,
  referrals: { enabled: true, inviterCredits: 2, inviteeCredits: 0, monthlyCap: 10, trigger: 'first_export', shareCredits: 1 },
  checklist: true,
  monthlySummary: true,
  levels: {
    enabled: true,
    tiers: [
      { id: 'bronze', name: { en: 'Bronze', ar: 'برونزي' }, minCases: 0, giftCredits: 0 },
      { id: 'silver', name: { en: 'Silver', ar: 'فضي' }, minCases: 25, giftCredits: 2 },
      { id: 'gold', name: { en: 'Gold', ar: 'ذهبي' }, minCases: 100, giftCredits: 5 },
    ],
  },
  streak: DEFAULT_STREAK_SETTINGS,
  weeklyGoal: DEFAULT_WEEKLY_GOAL_SETTINGS,
};

/** What the dentist's level is for `cases` charged cases: the highest tier reached, and the next one (null at the top). */
export function levelFor(cases: number, tiers: readonly LevelTier[]): { current: LevelTier | null; next: LevelTier | null } {
  let current: LevelTier | null = null;
  let next: LevelTier | null = null;
  for (const t of tiers) {
    if (cases >= t.minCases) current = t;
    else if (next === null) next = t;
  }
  return { current, next };
}

/** Body validators for PUT /v1/admin/settings/:group. */
export const settingsGroupSchemas = {
  payments: paymentsSettingsSchema,
  trial: trialSettingsSchema,
  rules: rulesSettingsSchema,
  features: globalFeaturesSchema,
  registration: registrationSettingsSchema,
  support: supportSettingsSchema,
  legal: legalInputSchema,
  maintenance: maintenanceSettingsSchema,
  credits: creditsSettingsSchema,
  engagement: engagementSettingsSchema,
} as const;

/** Response of GET /v1/admin/settings. */
export interface SettingsResponse {
  payments: PaymentsSettings & { instapay: { qrUrl: string | null } };
  trial: TrialSettings;
  rules: RulesSettings;
  features: GlobalFeatures;
  registration: RegistrationSettings;
  support: SupportSettings;
  legal: LegalSettings;
  maintenance: MaintenanceSettings;
  credits: CreditsSettings;
  engagement: EngagementSettings;
}

/**
 * What a role that may only look at the feature switches (`settings.features`, the Developer) gets from GET /v1/admin/settings instead of the whole response: the
 * switches and nothing else (no payment numbers, no QR, no legal text). `restricted` tells the console to show only that screen, read-only.
 */
export interface SettingsFeaturesOnlyResponse {
  restricted: true;
  features: GlobalFeatures;
}

/** Response of GET /v1/app-config (public, no login). */
export interface AppConfigResponse {
  registrationOpen: boolean;
  /** When true, /v1/sync answers 403 'email_unverified' until the dentist verifies their email. */
  emailVerificationRequired: boolean;
  maintenance: MaintenanceSettings;
  support: SupportSettings;
  legalVersion: number;
  globalFeatures: GlobalFeatures;
  /** Celebrations switch and loyalty levels (the app shows the badge and progress only when `levels.enabled`). */
  engagement: EngagementSettings;
  /** How often an open app asks "did anything change?" (ms, already inside the allowed range). An answer remembered from before it existed lacks it: the app then uses PULSE_DEFAULT_MS (see pulseIntervalMs). */
  pulseEveryMs?: number;
  /** Public Google OAuth client id for the Drive backup (a public value, safe to expose); null = Drive backup is not set up on this server. */
  driveClientId?: string | null;
  /** The payment screenshot is read by an AI service on the server: the owner's reading switch is on AND a reader is available. false/missing = the classic typed flow. */
  paymentsRead?: boolean;
}

/** Response of GET /v1/legal/:doc (public). */
export interface LegalDocResponse {
  en: string;
  ar: string;
  version: number;
}
