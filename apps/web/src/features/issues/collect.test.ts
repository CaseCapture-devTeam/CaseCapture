import { describe, expect, it } from 'vitest';
import { ISSUE_FACTS_MAX_BYTES, ISSUE_SIGNATURE_RE, issueReportItemSchema } from '@casecapture/shared';
import type { PassReport, PassRequest } from '@/features/drive/passReport';
import { PASS_SLOW_MS, REPORT_REQUESTS_MAX, STAGE_SLOW_MS, appErrorReport, passFacts, picturesStuckReport, pickRequests, requestsFailingReport, syncReportFor, updateFailedReport, updateRecoveredReport, userReport, videoFailedReport } from './collect';
import { componentNames, messageKey, routePattern, safeName, scrubMessage } from './scrub';

const MARKERS = ['Marker Patient', 'marker.patient@clinic.example', '01099887766', 'MARKERCASE12', 'Ali Hassan', 'MARKER_NAME', 'علي محمد'];

const req = (over: Partial<PassRequest> = {}): PassRequest => ({ kind: 'upload', ms: 400, status: 200, reason: 'ok', stage: 'send', at: 1000, ...over });

const pass = (over: Partial<PassReport> = {}): PassReport => ({
  id: 7,
  startedAt: 1_790_000_000_000,
  why: 'timer',
  manual: false,
  quiet: false,
  outcome: 'ok',
  errorKind: null,
  lockWaitMs: 0,
  totalMs: 3000,
  stages: [{ stage: 'send', ms: 2500, ok: true, requests: 3, slowest: null, casesSent: 1 }],
  requests: 3,
  slowest: null,
  restored: 0,
  casesSent: 1,
  photosSent: 2,
  requestList: [req()],
  ...over,
});

describe('the words of a report are scrubbed', () => {
  it('masks e-mails, addresses, long numbers, ids, quoted words that are not code names, and Arabic text', () => {
    const dirty = `Cannot read 'length' of "Ali Hassan" for marker.patient@clinic.example at https://x.example/cases/abc?id=1 file 01099887766 case a1B2c3D4e5F6 علي محمد`;
    const clean = scrubMessage(dirty, 400);
    expect(clean).toContain("'length'");
    for (const bad of ['Ali Hassan', 'marker.patient', 'x.example', '01099887766', 'a1B2c3D4e5F6', 'علي']) expect(clean).not.toContain(bad);
  });

  it('turns a page address into a pattern without ids, and keeps no query', () => {
    expect(routePattern('/cases/ab12cd34ef56/edit?x=1#y')).toBe('/cases/:id/edit');
    expect(routePattern('/settings/sync')).toBe('/settings/sync');
    expect(routePattern('/share/12345')).toBe('/share/:n');
  });

  it('names components and error names safely, and hashes a message without its numbers', () => {
    expect(componentNames('    at JourneyStep (http://x/a.js:1:2)\n    at div\n    at CaseEditor (b.js)')).toEqual(['JourneyStep', 'CaseEditor']);
    expect(safeName('Type Error: <b>x</b>')).toBe('TypeErrorbx' + 'b');
    expect(messageKey('failed after 12 tries')).toBe(messageKey('failed after 97 tries'));
    expect(messageKey('failed a')).not.toBe(messageKey('failed b'));
  });
});

