import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ISSUE_OUTBOX_MAX_DAYS, ISSUE_SLOW_MS, ISSUE_SLOW_SERVER_MS, histBucket, type IssueDevice, type PostIssuesBody } from '@casecapture/shared';
import { ApiError } from '@/features/auth/api';
import { closeUserDb, deleteUserDb, kvGet, openUserDb } from '@/storage/db';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import type { RequestNote } from '@/features/drive/netLog';
import { OTHER_REPORTS_PER_DAY, SAME_SIGNATURE_MS, SYNC_REPORTS_PER_DAY, queueRead, readLastSent, takeRoom } from './store';
import { FAILING_COUNT, configureTally, currentTally, failureCode, isFailure, isSlow, persistTally, recordRequest, resetTally, startTally, tallyForTest } from './tally';
import { flushIssues, issueReportsEnabled, submitReport, type FlushDeps } from './reporting';

const DAY = 86_400_000;
const DEVICE: IssueDevice = { browser: 'Chrome 141', os: 'Android 12', formFactor: 'tablet', installed: true, netType: '4g' };
const note = (over: Partial<RequestNote> = {}): RequestNote => ({ kind: 'upload', ms: 400, status: 200, ...over });

let sent: PostIssuesBody[];
let postImpl: (b: PostIssuesBody) => Promise<{ accepted: number; dropped: number }>;
let clock: number;
let isOnline: boolean;
const deps = (): FlushDeps => ({
  post: (b) => {
    sent.push(structuredClone(b));
    return postImpl(b);
  },
  deviceId: async () => '11111111-2222-4333-8444-555555555555',
  device: async () => DEVICE,
  build: () => 'abc1234-mgxyz123',
  now: () => clock,
  online: () => isOnline,
  enabled: issueReportsEnabled,
});

beforeEach(async () => {
  sent = [];
  postImpl = async (b) => ({ accepted: b.reports.length, dropped: 0 });
  clock = Date.UTC(2026, 9, 19, 12);
  isOnline = true;
  useSettings.setState({ issueReports: true });
  useSession.setState({ user: { id: 'issues-u1', name: 'Dr Test' } as never });
  await openUserDb('issues-u1');
  resetTally();
  await startTally();
  configureTally({ enabled: issueReportsEnabled, onFailing: () => undefined });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetTally();
  closeUserDb();
  await deleteUserDb('issues-u1');
});

describe('the switch', () => {
  it('is on by default and read from the settings', () => {
    expect(issueReportsEnabled()).toBe(true);
    useSettings.setState({ issueReports: false });
    expect(issueReportsEnabled()).toBe(false);
  });

  it('OFF collects nothing at all, not even on the device: no request is counted, no automatic report is queued', async () => {
    useSettings.setState({ issueReports: false });
    recordRequest(note({ status: 503 }), clock);
    recordRequest(note({ kind: 'list', ms: 99_000, failure: 'timeout', status: null }), clock);
    expect(Object.keys(tallyForTest()!.days)).toHaveLength(0);
    expect(await submitReport({ kind: 'sync_slow', signature: 'sync.slow.send', facts: { totalMs: 30_000 } })).toBe(false);
    expect(await queueRead(clock)).toHaveLength(0);
    expect(await kvGet('issues.tally', null)).toBeNull();
    expect(await kvGet('issues.limits', null)).toBeNull();
    expect(await flushIssues({ deps: deps() })).toBe('nothing');
    expect(sent).toHaveLength(0);
  });

  it('OFF still lets the dentist\'s own report through (it is an explicit act) and sends it at once', async () => {
    useSettings.setState({ issueReports: false });
    expect(await submitReport({ kind: 'user_report', signature: 'user.report', facts: { screen: '/settings' }, note: 'Photos do not upload' }, { explicit: true, deps: { ...deps(), online: () => false } })).toBe(true);
    expect(await queueRead(clock)).toHaveLength(1);
    expect(await flushIssues({ deps: deps() })).toBe('sent');
    expect(sent[0]!.reports).toHaveLength(1);
    expect(sent[0]!.reports[0]).toMatchObject({ kind: 'user_report', note: 'Photos do not upload' });
    expect(sent[0]!.tallies).toEqual([]);
  });

  it('adds the signed-in user id and name to report facts', async () => {
    await submitReport({ kind: 'sync_slow', signature: 'sync.slow.send', facts: { totalMs: 30_000 } });
    await flushIssues({ deps: deps() });
    expect(sent[0]!.reports[0]!.facts).toMatchObject({ userId: 'issues-u1', userName: 'Dr Test' });
  });

  it('turning it OFF drops the automatic reports that were waiting but keeps the dentist\'s own', async () => {
    await submitReport({ kind: 'sync_failed', signature: 'sync.failed.timeout_drive', facts: {} });
    await submitReport({ kind: 'user_report', signature: 'user.report', facts: {}, note: 'mine' }, { explicit: true, deps: { ...deps(), online: () => false } });
    useSettings.setState({ issueReports: false });
    isOnline = false;
    await flushIssues({ deps: deps() });
    expect((await queueRead(clock)).map((r) => r.kind)).toEqual(['user_report']);
  });
});

