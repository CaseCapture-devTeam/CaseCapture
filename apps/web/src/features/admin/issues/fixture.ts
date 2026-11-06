import type { IssueDetailResponse, IssueGroup, IssueReportFull, IssueReportRow, IssuesDrillResponse, IssuesListResponse, IssuesOverviewResponse } from '@casecapture/shared';

/**
 * Made-up answers of the Issues endpoints, for the tests of the page and for the pictures in docs/round-37-preview/. Nothing here is real: the names, builds and numbers are invented.
 * The story: dentists on Vodafone Egypt (AS36935, data center CAI) fail uploads to Google Drive far more than everyone else, since build 3b1d8cd8.
 */

export const ISSUES_NOW = Date.UTC(2026, 9, 20, 10, 0, 0);
export const BUILD_NEW = '3b1d8cd8-mgx0k3p1';
export const BUILD_OLD = '9a41c2e0-mgs7u9d2';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const issuesOverviewData = (over: Partial<IssuesOverviewResponse> = {}): IssuesOverviewResponse => ({
  days: 7,
  totals: { requests: 18_420, failed: 812, slow: 1_134, devices: 41, reports: 63, previous: { requests: 16_200, failed: 402, slow: 980 } },
  byKind: [
    { kind: 'list', requests: 7_210, failed: 96, slow: 210, p50Ms: 450, p95Ms: 3_800 },
    { kind: 'upload', requests: 4_460, failed: 520, slow: 640, p50Ms: 1_100, p95Ms: 20_000 },
    { kind: 'server', requests: 3_980, failed: 74, slow: 190, p50Ms: 300, p95Ms: 1_800 },
    { kind: 'details', requests: 1_480, failed: 18, slow: 40, p50Ms: 150, p95Ms: 1_100 },
    { kind: 'token', requests: 820, failed: 12, slow: 38, p50Ms: 200, p95Ms: 2_400 },
    { kind: 'download', requests: 470, failed: 92, slow: 16, p50Ms: 1_500, p95Ms: 7_500 },
  ],
  breakdowns: {
    provider: [
      { value: '36935', label: 'Vodafone Egypt (AS36935)', requests: 5_150, failed: 540, slow: 610, devices: 9 },
      { value: '8452', label: 'Telecom Egypt (AS8452)', requests: 6_240, failed: 118, slow: 240, devices: 7 },
      { value: '24835', label: 'Vodafone Data (AS24835)', requests: 3_020, failed: 96, slow: 150, devices: 6 },
      { value: '37069', label: 'Orange Egypt (AS37069)', requests: 2_460, failed: 38, slow: 90, devices: 5 },
      { value: '-', label: '', requests: 1_550, failed: 20, slow: 44, devices: 2 },
    ],
    region: [
      { value: 'EG|Cairo', label: 'Cairo, EG', requests: 8_900, failed: 410, slow: 480, devices: 16 },
      { value: 'EG|Alexandria', label: 'Alexandria, EG', requests: 4_100, failed: 190, slow: 260, devices: 9 },
      { value: 'SA|Riyadh', label: 'Riyadh, SA', requests: 2_050, failed: 140, slow: 190, devices: 5 },
      { value: 'EG|Giza', label: 'Giza, EG', requests: 3_370, failed: 72, slow: 204, devices: 11 },
    ],
    colo: [
      { value: 'CAI', label: 'CAI', requests: 11_300, failed: 650, slow: 790, devices: 24 },
      { value: 'ALY', label: 'ALY', requests: 4_100, failed: 100, slow: 210, devices: 9 },
      { value: 'RUH', label: 'RUH', requests: 3_020, failed: 62, slow: 134, devices: 8 },
    ],
    formFactor: [
      { value: 'phone', label: 'phone', requests: 9_900, failed: 470, slow: 560, devices: 22 },
      { value: 'tablet', label: 'tablet', requests: 4_320, failed: 280, slow: 380, devices: 9 },
      { value: 'pc', label: 'pc', requests: 4_200, failed: 62, slow: 194, devices: 10 },
    ],
    os: [
      { value: 'Android 12', label: 'Android 12', requests: 7_300, failed: 420, slow: 480, devices: 14 },
      { value: 'Windows 10 or 11', label: 'Windows 10 or 11', requests: 4_200, failed: 62, slow: 194, devices: 10 },
      { value: 'iOS 17', label: 'iOS 17', requests: 3_300, failed: 130, slow: 220, devices: 8 },
      { value: 'Android 13', label: 'Android 13', requests: 3_620, failed: 200, slow: 240, devices: 9 },
    ],
    browser: [
      { value: 'Chrome 141', label: 'Chrome 141', requests: 12_100, failed: 640, slow: 800, devices: 30 },
      { value: 'Safari 17', label: 'Safari 17', requests: 3_300, failed: 130, slow: 220, devices: 8 },
      { value: 'Edge 130', label: 'Edge 130', requests: 3_020, failed: 42, slow: 114, devices: 3 },
    ],
    status: [
      { value: 'timed_out', label: 'timed_out', requests: 420, failed: 420, slow: 0, devices: 0 },
      { value: 'no_connection', label: 'no_connection', requests: 188, failed: 188, slow: 0, devices: 0 },
      { value: '503', label: '503', requests: 96, failed: 96, slow: 0, devices: 0 },
      { value: '429', label: '429', requests: 64, failed: 64, slow: 0, devices: 0 },
      { value: '500', label: '500', requests: 44, failed: 44, slow: 0, devices: 0 },
    ],
  },
  worst: { dim: 'provider', value: '36935', label: 'Vodafone Egypt (AS36935)', rate: 0.1049, elsewhereRate: 0.0207, times: 5.1, topKind: 'upload', topReason: 'timed_out', sinceBuild: BUILD_NEW, failed: 540 },
  ...over,
});

