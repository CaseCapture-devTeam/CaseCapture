import type { BreakdownCell, IssueBreakdownDim, IssueGroup, IssueKind, WorstPlace } from '@casecapture/shared';
import { buildTimeOf } from '@casecapture/shared';

/**
 * The pure parts of the Owner Console "Issues" tab: which plain-words explanation a group gets, the sentence that says where it is worst, the rates and the sort. No screen here.
 */

/** The ids of the explanation rows. Each has `console.issues.explain.<id>.{meaning,cause,action}`. */
export const EXPLAIN_IDS = [
  'sync_slow',
  'sync_timeout',
  'sync_rate_limited',
  'sync_auth',
  'sync_drive_full',
  'sync_pictures',
  'sync_some_failed',
  'sync_server',
  'sync_other',
  'requests_failing',
  'app_error',
  'update_failed',
  'update_recovered',
  'video_failed',
  'video_picture_failed',
  'pictures_stuck',
  'photo_sorter',
  'user_report',
  'unknown',
] as const;
type ExplainId = (typeof EXPLAIN_IDS)[number];

export interface Explanation {
  id: ExplainId;
  /** Words to put into the sentences (`{{stage}}`, `{{requestKind}}`, `{{reason}}`, `{{name}}`). Each is a key of the translator or a plain word. */
  vars: { stage?: string; requestKind?: string; reason?: string; name?: string };
}

const STAGES = ['token', 'folder', 'look', 'early', 'restore', 'repair', 'tidy', 'send'];

/** Which explanation a signature gets, by rule (the signatures are made by the app: see features/issues/collect.ts). */
export function explain(signature: string, kind: IssueKind): Explanation {
  let m: RegExpExecArray | null;
  if ((m = /^sync\.slow\.([a-z_]+)$/.exec(signature))) return { id: 'sync_slow', vars: { stage: STAGES.includes(m[1]!) ? m[1] : 'send' } };
  if ((m = /^sync\.failed\.(.+)$/.exec(signature))) {
    const e = m[1]!;
    if (/^timeout/.test(e) || e === 'timed_out') return { id: 'sync_timeout', vars: { reason: e } };
    if (e === 'rate_limited') return { id: 'sync_rate_limited', vars: {} };
    if (/^auth|^sign_in/.test(e)) return { id: 'sync_auth', vars: {} };
    if (e === 'drive_full' || e === 'full') return { id: 'sync_drive_full', vars: {} };
    if (/^pictures/.test(e)) return { id: 'sync_pictures', vars: {} };
    if (e === 'some_cases_failed' || e === 'some_failed') return { id: 'sync_some_failed', vars: {} };
    if (/^server_\d+$/.test(e) || /^our_server/.test(e)) return { id: 'sync_server', vars: { reason: e } };
    return { id: 'sync_other', vars: { reason: e } };
  }
  if ((m = /^requests\.failing\.([a-z]+)\.([a-z0-9_]+)$/.exec(signature))) return { id: 'requests_failing', vars: { requestKind: m[1], reason: m[2] } };
  if ((m = /^app\.error:([A-Za-z0-9_]+):/.exec(signature))) return { id: 'app_error', vars: { name: m[1] } };
  if (signature === 'update.failed') return { id: 'update_failed', vars: {} };
  if (signature.startsWith('update.recovered')) return { id: 'update_recovered', vars: {} };
  if (signature.startsWith('video.picture_failed')) return { id: 'video_picture_failed', vars: {} };
  if (signature.startsWith('video.failed')) return { id: 'video_failed', vars: {} };
  if (signature === 'pictures.stuck') return { id: 'pictures_stuck', vars: {} };
  if (signature.startsWith('photos.sorter')) return { id: 'photo_sorter', vars: {} };
  if (signature === 'user.report') return { id: 'user_report', vars: {} };
  const byKind: Partial<Record<IssueKind, ExplainId>> = { app_error: 'app_error', update_failed: 'update_failed', video_failed: 'video_failed', pictures_stuck: 'pictures_stuck', user_report: 'user_report', requests_failing: 'requests_failing', sync_slow: 'sync_slow', sync_failed: 'sync_other' };
  return { id: byKind[kind] ?? 'unknown', vars: {} };
}

/** A rate as a percentage with one decimal below 10 %, none above ("0.4%", "12%"); a dash when there is nothing to divide. */
export function rateText(part: number, whole: number, lang: string): string {
  if (whole <= 0) return '—';
  const pct = (part / whole) * 100;
  const digits = pct > 0 && pct < 10 ? 1 : 0;
  return `${new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(pct)}%`;
}

/** A rate that is already a fraction (0.1 = 10 %), written like {@link rateText}. */
export const fractionText = (fraction: number, lang: string): string => rateText(Math.round(fraction * 1_000_000), 1_000_000, lang);

/** "6×" / "٦×" (a multiplier, never more than 99). */
export function timesText(times: number, lang: string): string {
  const n = Math.min(99, Math.round(times * 10) / 10);
  return `${new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { maximumFractionDigits: 1 }).format(n)}×`;
}

/** How the number of requests moved against the period before, as a signed percent; null when there was nothing before. */
export function changePercent(now: number, before: number): number | null {
  if (before <= 0) return null;
  return Math.round(((now - before) / before) * 100);
}

/** The dimension of a worst place, as the key of the sentence "on {{place}}". */
const WORST_DIM_KEY: Record<WorstPlace['dim'], string> = {
  provider: 'provider',
  region: 'region',
  colo: 'colo',
  formFactor: 'formFactor',
  os: 'os',
  browser: 'browser',
};

/** The breakdowns the Console shows, in the order of the page. */
export const BREAKDOWN_ORDER: readonly Exclude<IssueBreakdownDim, 'kind'>[] = ['provider', 'region', 'colo', 'formFactor', 'os', 'browser', 'status'];

/** A cell's failure rate (0 to 1), or null when there are no requests. */
export const cellRate = (c: Pick<BreakdownCell, 'requests' | 'failed'>): number | null => (c.requests > 0 ? c.failed / c.requests : null);

/** The groups, newest activity first; new before watching before fixed when `byStatus`. */
export function sortGroups(groups: readonly IssueGroup[], byStatus = false): IssueGroup[] {
  const rank = { new: 0, watching: 1, fixed: 2 } as const;
  return [...groups].sort((a, b) => (byStatus ? rank[a.status] - rank[b.status] : 0) || b.lastSeen - a.lastSeen);
}

/** The builds a group has been seen on, as the time inside each build id (for "came back on a newer build"). */
export const buildIsNewer = (a: string | null, b: string | null): boolean => {
  const x = buildTimeOf(a);
  const y = buildTimeOf(b);
  return x !== null && y !== null && x > y;
};

/** A short readable build ("3b1d8cd8"): the git part of a build id. */
export const shortBuild = (build: string | null): string => (build ? build.split('-')[0]!.slice(0, 12) : '—');

/** The value of a region cell for the screen ("EG|Cairo" -> "Cairo, EG"). */
export function regionLabel(value: string): string {
  const [country, region] = value.split('|');
  return region ? `${region}, ${country}` : (country ?? value);
}
