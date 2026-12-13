import { describe, expect, it } from 'vitest';
import {
  ISSUE_FACTS_MAX_BYTES,
  ISSUE_HIST_BUCKETS,
  buildTimeOf,
  histBucket,
  histPercentile,
  issuePatchSchema,
  looksUnsafe,
  postIssuesBodySchema,
  scrubDeep,
  scrubText,
  shortHash,
} from './issues.js';

const device = { browser: 'Chrome 141', os: 'Android 12', formFactor: 'tablet', installed: true, netType: '4g' } as const;
const id = '11111111-2222-4333-8444-555555555555';

describe('scrubText: nothing that identifies a person or a case survives', () => {
  it('masks e-mails, addresses, phone and file numbers (Latin and Arabic digits), long keys, 12-character ids and bearer tokens', () => {
    const dirty = [
      'failed for dr.ali@clinic.example.com',
      'GET https://www.googleapis.com/drive/v3/files/1AbCdEfGhIjKlMnOpQrStUvWxYz?access_token=abc',
      'patient 01012345678 file ٠١٠١٢٣٤٥٦٧٨',
      'call +20 100 123 4567',
      'case a1B2c3D4e5F6 not found',
      'key AbCdEfGhIjKlMnOpQrStUvWx12345',
      'Authorization: Bearer abc.def.ghi',
    ].join(' | ');
    const clean = scrubText(dirty, 1000);
    for (const bad of ['dr.ali', 'clinic.example', 'googleapis', 'access_token', '01012345678', '٠١٠١٢٣٤٥٦٧٨', '123 4567', 'a1B2c3D4e5F6', 'AbCdEfGhIjKlMnOpQrStUvWx12345', 'abc.def.ghi']) {
      expect(clean).not.toContain(bad);
    }
    expect(clean).toContain('[email]');
    expect(clean).toContain('[link]');
    expect(clean).toContain('[digits]');
    expect(clean).toContain('[id]');
  });

  it('keeps ordinary words, short numbers and versions; cuts to the length; is idempotent', () => {
    expect(scrubText('Network request failed (status 503) in 12 steps, version 141.0.7390.123', 200)).toBe('Network request failed (status 503) in 12 steps, version 141.0.7390.123');
    expect(scrubText('unauthorized rejection', 200)).toBe('unauthorized rejection');
    expect(scrubText('ab '.repeat(200), 200)).toHaveLength(200);
    const once = scrubText('mail a@b.co 123456789', 200);
    expect(scrubText(once, 200)).toBe(once);
    expect(scrubText(new Error('boom 99999999'), 200)).toBe('boom [digits]');
    expect(scrubText(undefined)).toBe('');
  });

  it('looksUnsafe tells a dirty text from a clean one', () => {
    expect(looksUnsafe('a@b.co')).toBe(true);
    expect(looksUnsafe('slow upload')).toBe(false);
  });

  it('scrubDeep cleans every string at any depth, limits depth and size, and keeps numbers', () => {
    const out = scrubDeep({ a: 'x@y.org', n: 5, ok: true, deep: { list: ['01099998888', 'fine'] } }) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toMatch(/x@y|01099998888/);
    expect(out.n).toBe(5);
    let nest: unknown = 'leaf';
    for (let i = 0; i < 10; i++) nest = { n: nest };
    expect(JSON.stringify(scrubDeep(nest))).toContain('null');
  });
});

describe('buildTimeOf and the build order', () => {
  it('reads the base 36 time of a build id and refuses anything else', () => {
    const t = Date.UTC(2026, 9, 19, 12);
    expect(buildTimeOf(`3b1d8cd8-${t.toString(36)}`)).toBe(t);
    expect(buildTimeOf('dev')).toBeNull();
    expect(buildTimeOf(null)).toBeNull();
    expect(buildTimeOf('abc-1')).toBeNull();
    expect(buildTimeOf(`x-${(t + 1000).toString(36)}`)! > buildTimeOf(`y-${t.toString(36)}`)!).toBe(true);
  });
});

describe('the body of POST /v1/issues', () => {
  const report = { id, kind: 'sync_slow', signature: 'sync.slow.send', at: 1_790_000_000_000, facts: { totalMs: 25_000 } };

  it('accepts a report or a tally and nothing empty', () => {
    expect(postIssuesBodySchema.safeParse({ deviceId: id, build: 'abc-123', device, reports: [report] }).success).toBe(true);
    const tally = { day: '2026-10-19', kinds: { upload: { n: 4, failed: 1, slow: 1, hist: new Array(ISSUE_HIST_BUCKETS).fill(0), codes: { '503': 1 } } } };
    expect(postIssuesBodySchema.safeParse({ deviceId: id, build: null, device, tallies: [tally] }).success).toBe(true);
    expect(postIssuesBodySchema.safeParse({ deviceId: id, build: null, device }).success).toBe(false);
  });

  it('refuses an extra field, a bad signature, a big fact set, a long note and a wrong histogram', () => {
    const base = { deviceId: id, build: null, device };
    expect(postIssuesBodySchema.safeParse({ ...base, reports: [{ ...report, patientName: 'x' }] }).success).toBe(false);
    expect(postIssuesBodySchema.safeParse({ ...base, device: { ...device, email: 'a@b.c' }, reports: [report] }).success).toBe(false);
    expect(postIssuesBodySchema.safeParse({ ...base, reports: [{ ...report, signature: 'Has Spaces!' }] }).success).toBe(false);
    expect(postIssuesBodySchema.safeParse({ ...base, reports: [{ ...report, facts: { big: 'x'.repeat(ISSUE_FACTS_MAX_BYTES + 10) } }] }).success).toBe(false);
    expect(postIssuesBodySchema.safeParse({ ...base, reports: [{ ...report, kind: 'user_report', note: 'n'.repeat(501) }] }).success).toBe(false);
    expect(postIssuesBodySchema.safeParse({ ...base, tallies: [{ day: '2026-10-19', kinds: { upload: { n: 1, failed: 0, slow: 0, hist: [1], codes: {} } } }] }).success).toBe(false);
    expect(postIssuesBodySchema.safeParse({ ...base, reports: new Array(11).fill(report) }).success).toBe(false);
  });
});

describe('histograms', () => {
  it('puts a time in its bucket and estimates percentiles', () => {
    expect(histBucket(50)).toBe(0);
    expect(histBucket(150)).toBe(1);
    expect(histBucket(40_000)).toBe(ISSUE_HIST_BUCKETS - 1);
    const hist = new Array(ISSUE_HIST_BUCKETS).fill(0);
    hist[1] = 90;
    hist[8] = 10;
    expect(histPercentile(hist, 0.5)).toBe(150);
    expect(histPercentile(hist, 0.95)).toBe(20_000);
    expect(histPercentile(new Array(ISSUE_HIST_BUCKETS).fill(0), 0.5)).toBeNull();
  });
});

describe('small helpers', () => {
  it('shortHash is stable and 6 characters; the owner patch needs something to change', () => {
    expect(shortHash('TypeError x')).toBe(shortHash('TypeError x'));
    expect(shortHash('a')).toHaveLength(6);
    expect(shortHash('a')).not.toBe(shortHash('b'));
    expect(issuePatchSchema.safeParse({}).success).toBe(false);
    expect(issuePatchSchema.safeParse({ status: 'fixed', fixedBuild: 'abc-123' }).success).toBe(true);
    expect(issuePatchSchema.safeParse({ status: 'broken' }).success).toBe(false);
  });
});
