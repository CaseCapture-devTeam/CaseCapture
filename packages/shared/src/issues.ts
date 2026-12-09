import { z } from 'zod';

/**
 * ISSUES: the app reports its own troubles (slow or failed syncs, crashes, a video that could not be made, a dentist's "Report a problem"), and the Owner Console groups them.
 * PRIVACY (rule 7 in CLAUDE.md): a report carries numbers, kinds, the app's own error text (scrubbed), device type, build and the account id. NEVER a patient's name, a photo, a case,
 * a Google e-mail or an address with an id. The browser scrubs before it sends ({@link scrubText}), the server scrubs again, and Cloudflare's own request facts (country, region,
 * internet provider, data center) are added by the server: no IP address is ever stored.
 */

// ---------------------------------------------------------------- vocabulary

export const ISSUE_KINDS = ['sync_slow', 'sync_failed', 'requests_failing', 'app_error', 'update_failed', 'video_failed', 'pictures_stuck', 'user_report'] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];

export const ISSUE_STATUSES = ['new', 'watching', 'fixed'] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

/** The kinds of request the sync makes (our server and Google Drive). `lock` is a wait, not a request, so it never appears. */
export const ISSUE_REQUEST_KINDS = ['list', 'details', 'download', 'upload', 'write', 'token', 'refresh', 'server', 'other'] as const;
export type IssueRequestKind = (typeof ISSUE_REQUEST_KINDS)[number];

/** A request's answer in short words (never a body, never an address). */
export const REQUEST_REASONS = ['ok', 'rate_limited', 'sign_in_expired', 'not_found', 'google_problem', 'our_server_problem', 'refused', 'timed_out', 'no_connection', 'cancelled', 'drive_full', 'other'] as const;
export type RequestReason = (typeof REQUEST_REASONS)[number];

export const ISSUE_FORM_FACTORS = ['phone', 'tablet', 'pc', 'unknown'] as const;
export type IssueFormFactor = (typeof ISSUE_FORM_FACTORS)[number];

/** A request is "slow" above this (ms); one to our own server above {@link ISSUE_SLOW_SERVER_MS}. */
export const ISSUE_SLOW_MS = 5_000;
export const ISSUE_SLOW_SERVER_MS = 2_000;
/** The response-time buckets of the daily tally (upper edges in ms; one more bucket above the last). 10 buckets in all. */
export const ISSUE_HIST_EDGES = [100, 200, 400, 800, 1_500, 3_000, 5_000, 10_000, 30_000] as const;
export const ISSUE_HIST_BUCKETS = ISSUE_HIST_EDGES.length + 1;

export const ISSUE_NOTE_MAX = 500;
export const ISSUE_OWNER_NOTE_MAX = 1_000;
export const ISSUE_FACTS_MAX_BYTES = 16 * 1024;
export const ISSUE_BATCH_MAX = 10;
/** Most reports one device may send in a day (a "Report a problem" of the dentist counts apart: {@link ISSUE_USER_REPORTS_PER_DAY}). */
export const ISSUE_DEVICE_DAILY_MAX = 20;
export const ISSUE_USER_REPORTS_PER_DAY = 5;
/** Reports are kept this long (days); a dentist's own report longer. */
export const ISSUE_RETENTION_DAYS = 30;
export const ISSUE_USER_REPORT_RETENTION_DAYS = 90;
/** The device drops a report it could not send after this long (days). */
export const ISSUE_OUTBOX_MAX_DAYS = 7;

/** A signature is a short stable key: `sync.slow.send`, `video.recorder_failed:EncodingError`, `app.error:TypeError:a1b2c3`. */
export const ISSUE_SIGNATURE_RE = /^[a-z][a-zA-Z0-9_.:-]{2,79}$/;

// ---------------------------------------------------------------- builds

/**
 * The time inside a build id ("<git sha>-<time in base 36>", made by scripts/deploy.mjs), or null for anything that is not one. Two builds can be ordered by it,
 * which is how "this came back on a newer build" is decided.
 */
export function buildTimeOf(build: string | null | undefined): number | null {
  if (!build) return null;
  const m = /-([0-9a-z]{6,10})$/.exec(build);
  if (!m) return null;
  const t = parseInt(m[1]!, 36);
  return Number.isFinite(t) && t > Date.UTC(2020, 0, 1) && t < Date.UTC(2100, 0, 1) ? t : null;
}

