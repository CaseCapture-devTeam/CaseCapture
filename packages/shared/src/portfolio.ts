import { z } from 'zod';
import { SPECIALTY_ID_RE } from './profile.js';

/**
 * PUBLIC PORTFOLIO. A dentist who has finished 10 cases may put the HIGHLIGHTS of cases that are completely treated on a public page
 * (`/dr/<handle>`): before and after pictures, a short title, the plan in plain words and what was done. Never the patient's name, age, file number, phone
 * or notes. This is the project's fourth stated exception to "patient data stays on the dentist's device": what the dentist chose is kept READABLE on our
 * server, for each case only after the dentist ticked "The patient agreed to show this case in public", and it is removed at once when the dentist takes
 * it down or deletes the account. The device builds what is sent from an allow-list; the server never receives anything else.
 */

/** Cases a dentist must have finished before the portfolio opens (the same count the loyalty levels use). The owner can change it in the Console. */
export const PORTFOLIO_UNLOCK_CASES = 10;
export const PORTFOLIO_UNLOCK_MIN = 1;
export const PORTFOLIO_UNLOCK_MAX = 100;
/** The most cases on one page, the most pictures on one case, the largest picture, the most text on one case. */
export const PORTFOLIO_MAX_CASES = 12;
export const PORTFOLIO_MAX_PICTURES = 4;
export const PORTFOLIO_PICTURE_MAX_BYTES = 350 * 1024;
export const PORTFOLIO_TEXT_MAX = 4000;
/** The longest side of a picture the device sends, and its quality. */
export const PORTFOLIO_PICTURE_LONG_SIDE = 1280;
export const PORTFOLIO_PICTURE_QUALITY = 0.8;
/** The address can be changed at most once in this many days; the old address is kept free for its owner and taken by nobody for as long. */
export const PORTFOLIO_HANDLE_CHANGE_DAYS = 30;
/** Per account, per day: the most pages created / cases added (a guard against a runaway script). */
export const PORTFOLIO_TITLE_MAX = 80;

/** Where the web app and the API put this page. */
export const PORTFOLIO_PUBLIC_PATH = '/dr/';

// ---------------------------------------------------------------- the address

export const PORTFOLIO_HANDLE_MIN = 3;
export const PORTFOLIO_HANDLE_MAX = 30;
/** Lower-case letters, digits and single hyphens inside; 3 to 30 characters. */
export const PORTFOLIO_HANDLE_RE = /^[a-z0-9](?:-?[a-z0-9]){2,29}$/;

/** Words nobody may take: the app's own routes and obvious names. */
export const PORTFOLIO_RESERVED_HANDLES: readonly string[] = [
  'admin', 'administrator', 'api', 'app', 'apps', 'assets', 'auth', 'billing', 'blog', 'case', 'cases', 'casecapture', 'console', 'dashboard', 'doctor', 'dr', 'help', 'home',
  'legal', 'login', 'logout', 'menu', 'new', 'null', 'owner', 'p', 'portfolio', 'pricing', 'privacy', 'register', 's', 'settings', 'share', 'signin', 'signup', 'staff', 'status',
  'support', 'team', 'terms', 'test', 'undefined', 'unsubscribe', 'wallet', 'www', 'about', 'contact', 'root', 'system', 'official', 'security', 'billing', 'public', 'static',
];

export type PortfolioHandleProblem = 'too_short' | 'too_long' | 'bad_characters' | 'reserved';

/** Why this address cannot be used, or null when its shape is fine (it may still be taken by someone else). */
export function portfolioHandleProblem(raw: string): PortfolioHandleProblem | null {
  if (raw.length < PORTFOLIO_HANDLE_MIN) return 'too_short';
  if (raw.length > PORTFOLIO_HANDLE_MAX) return 'too_long';
  if (!PORTFOLIO_HANDLE_RE.test(raw)) return 'bad_characters';
  if (PORTFOLIO_RESERVED_HANDLES.includes(raw)) return 'reserved';
  return null;
}

/** An address suggested from a name: "Dr. Layla Mansour" becomes "layla-mansour". Never longer than 30, never reserved. Returns '' when nothing usable is left. */
export function suggestPortfolioHandle(name: string): string {
  const ascii = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(dr|doctor|prof)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, PORTFOLIO_HANDLE_MAX)
    .replace(/-+$/g, '');
  return portfolioHandleProblem(ascii) === null ? ascii : '';
}

