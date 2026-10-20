import { describe, expect, it } from 'vitest';
import type { IssueGroup } from '@casecapture/shared';
import { EXPLAIN_IDS, buildIsNewer, cellRate, changePercent, explain, fractionText, rateText, regionLabel, shortBuild, sortGroups, timesText } from './issuesLogic';
import { consoleEn, consoleAr } from '@/i18n/console';

describe('which plain-words explanation a group gets', () => {
  it('reads the signatures the app makes', () => {
    expect(explain('sync.slow.send', 'sync_slow')).toEqual({ id: 'sync_slow', vars: { stage: 'send' } });
    expect(explain('sync.slow.nonsense', 'sync_slow')).toEqual({ id: 'sync_slow', vars: { stage: 'send' } });
    expect(explain('sync.failed.timeout_drive', 'sync_failed')).toMatchObject({ id: 'sync_timeout' });
    expect(explain('sync.failed.timeout_server', 'sync_failed')).toMatchObject({ id: 'sync_timeout' });
    expect(explain('sync.failed.rate_limited', 'sync_failed').id).toBe('sync_rate_limited');
    expect(explain('sync.failed.auth_expired', 'sync_failed').id).toBe('sync_auth');
    expect(explain('sync.failed.drive_full', 'sync_failed').id).toBe('sync_drive_full');
    expect(explain('sync.failed.pictures_unreadable', 'sync_failed').id).toBe('sync_pictures');
    expect(explain('sync.failed.some_cases_failed', 'sync_failed').id).toBe('sync_some_failed');
    expect(explain('sync.failed.server_503', 'sync_failed').id).toBe('sync_server');
    expect(explain('sync.failed.something_new', 'sync_failed').id).toBe('sync_other');
    expect(explain('requests.failing.upload.timed_out', 'requests_failing')).toEqual({ id: 'requests_failing', vars: { requestKind: 'upload', reason: 'timed_out' } });
    expect(explain('app.error:TypeError:abc123', 'app_error')).toEqual({ id: 'app_error', vars: { name: 'TypeError' } });
    expect(explain('update.failed', 'update_failed').id).toBe('update_failed');
    expect(explain('update.recovered.no_worker', 'update_failed').id).toBe('update_recovered');
    expect(explain('update.recovered.still_old', 'update_failed').id).toBe('update_recovered');
    expect(explain('video.failed:abc123', 'video_failed').id).toBe('video_failed');
    expect(explain('video.picture_failed:abc123', 'video_failed').id).toBe('video_picture_failed');
    expect(explain('pictures.stuck', 'pictures_stuck').id).toBe('pictures_stuck');
    expect(explain('user.report', 'user_report').id).toBe('user_report');
  });

  it('falls back on the kind for a signature it has no rule for, and never breaks', () => {
    expect(explain('something.new', 'app_error').id).toBe('app_error');
    expect(explain('something.new', 'sync_failed').id).toBe('sync_other');
    expect(explain('', 'app_error' as never).id).toBe('app_error');
  });

  it('every explanation has its three rows in English and Arabic', () => {
    for (const id of EXPLAIN_IDS) {
      for (const tree of [consoleEn.issues.explain, consoleAr.issues.explain] as Record<string, Record<string, string>>[]) {
        const row = tree[id];
        expect(row, id).toBeTruthy();
        for (const k of ['meaning', 'cause', 'action']) expect(row![k]!.length, `${id}.${k}`).toBeGreaterThan(5);
      }
    }
  });

  it('the English and Arabic trees have identical keys', () => {
    const keys = (o: unknown, p = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p]);
    expect(keys(consoleAr.issues).sort()).toEqual(keys(consoleEn.issues).sort());
  });
});

describe('the numbers', () => {
  it('writes rates as percentages: one decimal under 10 %, none above, a dash for nothing', () => {
    expect(rateText(4, 1000, 'en')).toBe('0.4%');
    expect(rateText(30, 300, 'en')).toBe('10%');
    expect(rateText(120, 1000, 'en')).toBe('12%');
    expect(rateText(0, 500, 'en')).toBe('0%');
    expect(rateText(1, 0, 'en')).toBe('—');
    expect(fractionText(0.1, 'en')).toBe('10%');
    expect(fractionText(0.005, 'en')).toBe('0.5%');
    expect(rateText(30, 300, 'ar')).toBe('١٠%');
  });

  it('writes a multiplier and the change against the period before', () => {
    expect(timesText(20.04, 'en')).toBe('20×');
    expect(timesText(2.55, 'en')).toBe('2.6×');
    expect(timesText(500, 'en')).toBe('99×');
    expect(changePercent(150, 100)).toBe(50);
    expect(changePercent(50, 100)).toBe(-50);
    expect(changePercent(5, 0)).toBeNull();
    expect(cellRate({ requests: 200, failed: 10 })).toBeCloseTo(0.05);
    expect(cellRate({ requests: 0, failed: 0 })).toBeNull();
  });

  it('names a region, a build and orders builds by the time inside them', () => {
    expect(regionLabel('EG|Cairo')).toBe('Cairo, EG');
    expect(regionLabel('EG')).toBe('EG');
    expect(shortBuild('3b1d8cd8-mgxyz123')).toBe('3b1d8cd8');
    expect(shortBuild(null)).toBe('—');
    const old = `a-${Date.UTC(2026, 9, 10).toString(36)}`;
    const next = `b-${Date.UTC(2026, 9, 18).toString(36)}`;
    expect(buildIsNewer(next, old)).toBe(true);
    expect(buildIsNewer(old, next)).toBe(false);
    expect(buildIsNewer('dev', old)).toBe(false);
  });
});

describe('sorting the groups', () => {
  const g = (signature: string, status: IssueGroup['status'], lastSeen: number): IssueGroup => ({ signature, kind: 'sync_slow', status, firstSeen: 0, lastSeen, reports: 1, dentists: 1, devices: 1, lastBuild: null, fixedBuild: null, ownerNote: null, reopenedAt: null });
  it('newest first, or new before watching before fixed', () => {
    const list = [g('a', 'fixed', 30), g('b', 'new', 10), g('c', 'watching', 20)];
    expect(sortGroups(list).map((x) => x.signature)).toEqual(['a', 'c', 'b']);
    expect(sortGroups(list, true).map((x) => x.signature)).toEqual(['b', 'c', 'a']);
  });
});