// ---------------------------------------------------------------- scrubbing

const MASK_EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const MASK_URL = /\b(?:https?|wss?|blob|data|file):[^\s"'<>)]*/gi;
const MASK_DIGITS = /\+?[0-9٠-٩۰-۹][0-9٠-٩۰-۹ ()-]{6,}[0-9٠-٩۰-۹]|[0-9٠-٩۰-۹]{6,}/g;
const MASK_LONG_KEY = /\b[A-Za-z0-9_-]{24,}\b/g;
const MASK_ID12 = /\b(?=[A-Za-z0-9]{12}\b)(?=[A-Za-z0-9]*[0-9])(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{12}\b/g;
const MASK_BEARER = /\b(?:Bearer|Basic)\s+\S+/gi;

/**
 * Makes a piece of the app's own text safe to keep: e-mails, addresses, runs of 6 or more digits (phone numbers, file numbers), long keys and 12-character ids are
 * replaced by a marker, and the rest is cut to `max` characters. It cannot know a name: the reports never include any text a dentist typed (except the note of "Report a
 * problem", which the dentist reads before it is sent). Pure and idempotent.
 */
export function scrubText(input: unknown, max = 200): string {
  const text = typeof input === 'string' ? input : input instanceof Error ? input.message : String(input ?? '');
  return text
    .replace(MASK_BEARER, '[secret]')
    .replace(MASK_EMAIL, '[email]')
    .replace(MASK_URL, '[link]')
    .replace(MASK_DIGITS, '[digits]')
    .replace(MASK_LONG_KEY, '[key]')
    .replace(MASK_ID12, '[id]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Does the text still look like it holds something that must not leave the device? (The server refuses to keep such a string as it is: it masks it.) */
export function looksUnsafe(text: string): boolean {
  return scrubText(text, Number.MAX_SAFE_INTEGER) !== text.replace(/\s+/g, ' ').trim();
}

/** Scrubs every string inside a JSON-like value (keys stay), to a depth and size limit. Numbers, booleans and null pass. */
export function scrubDeep(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrubText(value, 200);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (depth >= 6) return null;
  if (Array.isArray(value)) return value.slice(0, 60).map((v) => scrubDeep(v, depth + 1));
  if (typeof value === 'object' && value !== undefined) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 60)) out[k.slice(0, 40)] = scrubDeep(v, depth + 1);
    return out;
  }
  return null;
}

/** A tiny stable 6-character hash of a text (FNV-1a), for the end of a signature. */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(6, '0').slice(0, 6);
}

// ---------------------------------------------------------------- what a device sends

const word = (max: number) => z.string().trim().min(1).max(max);

/** What kind of device this is: safe words only. */
export const issueDeviceSchema = z.strictObject({
  /** "Chrome 141". */
  browser: word(40),
  /** "Android 12", "Windows 10 or 11". */
  os: word(40),
  formFactor: z.enum(ISSUE_FORM_FACTORS),
  /** Running as an installed app (true), in a tab (false), or unknown (null). */
  installed: z.boolean().nullable(),
  /** `navigator.connection.effectiveType` when the browser says it ("4g"), else null. */
  netType: z.string().regex(/^[a-z0-9-]{2,8}$/).nullable(),
  storageUsedMb: z.number().int().min(0).max(10_000_000).optional(),
  storageQuotaMb: z.number().int().min(0).max(100_000_000).optional(),
  cases: z.number().int().min(0).max(1_000_000).optional(),
  photos: z.number().int().min(0).max(10_000_000).optional(),
  lang: z.enum(['en', 'ar']).optional(),
});
export type IssueDevice = z.infer<typeof issueDeviceSchema>;

/** The facts of one report: a JSON object of at most 16 KB (what exactly depends on the kind). */
export const issueFactsSchema = z.record(z.string().max(40), z.unknown()).refine((v) => JSON.stringify(v).length <= ISSUE_FACTS_MAX_BYTES, 'facts_too_big');

