// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { CaseDisplay, SaveExportRequest } from './provider';
import { GoogleDriveProvider, MemoryIdCache, UPLOAD_CHUNK } from './google';
import { HttpDrive as Http } from './driveHttpFake';
import type { RequestNote, RetryNote } from './netLog';
import { reasonOf } from './netLog';

/**
 * What every Google Drive request tells the "Sync details" table and the problem reports: its kind, the status, the answer in SHORT WORDS (Google's own reason for a 403 included), the
 * time, the size, and every retry with its reason. Never an address, a body or a token.
 */

let http: Http;
let notes: RequestNote[];
let retries: RetryNote[];
const make = () =>
  new GoogleDriveProvider({
    getToken: async () => 'tok',
    cache: new MemoryIdCache(),
    fetch: http.fetch as typeof fetch,
    sleep: async () => undefined,
    onRequest: (n) => notes.push(n),
    onRetry: (r) => retries.push(r),
  });
const disp: CaseDisplay = { folderName: 'Ali Hassan', specialtyId: 'ortho', specialtyName: 'Orthodontics' };
const req = (size = 1000): SaveExportRequest => ({ caseId: 'case-aaaa1111', format: 'pdf', display: disp, fileName: 'Ali Hassan.pdf', blob: new Blob([new Uint8Array(size)], { type: 'application/pdf' }), mime: 'application/pdf' });

beforeEach(() => {
  http = new Http();
  notes = [];
  retries = [];
});

describe('the short word for an answer', () => {
  it('has one for every status and failure', () => {
    expect(reasonOf(200, undefined, true)).toBe('ok');
    expect(reasonOf(401, undefined, true)).toBe('sign_in_expired');
    expect(reasonOf(404, undefined, true)).toBe('not_found');
    expect(reasonOf(429, undefined, true)).toBe('rate_limited');
    expect(reasonOf(503, undefined, true)).toBe('google_problem');
    expect(reasonOf(503, undefined, false)).toBe('our_server_problem');
    expect(reasonOf(400, undefined, true)).toBe('refused');
    expect(reasonOf(null, 'timeout', true)).toBe('timed_out');
    expect(reasonOf(null, 'offline', true)).toBe('no_connection');
    expect(reasonOf(null, 'cancelled', true)).toBe('cancelled');
    expect(reasonOf(null, undefined, true)).toBe('other');
  });
});

describe('the notes of Drive requests', () => {
  it('a good request says OK, its kind and its time, and the size of what it sent', async () => {
    await make().saveExport(req(1234));
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.every((n) => n.reason === 'ok' && n.status !== null && n.status < 300)).toBe(true);
    const up = notes.filter((n) => n.kind === 'upload' || n.kind === 'write');
    expect(up.some((n) => n.bytes !== undefined && n.bytes > 1234)).toBe(true);
    for (const n of notes) {
      expect(JSON.stringify(n)).not.toMatch(/googleapis|case-aaaa|Ali Hassan|tok/);
    }
  });

  it('a 429 is told as "rate limited", is retried, and the retry has its reason and the wait', async () => {
    http.failures.push({ when: (c) => c.method === 'GET', make: () => new Response('{}', { status: 429, headers: { 'Retry-After': '3' } }), times: 1 });
    await make().saveExport(req());
    expect(notes.find((n) => n.status === 429)).toMatchObject({ reason: 'rate_limited', kind: expect.any(String) });
    expect(retries).toEqual([{ kind: expect.any(String), reason: 'rate_limited', waitMs: 3000, attempt: 2 }]);
  });

  it('a 503 is "Google problem"; a 403 is told by Google\'s own reason (full, rate limit, refused)', async () => {
    http.failures.push({ when: (c) => c.method === 'POST' && !c.url.includes('/upload/'), make: () => new Response('{}', { status: 503 }), times: 1 });
    await make().saveExport(req());
    expect(notes.find((n) => n.status === 503)?.reason).toBe('google_problem');

    notes = [];
    const full = new Response(JSON.stringify({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }), { status: 403 });
    http.failures.push({ when: (c) => c.url.includes('/upload/'), make: () => full, times: 1 });
    await make().saveExport(req()).catch(() => undefined);
    expect(notes.find((n) => n.status === 403)?.reason).toBe('drive_full');

    notes = [];
    http.failures.push({ when: (c) => c.url.includes('/upload/'), make: () => new Response(JSON.stringify({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }), { status: 403 }), times: 1 });
    await make().saveExport(req()).catch(() => undefined);
    expect(notes.find((n) => n.status === 403)?.reason).toBe('rate_limited');

    notes = [];
    http.failures.push({ when: (c) => c.url.includes('/upload/'), make: () => new Response(JSON.stringify({ error: { errors: [{ reason: 'forbidden' }] } }), { status: 403 }), times: 99 });
    await make().saveExport(req()).catch(() => undefined);
    expect(notes.find((n) => n.status === 403)?.reason).toBe('refused');
  });

  it('no connection is told as "no connection" with no status', async () => {
    http.offline = true;
    await make().saveExport(req()).catch(() => undefined);
    expect(notes[0]).toMatchObject({ status: null, failure: 'offline', reason: 'no_connection' });
  });

  it('a hiccup on a piece of a big upload is a retry with its reason', async () => {
    const size = UPLOAD_CHUNK * 3 + 100;
    http.failures.push({ when: (c) => c.headers['Content-Range']?.startsWith(`bytes ${UPLOAD_CHUNK}-`) === true, make: () => new Response(null, { status: 503 }), times: 1 });
    await make().saveExport(req(size));
    expect(retries.some((r) => r.kind === 'upload' && r.reason === 'google_problem')).toBe(true);
    expect(notes.some((n) => n.status === 503 && n.reason === 'google_problem')).toBe(true);
  });
});