describe('which sync passes become reports', () => {
  it('a quick, successful pass is not worth a report; a slow one is (by total or by one step)', () => {
    expect(syncReportFor(pass())).toBeNull();
    const slowTotal = syncReportFor(pass({ totalMs: PASS_SLOW_MS + 1 }));
    expect(slowTotal).toMatchObject({ kind: 'sync_slow', signature: 'sync.slow.send' });
    const slowStep = syncReportFor(pass({ totalMs: 12_000, stages: [{ stage: 'look', ms: STAGE_SLOW_MS + 1, ok: true, requests: 1, slowest: null }] }));
    expect(slowStep).toMatchObject({ kind: 'sync_slow', signature: 'sync.slow.look' });
    expect(syncReportFor(pass({ totalMs: PASS_SLOW_MS, stages: [{ stage: 'send', ms: STAGE_SLOW_MS, ok: true, requests: 1, slowest: null }] }))).toBeNull();
  });

  it('a failed pass is a report named by its problem; a pass that stepped aside, was cancelled, is running, or had no internet is not', () => {
    expect(syncReportFor(pass({ outcome: 'timeout', errorKind: 'timeout_drive' }))).toMatchObject({ kind: 'sync_failed', signature: 'sync.failed.timeout_drive' });
    expect(syncReportFor(pass({ outcome: 'error', errorKind: 'server_503' }))).toMatchObject({ signature: 'sync.failed.server_503' });
    expect(syncReportFor(pass({ outcome: 'auth', errorKind: 'auth_expired' }))).toMatchObject({ signature: 'sync.failed.auth_expired' });
    expect(syncReportFor(pass({ outcome: 'some_failed', errorKind: 'some_cases_failed' }))).toMatchObject({ signature: 'sync.failed.some_cases_failed' });
    for (const outcome of ['busy', 'cancelled', 'running', 'offline'] as const) expect(syncReportFor(pass({ outcome, totalMs: 99_000 }))).toBeNull();
  });

  it('every signature is a valid one', () => {
    for (const d of [
      syncReportFor(pass({ outcome: 'error', errorKind: 'Server 503!!' })),
      requestsFailingReport('upload', [{ reason: 'timed_out', status: null, ms: 9000 }], 600_000),
      appErrorReport(new TypeError('x is undefined'), { pathname: '/cases/ab12cd34ef56' }),
      updateFailedReport({ online: true, waiting: true, swSupported: true }),
      updateRecoveredReport({ why: 'no_worker', attempts: 1, swSupported: true }),
      updateRecoveredReport({ why: 'still_old', attempts: 3, swSupported: true }),
      videoFailedReport({ code: 'failed', detail: 'EncodingError: no encoder', counted: true, path: 'recorder', sample: false }),
      picturesStuckReport({ healed: 0, photos: 12, cases: 3 }),
      userReport('hello', null, '/settings'),
    ]) {
      expect(d, 'a draft').not.toBeNull();
      expect(ISSUE_SIGNATURE_RE.test(d!.signature), d!.signature).toBe(true);
    }
  });
});

describe('what a report holds', () => {
  it('lists the failed requests first, then the slowest, and at most the limit', () => {
    const list = [req({ ms: 9000 }), req({ ms: 100, status: 503, reason: 'google_problem' }), req({ ms: 300, status: null, reason: 'timed_out', failure: 'timeout' }), ...Array.from({ length: 80 }, (_, i) => req({ ms: i }))];
    const picked = pickRequests(list);
    expect(picked).toHaveLength(REPORT_REQUESTS_MAX);
    expect(picked.slice(0, 2).map((r) => r.reason)).toEqual(['timed_out', 'google_problem']);
    expect(picked[2]).toMatchObject({ ms: 9000 });
  });

  it('carries the answer in short words, the size, our error code and the retry reason', () => {
    const f = passFacts(pass({ requestList: [req({ status: 429, reason: 'rate_limited', code: 'rate_limited', bytes: 2048, retried: 'rate_limited' })], retries: [{ kind: 'upload', reason: 'rate_limited', count: 2, waitMs: 3000 }] }));
    expect((f.requests as Record<string, unknown>[])[0]).toEqual({ kind: 'upload', ms: 400, status: 429, reason: 'rate_limited', code: 'rate_limited', bytes: 2048, retried: 'rate_limited', stage: 'send', at: 1000 });
    expect(f.retries).toEqual([{ kind: 'upload', reason: 'rate_limited', count: 2, waitMs: 3000 }]);
  });

  it('three failures in ten minutes make a report named by the kind and the commonest reason', () => {
    const d = requestsFailingReport('upload', [{ reason: 'timed_out', status: null, ms: 30_000 }, { reason: 'timed_out', status: null, ms: 31_000 }, { reason: 'google_problem', status: 503, ms: 800 }], 600_000);
    expect(d).toMatchObject({ kind: 'requests_failing', signature: 'requests.failing.upload.timed_out' });
    expect(d.facts).toMatchObject({ failures: 3, reasons: { timed_out: 2, google_problem: 1 } });
  });
});