export const issueReportItemSchema = z.strictObject({
  /** Made on the device, so a send that is repeated after a lost answer is stored once. */
  id: z.uuid(),
  kind: z.enum(ISSUE_KINDS),
  signature: z.string().regex(ISSUE_SIGNATURE_RE),
  /** When it happened on the device (ms). */
  at: z.number().int().min(0).max(9_999_999_999_999),
  facts: issueFactsSchema,
  /** Only for `user_report`: what the dentist wrote. */
  note: z.string().max(ISSUE_NOTE_MAX).optional(),
});
export type IssueReportItem = z.infer<typeof issueReportItemSchema>;

const issueCount = z.number().int().min(0).max(10_000_000);
const issueCodes = z.record(z.string().regex(/^[a-z0-9_]{1,24}$/), issueCount).refine((r) => Object.keys(r).length <= 16, 'too_many_codes');

/** One request kind on one day on one device: how many, how many failed, how many were slow, a response-time histogram, and the failures by status / reason. */
export const issueTallyKindSchema = z.strictObject({
  n: issueCount,
  failed: issueCount,
  slow: issueCount,
  hist: z.array(issueCount).length(ISSUE_HIST_BUCKETS),
  codes: issueCodes,
});
export type IssueTallyKind = z.infer<typeof issueTallyKindSchema>;

export const issueTallySchema = z.strictObject({
  /** The UTC day, "2026-10-19". */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  kinds: z.partialRecord(z.enum(ISSUE_REQUEST_KINDS), issueTallyKindSchema),
});
export type IssueTally = z.infer<typeof issueTallySchema>;

/** Body of POST /v1/issues. The totals of a day are ABSOLUTE (the newest replaces the older), so a repeated send changes nothing. */
export const postIssuesBodySchema = z
  .strictObject({
    deviceId: z.uuid(),
    build: z.string().trim().min(1).max(80).nullable(),
    device: issueDeviceSchema,
    reports: z.array(issueReportItemSchema).max(ISSUE_BATCH_MAX).default([]),
    tallies: z.array(issueTallySchema).max(3).default([]),
  })
  .refine((b) => b.reports.length > 0 || b.tallies.length > 0, 'nothing_to_send');
export type PostIssuesBody = z.infer<typeof postIssuesBodySchema>;

export interface PostIssuesAnswer {
  /** Reports stored (a repeated one counts: it is already there). */
  accepted: number;
  /** Reports left out because the device sent too many today. */
  dropped: number;
}

// ---------------------------------------------------------------- the console

export const issuesListQuerySchema = z.object({
  kind: z.enum(ISSUE_KINDS).optional(),
  status: z.enum(ISSUE_STATUSES).optional(),
  build: z.string().trim().min(1).max(80).optional(),
  formFactor: z.enum(ISSUE_FORM_FACTORS).optional(),
  days: z.coerce.number().int().min(1).max(90).default(7),
  q: z.string().trim().max(80).optional(),
});
export type IssuesListQuery = z.infer<typeof issuesListQuerySchema>;

export const ISSUE_BREAKDOWN_DIMS = ['provider', 'region', 'colo', 'formFactor', 'os', 'browser', 'kind', 'status'] as const;
export type IssueBreakdownDim = (typeof ISSUE_BREAKDOWN_DIMS)[number];

export const issuesExportQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(90).default(30) });
export const issuesOverviewQuerySchema = z.object({ days: z.enum(['7', '30']).default('7').transform((v) => Number(v) as 7 | 30) });
export const issuesDrillQuerySchema = z.object({
  dim: z.enum(ISSUE_BREAKDOWN_DIMS),
  value: z.string().trim().min(1).max(120),
  days: z.enum(['7', '30']).default('7').transform((v) => Number(v) as 7 | 30),
});

export const issuePatchSchema = z
  .strictObject({
    status: z.enum(ISSUE_STATUSES).optional(),
    fixedBuild: z.string().trim().min(1).max(80).nullable().optional(),
    ownerNote: z.string().trim().max(ISSUE_OWNER_NOTE_MAX).nullable().optional(),
  })
  .refine((b) => b.status !== undefined || b.fixedBuild !== undefined || b.ownerNote !== undefined, 'nothing_to_change');
export type IssuePatch = z.infer<typeof issuePatchSchema>;