describe('counting requests', () => {
  it('counts every request by kind and day with its time bucket, failures and slow ones', () => {
    recordRequest(note({ ms: 150 }), clock);
    recordRequest(note({ ms: ISSUE_SLOW_MS + 1 }), clock);
    recordRequest(note({ status: 503, ms: 300 }), clock);
    recordRequest(note({ kind: 'list', ms: 90 }), clock);
    const day = tallyForTest()!.days['2026-10-19']!;
    expect(day.upload).toMatchObject({ n: 3, failed: 1, slow: 1, codes: { '503': 1 } });
    expect(day.upload!.hist[histBucket(150)]).toBe(1);
    expect(day.list).toMatchObject({ n: 1, failed: 0, slow: 0 });
  });

  it('knows what a failure is: no answer, a rate limit, a refusal or a server problem; not a missing file, a sign-in renewal or a cancel', () => {
    for (const bad of [note({ status: null, failure: 'timeout' }), note({ status: null, failure: 'offline' }), note({ status: 429 }), note({ status: 503 }), note({ status: 403 }), note({ status: 422 }), note({ status: 408 })]) expect(isFailure(bad)).toBe(true);
    for (const fine of [note({ status: 200 }), note({ status: 404 }), note({ status: 401 }), note({ status: 409 }), note({ status: null, failure: 'cancelled' }), note({ status: 304 })]) expect(isFailure(fine)).toBe(false);
    expect(failureCode(note({ status: null, failure: 'timeout' }))).toBe('timed_out');
    expect(failureCode(note({ status: null, failure: 'offline' }))).toBe('no_connection');
    expect(failureCode(note({ status: 429 }))).toBe('429');
  });

  it('slow means over 5 s, and over 2 s for our own server', () => {
    expect(isSlow(note({ ms: ISSUE_SLOW_MS }))).toBe(false);
    expect(isSlow(note({ ms: ISSUE_SLOW_MS + 1 }))).toBe(true);
    expect(isSlow(note({ kind: 'server', ms: ISSUE_SLOW_SERVER_MS + 1 }))).toBe(true);
    expect(isSlow(note({ kind: 'token', ms: ISSUE_SLOW_SERVER_MS }))).toBe(false);
  });

  it('waiting for another window (lock) is not a request', () => {
    recordRequest(note({ kind: 'lock', ms: 4000, status: null }), clock);
    expect(Object.keys(tallyForTest()!.days)).toHaveLength(0);
  });

  it('three failures of one kind in ten minutes make ONE report; failures spread over time or of other kinds do not', () => {
    const onFailing = vi.fn();
    configureTally({ enabled: issueReportsEnabled, onFailing });
    for (let i = 0; i < FAILING_COUNT - 1; i++) recordRequest(note({ status: 503 }), clock + i * 1000);
    recordRequest(note({ kind: 'list', status: 503 }), clock + 3000);
    expect(onFailing).not.toHaveBeenCalled();
    recordRequest(note({ status: 503 }), clock + 4000);
    expect(onFailing).toHaveBeenCalledTimes(1);
    expect(onFailing.mock.calls[0]![0]).toBe('upload');
    expect(onFailing.mock.calls[0]![1]).toHaveLength(3);
    // the window starts again after a report
    recordRequest(note({ status: 503 }), clock + 5000);
    expect(onFailing).toHaveBeenCalledTimes(1);
    // failures more than ten minutes apart never add up
    const slow = vi.fn();
    configureTally({ enabled: issueReportsEnabled, onFailing: slow });
    for (let i = 0; i < 5; i++) recordRequest(note({ kind: 'write', status: 500 }), clock + i * 11 * 60_000);
    expect(slow).not.toHaveBeenCalled();
  });

  it('is kept on the device and read back when the app opens again', async () => {
    recordRequest(note({ status: 503 }), clock);
    await persistTally(clock);
    resetTally();
    await startTally();
    expect(tallyForTest()!.days['2026-10-19']!.upload).toMatchObject({ n: 1, failed: 1 });
  });

  it('keeps only the last three days', async () => {
    for (let d = 0; d < 6; d++) recordRequest(note(), clock - d * DAY);
    await persistTally(clock);
    expect(Object.keys((await currentTally()).days).sort()).toEqual(['2026-10-17', '2026-10-18', '2026-10-19']);
  });
});