describe('a report built from a case full of marker names contains none of them', () => {
  /** A pass whose every free text field is poisoned with the markers, plus extra fields a careless change could add. */
  const poisoned = (): PassReport => {
    const p = pass({
      outcome: 'error',
      errorKind: 'Marker Patient 01099887766',
      stages: [{ stage: 'send', ms: 5000, ok: false, error: 'Ali Hassan marker.patient@clinic.example', requests: 2, slowest: null }],
      requestList: [req({ code: 'MARKER_NAME ٠١٠٩٩٨٨٧٧٦٦', status: 500, reason: 'our_server_problem' })],
    });
    Object.assign(p, { caseName: 'Marker Patient', patientName: 'Ali Hassan', caseId: 'MARKERCASE12', url: 'https://www.googleapis.com/drive/v3/files/MARKERCASE12' });
    Object.assign(p.requestList![0]!, { url: 'https://x.example/Marker%20Patient', title: 'Marker Patient' });
    Object.assign(p.stages[0]!, { caseName: 'Marker Patient' });
    return p;
  };

  const everything = (): string => {
    const drafts = [
      syncReportFor(poisoned()),
      appErrorReport(Object.assign(new TypeError(`Cannot open "Marker Patient" (marker.patient@clinic.example) 01099887766 MARKERCASE12 علي محمد`), { stack: 'at Marker Patient (x.js)' }), { pathname: '/cases/MARKERCASE12/Marker%20Patient', componentStack: '  at Marker Patient (a.js)\n  at CaseEditor (b.js)' }),
      videoFailedReport({ code: 'failed', detail: 'Failed for "Ali Hassan": marker.patient@clinic.example 01099887766', counted: true, path: 'recorder', sample: false }),
      requestsFailingReport('upload', [{ reason: 'Marker Patient', status: 500, ms: 10 }], 1),
      userReport('my note about Marker Patient', poisoned(), '/cases/MARKERCASE12'),
    ];
    return JSON.stringify(drafts.map((d) => ({ ...d, note: undefined })));
  };

  it('none of the marker names, e-mails, numbers, ids or Arabic names survive anywhere in the facts', () => {
    const all = everything();
    for (const m of MARKERS) expect(all, m).not.toContain(m);
    expect(all).not.toMatch(/googleapis|x\.example/);
  });

  it('every draft passes the server\'s own schema and stays under the size limit', () => {
    const drafts = [syncReportFor(poisoned()), appErrorReport(new Error('boom'), { pathname: '/' }), userReport('a note', poisoned(), '/')];
    for (const d of drafts) {
      const item = { id: '11111111-2222-4333-8444-555555555555', kind: d!.kind, signature: d!.signature, at: Date.now(), facts: d!.facts, ...(d!.note ? { note: d!.note } : {}) };
      expect(issueReportItemSchema.safeParse(item).success, d!.signature).toBe(true);
      expect(JSON.stringify(d!.facts).length).toBeLessThan(ISSUE_FACTS_MAX_BYTES);
    }
  });

  it('only the dentist\'s own note carries free text, and it is cut to 500 characters', () => {
    const d = userReport('x'.repeat(900), null, '/settings');
    expect(d.note).toHaveLength(500);
    expect(JSON.stringify(d.facts)).not.toContain('xxxx');
  });
});

describe('the update needed the hard recovery', () => {
  it('is counted under the update kind with its own signature, and only says why and how many tries (nothing else)', () => {
    expect(updateRecoveredReport({ why: 'still_old', attempts: 2, swSupported: true })).toEqual({
      kind: 'update_failed',
      signature: 'update.recovered.still_old',
      facts: { why: 'still_old', attempts: 2, swSupported: true },
    });
    expect(updateRecoveredReport({ why: 'no_worker', attempts: 1000, swSupported: false }).facts).toEqual({ why: 'no_worker', attempts: 99, swSupported: false });
  });
});