const base = (g: Partial<IssueGroup> & Pick<IssueGroup, 'signature' | 'kind'>): IssueGroup => ({
  status: 'new',
  firstSeen: ISSUES_NOW - 2 * DAY,
  lastSeen: ISSUES_NOW - 3 * HOUR,
  reports: 1,
  dentists: 1,
  devices: 1,
  lastBuild: BUILD_NEW,
  fixedBuild: null,
  ownerNote: null,
  reopenedAt: null,
  ...g,
});

export const issueGroups: IssueGroup[] = [
  base({ signature: 'sync.failed.timeout_drive', kind: 'sync_failed', reports: 21, dentists: 9, devices: 11, lastSeen: ISSUES_NOW - HOUR, firstSeen: ISSUES_NOW - 5 * DAY }),
  base({ signature: 'sync.slow.send', kind: 'sync_slow', reports: 14, dentists: 6, devices: 7, lastSeen: ISSUES_NOW - 2 * HOUR, status: 'watching', ownerNote: 'Looks like the Vodafone upload timeouts' }),
  base({ signature: 'requests.failing.upload.timed_out', kind: 'requests_failing', reports: 9, dentists: 4, devices: 4, lastSeen: ISSUES_NOW - 5 * HOUR }),
  base({ signature: 'app.error:TypeError:k3j9d2', kind: 'app_error', reports: 5, dentists: 3, devices: 3, lastSeen: ISSUES_NOW - 9 * HOUR, firstSeen: ISSUES_NOW - 1 * DAY, reopenedAt: ISSUES_NOW - 9 * HOUR }),
  base({ signature: 'video.failed:1walp5', kind: 'video_failed', reports: 4, dentists: 2, devices: 2, lastSeen: ISSUES_NOW - DAY, status: 'fixed', fixedBuild: BUILD_OLD, lastBuild: BUILD_OLD }),
  base({ signature: 'pictures.stuck', kind: 'pictures_stuck', reports: 2, dentists: 1, devices: 1, lastSeen: ISSUES_NOW - 2 * DAY }),
  base({ signature: 'user.report', kind: 'user_report', reports: 8, dentists: 8, devices: 8, lastSeen: ISSUES_NOW - 30 * 60_000 }),
];

export const issuesListData = (over: Partial<IssuesListResponse> = {}): IssuesListResponse => ({
  tiles: { newGroups7d: 4, dentistsAffected: 27, topFormFactor: 'phone', reportsToday: 9 },
  groups: issueGroups,
  ...over,
});

export const reportRows = (signature: string): IssueReportRow[] => [
  { id: 'r1', kind: 'sync_failed', signature, build: BUILD_NEW, formFactor: 'phone', os: 'Android 12', browser: 'Chrome 141', installed: true, createdAt: ISSUES_NOW - HOUR, occurredAt: ISSUES_NOW - HOUR, note: null, country: 'EG', region: 'Cairo', asn: 36935, asOrg: 'Vodafone Egypt', colo: 'CAI', http: 'HTTP/2', netType: '4g', dentist: { id: 'd1', name: 'Dr Mona Said' } },
  { id: 'r2', kind: 'sync_failed', signature, build: BUILD_NEW, formFactor: 'tablet', os: 'Android 13', browser: 'Chrome 141', installed: true, createdAt: ISSUES_NOW - 3 * HOUR, occurredAt: ISSUES_NOW - 3 * HOUR, note: null, country: 'EG', region: 'Alexandria', asn: 36935, asOrg: 'Vodafone Egypt', colo: 'ALY', http: 'HTTP/2', netType: '3g', dentist: { id: 'd2', name: 'Dr Karim Adel' } },
  { id: 'r3', kind: 'sync_failed', signature, build: BUILD_OLD, formFactor: 'pc', os: 'Windows 10 or 11', browser: 'Edge 130', installed: false, createdAt: ISSUES_NOW - 8 * HOUR, occurredAt: ISSUES_NOW - 8 * HOUR, note: null, country: 'EG', region: 'Giza', asn: 8452, asOrg: 'Telecom Egypt', colo: 'CAI', http: 'HTTP/2', netType: null, dentist: { id: 'd3', name: 'Dr Hala Samir' } },
];