export interface IssueGroup {
  signature: string;
  kind: IssueKind;
  status: IssueStatus;
  firstSeen: number;
  lastSeen: number;
  reports: number;
  dentists: number;
  devices: number;
  lastBuild: string | null;
  fixedBuild: string | null;
  ownerNote: string | null;
  /** When a "fixed" group was opened again by a report from a newer build. */
  reopenedAt: number | null;
}

export interface IssueNetwork {
  country: string | null;
  region: string | null;
  asn: number | null;
  asOrg: string | null;
  colo: string | null;
  http: string | null;
  netType: string | null;
}

export interface IssueReportRow extends IssueNetwork {
  id: string;
  kind: IssueKind;
  signature: string;
  build: string | null;
  formFactor: IssueFormFactor;
  os: string | null;
  browser: string | null;
  installed: boolean | null;
  createdAt: number;
  occurredAt: number;
  note: string | null;
  dentist: { id: string; name: string } | null;
}

export interface IssueReportFull extends IssueReportRow {
  device: Record<string, unknown>;
  facts: Record<string, unknown>;
}

export interface IssuesListResponse {
  tiles: { newGroups7d: number; dentistsAffected: number; topFormFactor: IssueFormFactor | null; reportsToday: number };
  groups: IssueGroup[];
}

export interface IssueDetailResponse {
  group: IssueGroup;
  sample: IssueReportFull | null;
  reports: IssueReportRow[];
}

/** One cell of a breakdown: how many requests, how many failed and how many were slow. */
export interface BreakdownCell {
  /** The value asked for in a drill-down (`36935`, `EG`, `CAI`, `phone`, `upload`, `503` ...). */
  value: string;
  /** What to show (`Vodafone Egypt (AS36935)`). */
  label: string;
  requests: number;
  failed: number;
  slow: number;
  /** Dentists with at least one failed request in the cell (a minimum when the tally holds it only per device). */
  devices: number;
}

export interface KindTiming {
  kind: IssueRequestKind;
  requests: number;
  failed: number;
  slow: number;
  p50Ms: number | null;
  p95Ms: number | null;
}

/** "Where is it worst": the one place the failure rate stands out most. The sentence itself is built in the Console in the dentist's language. */
export interface WorstPlace {
  dim: Exclude<IssueBreakdownDim, 'kind' | 'status'>;
  value: string;
  label: string;
  rate: number;
  elsewhereRate: number;
  /** rate / elsewhereRate (Infinity is sent as 999). */
  times: number;
  topKind: IssueRequestKind | null;
  topReason: string | null;
  /** The build most of its failures came on, and the earliest one in the period. */
  sinceBuild: string | null;
  failed: number;
}

export interface IssuesOverviewResponse {
  days: 7 | 30;
  totals: { requests: number; failed: number; slow: number; devices: number; reports: number; previous: { requests: number; failed: number; slow: number } };
  byKind: KindTiming[];
  breakdowns: Record<Exclude<IssueBreakdownDim, 'kind'>, BreakdownCell[]>;
  worst: WorstPlace | null;
}

export interface IssuesDrillResponse {
  reports: IssueReportRow[];
  dentists: { id: string; name: string; reports: number; failedRequests: number }[];
}

/** Estimated percentile of a histogram of {@link ISSUE_HIST_EDGES} buckets (the middle of the bucket it falls in); null when empty. */
export function histPercentile(hist: readonly number[], p: number): number | null {
  const total = hist.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  const target = Math.max(1, Math.ceil(total * p));
  let seen = 0;
  for (let i = 0; i < hist.length; i++) {
    seen += hist[i] ?? 0;
    if (seen >= target) {
      const lo = i === 0 ? 0 : ISSUE_HIST_EDGES[i - 1]!;
      const hi = i < ISSUE_HIST_EDGES.length ? ISSUE_HIST_EDGES[i]! : lo * 2;
      return Math.round((lo + hi) / 2);
    }
  }
  return null;
}

/** Which bucket a response time falls in. */
export function histBucket(ms: number): number {
  const i = ISSUE_HIST_EDGES.findIndex((edge) => ms < edge);
  return i === -1 ? ISSUE_HIST_EDGES.length : i;
}