export const portfolioHandleSchema = z
  .string('handle_invalid')
  .trim()
  .toLowerCase()
  .superRefine((v, ctx) => {
    const problem = portfolioHandleProblem(v);
    if (problem) ctx.addIssue({ code: 'custom', message: `handle_${problem}` });
  });

// ---------------------------------------------------------------- one case's highlights

const lineText = z.string('line_invalid').trim().min(1, 'line_invalid').max(220, 'line_invalid');
/** One plain-words line as the device wrote it, in English and / or Arabic. */
export const portfolioLineSchema = z
  .object({ en: lineText.optional(), ar: lineText.optional() })
  .strict()
  .refine((l) => l.en !== undefined || l.ar !== undefined, 'line_invalid');
export type PortfolioLine = z.infer<typeof portfolioLineSchema>;

export const portfolioHighlightsSchema = z.object({ plan: z.array(portfolioLineSchema).max(10), done: z.array(portfolioLineSchema).max(10) }).strict();
export type PortfolioHighlights = z.infer<typeof portfolioHighlightsSchema>;

/** The characters of text one case holds (title and every line). */
export function portfolioTextLength(title: string, h: PortfolioHighlights): number {
  let n = title.length;
  for (const l of [...h.plan, ...h.done]) n += (l.en?.length ?? 0) + (l.ar?.length ?? 0);
  return n;
}

export const PORTFOLIO_PICTURE_ROLES = ['before', 'after', 'other'] as const;
export type PortfolioPictureRole = (typeof PORTFOLIO_PICTURE_ROLES)[number];

/** "2026-10": the month of the case, never a day. */
export const PORTFOLIO_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const PORTFOLIO_CASE_REF_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** What the device sends for ONE case (the `meta` part of the upload; the pictures are the other parts, in the order of `pictures`). */
export const portfolioCaseBodySchema = z
  .object({
    caseRef: z.string('case_ref_invalid').toLowerCase().regex(PORTFOLIO_CASE_REF_RE, 'case_ref_invalid'),
    title: z.string('title_invalid').trim().min(2, 'title_invalid').max(PORTFOLIO_TITLE_MAX, 'title_invalid'),
    specialty: z.string('specialty_invalid').regex(SPECIALTY_ID_RE, 'specialty_invalid'),
    month: z.string('month_invalid').regex(PORTFOLIO_MONTH_RE, 'month_invalid'),
    highlights: portfolioHighlightsSchema,
    /** The dentist ticked "The patient agreed to show this case in public". Anything but `true` is refused. */
    consent: z.literal(true, 'consent_required'),
    pictures: z.array(z.object({ role: z.enum(PORTFOLIO_PICTURE_ROLES, 'role_invalid') }).strict()).min(2, 'pair_required').max(PORTFOLIO_MAX_PICTURES, 'too_many_pictures'),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (portfolioTextLength(b.title, b.highlights) > PORTFOLIO_TEXT_MAX) ctx.addIssue({ code: 'custom', path: ['highlights'], message: 'text_too_long' });
    const roles = b.pictures.map((p) => p.role);
    if (roles.filter((r) => r === 'before').length !== 1 || roles.filter((r) => r === 'after').length !== 1) ctx.addIssue({ code: 'custom', path: ['pictures'], message: 'pair_required' });
  });
export type PortfolioCaseBody = z.infer<typeof portfolioCaseBodySchema>;

/** Change a case's title or its place. */
export const portfolioCasePatchSchema = z
  .object({
    title: z.string('title_invalid').trim().min(2, 'title_invalid').max(PORTFOLIO_TITLE_MAX, 'title_invalid').optional(),
    position: z.number('position_invalid').int().min(0).max(PORTFOLIO_MAX_CASES - 1).optional(),
  })
  .strict()
  .refine((b) => b.title !== undefined || b.position !== undefined, 'nothing_to_change');
export type PortfolioCasePatch = z.infer<typeof portfolioCasePatchSchema>;

// ---------------------------------------------------------------- the page

const shortText = (max: number) => z.string('text_invalid').trim().max(max, 'text_invalid');
const whatsappRe = /^\+?\d{6,19}$/;