describe('how many reports a device makes', () => {
  it(`at most ${SYNC_REPORTS_PER_DAY} sync reports and ${OTHER_REPORTS_PER_DAY} others a day, and the same group once an hour`, async () => {
    expect(await takeRoom('sync_slow', 'sync.slow.send', clock)).toBe(true);
    expect(await takeRoom('sync_slow', 'sync.slow.send', clock + 60_000)).toBe(false);
    expect(await takeRoom('sync_failed', 'sync.failed.a', clock + 1)).toBe(true);
    expect(await takeRoom('sync_failed', 'sync.failed.b', clock + 2)).toBe(true);
    expect(await takeRoom('sync_failed', 'sync.failed.c', clock + 3)).toBe(false);
    // others count apart
    for (let i = 0; i < OTHER_REPORTS_PER_DAY; i++) expect(await takeRoom('app_error', `app.error:E:${i}abcde`, clock + i)).toBe(true);
    expect(await takeRoom('app_error', 'app.error:E:zzzzzz', clock)).toBe(false);
    // the same group again after the hour, a new day resets the counts
    expect(await takeRoom('sync_slow', 'sync.slow.send', clock + SAME_SIGNATURE_MS + 5)).toBe(false); // (still 3 today)
    expect(await takeRoom('sync_slow', 'sync.slow.send', clock + DAY)).toBe(true);
  });
});