const sampleFacts = {
  why: 'timer',
  manual: false,
  quiet: false,
  outcome: 'timeout',
  errorKind: 'timeout_drive',
  totalMs: 47_200,
  lockWaitMs: 0,
  userName: 'Dr Mona Said',
  sessionId: 'sess-7a8b9c0d-1e2f-3a4b-5c6d-7e8f9a0b1c2d',
  clientTraceId: 'trace-8b9c0d1e-2f3a-4b5c-6d7e-8f9a0b1c2d3e',
  serverTraceId: 'srv-trace-9c0d1e2f-3a4b-5c6d-7e8f-9a0b1c2d3e4f',
  journey: [
    { seq: 1, at: ISSUES_NOW - 120_000, name: 'app.start', status: 'start' },
    { seq: 2, at: ISSUES_NOW - 110_000, name: 'route.cases', screen: '/cases', status: 'ok' },
    { seq: 3, at: ISSUES_NOW - 95_000, name: 'sync.start', status: 'start' },
    { seq: 4, at: ISSUES_NOW - 94_000, name: 'api.sync', status: 'ok', serverTraceId: 'srv-trace-9c0d1e2f-3a4b-5c6d-7e8f-9a0b1c2d3e4f', durationMs: 820 },
    { seq: 5, at: ISSUES_NOW - 93_000, name: 'drive.upload', status: 'error', detail: 'timed out after 30000 ms', durationMs: 30_000 },
    { seq: 6, at: ISSUES_NOW - 62_000, name: 'sync.retry', status: 'cancelled' },
  ],
  stages: [
    { stage: 'token', ms: 420, ok: true, requests: 1 },
    { stage: 'folder', ms: 1_800, ok: true, requests: 2 },
    { stage: 'look', ms: 6_400, ok: true, requests: 5 },
    { stage: 'send', ms: 38_100, ok: false, error: 'timeout_drive', requests: 9, casesSent: 1 },
  ],
  requestCount: 17,
  requests: [
    { kind: 'upload', ms: 30_000, status: null, reason: 'timed_out', failure: 'timeout', bytes: 1_840_000, stage: 'send', retried: 'timed_out' },
    { kind: 'upload', ms: 4_200, status: 503, reason: 'google_problem', bytes: 1_840_000, stage: 'send', retried: 'google_problem' },
    { kind: 'upload', ms: 2_100, status: 429, reason: 'rate_limited', stage: 'send' },
    { kind: 'list', ms: 1_900, status: 200, reason: 'ok', stage: 'look' },
    { kind: 'token', ms: 420, status: 200, reason: 'ok', stage: 'token' },
  ],
  retries: [{ kind: 'upload', reason: 'google_problem', count: 2, waitMs: 3_000 }],
};

export const issueDetail = (signature: string, over: Partial<IssueDetailResponse> = {}): IssueDetailResponse => {
  const group = issueGroups.find((g) => g.signature === signature) ?? base({ signature, kind: 'sync_failed' });
  const rows = reportRows(signature);
  const sample: IssueReportFull = {
    ...rows[0]!,
    device: { browser: 'Chrome 141', os: 'Android 12', formFactor: 'phone', installed: true, netType: '4g', storageUsedMb: 812, storageQuotaMb: 12_000, cases: 36, photos: 387 },
    facts: group.kind === 'app_error' ? { name: 'TypeError', message: "Cannot read properties of undefined (reading 'length')", screen: '/cases/:id/edit', components: ['JourneyStep', 'CaseEditor'] } : sampleFacts,
    ...(group.kind === 'user_report' ? { note: 'The photos did not upload after I closed the case' } : {}),
  };
  return { group, sample, reports: rows, ...over };
};

export const issuesDrillData = (over: Partial<IssuesDrillResponse> = {}): IssuesDrillResponse => ({
  reports: reportRows('sync.failed.timeout_drive').slice(0, 2),
  dentists: [
    { id: 'd1', name: 'Dr Mona Said', reports: 4, failedRequests: 61 },
    { id: 'd2', name: 'Dr Karim Adel', reports: 2, failedRequests: 38 },
    { id: 'd4', name: 'Dr Youssef Naguib', reports: 0, failedRequests: 22 },
  ],
  ...over,
});