/** Create (`handle` required) or change the page. The identity lines are what the device took from the profile at publish time, edited there. */
export const portfolioPageBodySchema = z
  .object({
    handle: portfolioHandleSchema.optional(),
    name: shortText(60).min(2, 'name_invalid'),
    clinic: shortText(80).default(''),
    city: shortText(60).default(''),
    specialty: z.string('specialty_invalid').regex(SPECIALTY_ID_RE, 'specialty_invalid').nullable().default(null),
    /** "Show a WhatsApp button". `whatsapp` is the clinic number from Settings; the server keeps it only while the button is on. */
    whatsappOn: z.boolean('flag_invalid').default(false),
    whatsapp: z.string('whatsapp_invalid').trim().regex(whatsappRe, 'whatsapp_invalid').nullable().default(null),
    published: z.boolean('flag_invalid').default(true),
  })
  .strict()
  .refine((b) => !b.whatsappOn || b.whatsapp !== null, { path: ['whatsapp'], message: 'whatsapp_required' });
export type PortfolioPageBody = z.infer<typeof portfolioPageBodySchema>;

export interface PortfolioPictureDto {
  /** The storage key; the picture is `GET /v1/public/portfolio/<handle>/pic/<key>`. */
  key: string;
  role: PortfolioPictureRole;
}

export interface PortfolioCaseDto {
  id: string;
  caseRef: string;
  position: number;
  title: string;
  specialty: string;
  month: string;
  highlights: PortfolioHighlights;
  pictures: PortfolioPictureDto[];
  consentAt: number;
  createdAt: number;
}

export interface PortfolioPageDto {
  handle: string;
  name: string;
  clinic: string;
  city: string;
  specialty: string | null;
  whatsappOn: boolean;
  whatsapp: string | null;
  published: boolean;
  /** Our team took the page down: it cannot be published again until staff allow it. */
  takenDown: boolean;
  openCount: number;
  createdAt: number;
  updatedAt: number;
  /** Earliest moment the address may be changed again (ms), or null when it may be changed now. */
  handleChangeableAt: number | null;
  cases: PortfolioCaseDto[];
  /** "Show my patient rating" is on (see `portfolioFeedbackBodySchema`). Off by default. */
  ratingOn: boolean;
  /** The numbers the device last sent (null = none yet, or fewer than 5 patients). */
  rating: PortfolioRating | null;
  /** The comments the dentist chose to show. */
  testimonials: PortfolioTestimonialDto[];
}

/** `GET /portfolio`: how far the dentist is, and the page (null before they made one). */
export interface PortfolioMineResponse {
  /** False when the owner switched the whole feature off. */
  enabled: boolean;
  unlock: { done: number; need: number; open: boolean };
  page: PortfolioPageDto | null;
}

export interface PortfolioHandleCheckResponse {
  ok: boolean;
  /** Why not: a shape problem, 'taken', or 'wait' (the address was just changed). */
  reason: PortfolioHandleProblem | 'taken' | 'wait' | null;
}

/** What anyone sees. Nothing here but the allow-listed highlights and the dentist's chosen public identity. */
export interface PublicPortfolioCase {
  id: string;
  title: string;
  specialty: string;
  month: string;
  plan: PortfolioLine[];
  done: PortfolioLine[];
  pictures: PortfolioPictureDto[];
}
export interface PublicPortfolioResponse {
  handle: string;
  name: string;
  clinic: string;
  city: string;
  specialty: string | null;
  /** The clinic number, only when the dentist switched the button on. */
  whatsapp: string | null;
  /** The owner's "Portfolios may appear on Google" setting: false = the page says `noindex`. */
  indexable: boolean;
  cases: PublicPortfolioCase[];
  /** The overall patient rating, only while the dentist's switch is on and 5 or more patients are behind it. */
  rating: PortfolioRating | null;
  /** The comments patients allowed and the dentist chose (empty unless the switch is on). */
  testimonials: PublicPortfolioTestimonial[];
}

export const PORTFOLIO_REPORT_REASONS = ['not_real', 'shows_a_person', 'misleading', 'other'] as const;
export type PortfolioReportReason = (typeof PORTFOLIO_REPORT_REASONS)[number];
export const portfolioReportBodySchema = z.object({ reason: z.enum(PORTFOLIO_REPORT_REASONS, 'reason_invalid'), caseId: z.string().max(64).optional() }).strict();

/** The error codes the web app words. */
export const PORTFOLIO_ERROR = {
  locked: 'portfolio_locked',
  gone: 'portfolio_gone',
  handleTaken: 'handle_taken',
  handleWait: 'handle_wait',
  full: 'portfolio_full',
  alreadyAdded: 'case_already_added',
  noPage: 'portfolio_no_page',
  consent: 'consent_required',
  off: 'portfolio_off',
} as const;

/** Where a visitor goes to sign up from a portfolio. */
export const PORTFOLIO_SIGNUP_SOURCE = 'portfolio';