describe('sending', () => {
  it('queues a report and sends it with the device words, the build and the changed request totals; then the queue is empty and "last sent" is kept', async () => {
    recordRequest(note({ status: 503 }), clock);
    await submitReport({ kind: 'sync_slow', signature: 'sync.slow.send', facts: { totalMs: 30_000 } });
    expect(await flushIssues({ deps: deps() })).toBe('sent');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ deviceId: '11111111-2222-4333-8444-555555555555', build: 'abc1234-mgxyz123', device: DEVICE });
    expect(sent[0]!.reports.map((r) => [r.kind, r.signature])).toEqual([['sync_slow', 'sync.slow.send']]);
    expect(sent[0]!.reports[0]).not.toHaveProperty('queuedAt');
    expect(sent[0]!.tallies[0]).toMatchObject({ day: '2026-10-19', kinds: { upload: { n: 1, failed: 1 } } });
    expect(await queueRead(clock)).toHaveLength(0);
    expect(await readLastSent()).toEqual({ at: clock, kind: 'sync_slow', count: 1 });
  });

  it('the totals alone are not sent again when nothing changed, and not more often than every 30 minutes unless a report goes with them', async () => {
    recordRequest(note(), clock);
    await flushIssues({ deps: deps(), force: true });
    expect(sent).toHaveLength(1);
    expect(await flushIssues({ deps: deps(), force: true })).toBe('nothing');
    recordRequest(note(), clock);
    expect(await flushIssues({ deps: deps() })).toBe('nothing');
    clock += 31 * 60_000;
    expect(await flushIssues({ deps: deps() })).toBe('sent');
    expect(sent[1]!.reports).toEqual([]);
    expect(sent[1]!.tallies[0]!.kinds.upload!.n).toBe(2);
  });

  it('sends ten at a time, oldest first, and carries on until the queue is empty', async () => {
    const offline = { ...deps(), online: () => false };
    for (let i = 0; i < 12; i++) await submitReport({ kind: 'user_report', signature: 'user.report', facts: {}, note: `m${i}` }, { explicit: true, deps: offline });
    expect(await queueRead(clock)).toHaveLength(12);
    expect(await flushIssues({ deps: deps() })).toBe('sent');
    expect(sent.map((b) => b.reports.length)).toEqual([10, 2]);
    expect(sent[0]!.reports.map((r) => r.note)[0]).toBe('m0');
    expect(await queueRead(clock)).toHaveLength(0);
  });

  it('offline: nothing is sent and nothing is lost', async () => {
    await submitReport({ kind: 'app_error', signature: 'app.error:TypeError:abc123', facts: {} });
    isOnline = false;
    expect(await flushIssues({ deps: deps() })).toBe('skipped');
    expect(sent).toHaveLength(0);
    expect(await queueRead(clock)).toHaveLength(1);
  });

  it('a failed send keeps the reports for the next try; a body the server refuses for good is dropped', async () => {
    await submitReport({ kind: 'app_error', signature: 'app.error:TypeError:abc123', facts: {} });
    postImpl = async () => {
      throw new ApiError(0, 'offline', 'Network unavailable');
    };
    expect(await flushIssues({ deps: deps() })).toBe('failed');
    expect(await queueRead(clock)).toHaveLength(1);
    postImpl = async () => {
      throw new ApiError(422, 'validation_failed', 'no');
    };
    expect(await flushIssues({ deps: deps() })).toBe('failed');
    expect(await queueRead(clock)).toHaveLength(0);
  });

  it(`drops a report that has waited more than ${ISSUE_OUTBOX_MAX_DAYS} days`, async () => {
    await submitReport({ kind: 'app_error', signature: 'app.error:TypeError:abc123', facts: {} });
    clock += (ISSUE_OUTBOX_MAX_DAYS + 1) * DAY;
    expect(await queueRead(clock)).toHaveLength(0);
    expect(await flushIssues({ deps: deps() })).toBe('nothing');
  });

  it('does not queue the same report twice and keeps at most 30', async () => {
    const offline = { ...deps(), online: () => false };
    for (let i = 0; i < 40; i++) await submitReport({ kind: 'user_report', signature: 'user.report', facts: {}, note: `x${i}` }, { explicit: true, deps: offline });
    expect((await queueRead(clock)).length).toBeLessThanOrEqual(30);
  });

  it('two sends at once are one send', async () => {
    await submitReport({ kind: 'app_error', signature: 'app.error:TypeError:abc123', facts: {} });
    const [a, b] = await Promise.all([flushIssues({ deps: deps() }), flushIssues({ deps: deps() })]);
    expect(a).toBe(b);
    expect(sent.filter((x) => x.reports.length > 0)).toHaveLength(1);
  });
});