/** The five usage events of the portfolio (see events.ts). */
export const PORTFOLIO_EVENTS = ['portfolio_open_moment', 'portfolio_case_add', 'portfolio_case_remove', 'portfolio_publish', 'portfolio_link_copy'] as const;

// ---------------------------------------------------------------- the Owner Console

/** One portfolio in the console's "Portfolios" list. */
export interface AdminPortfolioRow {
  userId: string;
  name: string;
  email: string;
  handle: string;
  cases: number;
  openCount: number;
  /** Reports nobody has dismissed yet. */
  reports: number;
  published: boolean;
  takenDown: boolean;
  updatedAt: number;
}
export interface AdminPortfoliosResponse {
  items: AdminPortfolioRow[];
}

// ---------------------------------------------------------------- patient feedback on the public page (rating badge and approved comments)

/**
 * "Show my patient rating": an OVERALL rating and the comments patients allowed, on the public page. The rating is worked out on the dentist's device from the private ratings (our server cannot read them) and sent as
 * two numbers; it is shown only from {@link PORTFOLIO_RATING_MIN_COUNT} patients on, so one angry or one friendly patient never makes a score. A comment is the patient's own words, only when the patient ticked
 * "the doctor may show my words, without my name" on the page; the dentist may shorten it, never rewrite it. It carries no name and no day (a month and a year only).
 */
export const PORTFOLIO_RATING_MIN_COUNT = 5;
export const PORTFOLIO_TESTIMONIAL_MAX = 280;
/** The most comments one page shows. */
export const PORTFOLIO_TESTIMONIALS_MAX = 6;
export const PORTFOLIO_TESTIMONIAL_SOURCE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const portfolioRatingSchema = z
  .object({
    /** 1.0 to 5.0, one decimal. */
    average: z.number('rating_invalid').min(1, 'rating_invalid').max(5, 'rating_invalid'),
    /** The number of patients it comes from. */
    count: z.number('rating_invalid').int('rating_invalid').min(PORTFOLIO_RATING_MIN_COUNT, 'rating_too_few').max(1_000_000, 'rating_invalid'),
  })
  .strict();
export type PortfolioRating = z.infer<typeof portfolioRatingSchema>;

/** The headline written for the badge: "4.8" (one decimal, a dot). */
export const formatPortfolioRating = (average: number): string => (Math.round(average * 10) / 10).toFixed(1);

export const portfolioTestimonialInputSchema = z
  .object({
    /** The id of the stored answer it came from (random, says nothing about the patient): it lets the dentist's devices tell which comments are already chosen. */
    sourceId: z.string('source_invalid').toLowerCase().regex(PORTFOLIO_TESTIMONIAL_SOURCE_RE, 'source_invalid'),
    text: z.string('text_invalid').trim().min(1, 'text_invalid').max(PORTFOLIO_TESTIMONIAL_MAX, 'text_invalid'),
    month: z.string('month_invalid').regex(PORTFOLIO_MONTH_RE, 'month_invalid'),
  })
  .strict();
export type PortfolioTestimonialInput = z.infer<typeof portfolioTestimonialInputSchema>;

/**
 * `PUT /portfolio/feedback`. `on: false` switches it off and removes the rating and every comment at once. With `on: true`: `rating` replaces the numbers (null or left out = none, e.g. fewer than 5 patients);
 * `testimonials`, when given, is the whole set of chosen comments (left out = leave the chosen ones as they are).
 */
export const portfolioFeedbackBodySchema = z
  .object({
    on: z.boolean('flag_invalid'),
    rating: portfolioRatingSchema.nullable().optional(),
    testimonials: z.array(portfolioTestimonialInputSchema).max(PORTFOLIO_TESTIMONIALS_MAX, 'too_many_testimonials').optional(),
  })
  .strict()
  .refine((b) => b.on || (b.rating == null && (b.testimonials === undefined || b.testimonials.length === 0)), { path: ['on'], message: 'feedback_off_empty' })
  .refine((b) => new Set((b.testimonials ?? []).map((t) => t.sourceId)).size === (b.testimonials ?? []).length, { path: ['testimonials'], message: 'testimonial_duplicate' });
export type PortfolioFeedbackBody = z.infer<typeof portfolioFeedbackBodySchema>;

export interface PortfolioTestimonialDto {
  id: string;
  sourceId: string;
  text: string;
  month: string;
}
/** A comment as anyone sees it: no id of an answer, no name, a month only. */
export interface PublicPortfolioTestimonial {
  id: string;
  text: string;
  month: string;
}
