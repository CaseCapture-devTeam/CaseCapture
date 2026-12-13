import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import type { PassReport, PassRequest } from '@/features/drive/passReport';
import { REQUESTS_SHOWN, RequestTable, orderRequests } from './RequestTable';
import { formatMs, syncDetailsText, type SyncDetailsInput } from './syncDetails';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

const req = (over: Partial<PassRequest> = {}): PassRequest => ({ kind: 'upload', ms: 400, status: 200, reason: 'ok', stage: 'send', at: 100, ...over });
const pass = (list: PassRequest[], over: Partial<PassReport> = {}): PassReport =>
  ({ id: 3, startedAt: 1_790_000_000_000, why: 'timer', manual: false, quiet: false, outcome: 'ok', errorKind: null, lockWaitMs: 0, totalMs: 9000, stages: [], requests: list.length, slowest: null, restored: 0, casesSent: 0, photosSent: 0, requestList: list, ...over }) as PassReport;
const ms = (v: number) => formatMs(v);

async function mount(p: PassReport) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<RequestTable pass={p} ms={ms} />));
}
const rows = () => [...host!.querySelectorAll<HTMLElement>('[data-request-row]')];

describe('the request table of a pass', () => {
  it('puts the failed requests first (slowest first), then the slowest of the rest', () => {
    const list = [req({ ms: 100 }), req({ ms: 9000 }), req({ ms: 300, status: 429, reason: 'rate_limited' }), req({ ms: 50, status: null, reason: 'timed_out', failure: 'timeout' })];
    expect(orderRequests(list).map((r) => r.ms)).toEqual([300, 50, 9000, 100]);
  });

  it('shows kind, status, the answer in short words, time, size, our error code and the retry with its reason', async () => {
    await mount(
      pass([
        req({ kind: 'upload', status: 503, reason: 'google_problem', ms: 4200, bytes: 1_250_000, retried: 'google_problem' }),
        req({ kind: 'server', status: 422, reason: 'refused', code: 'validation_failed', ms: 120, bytes: 300 }),
        req({ kind: 'list', status: null, reason: 'timed_out', failure: 'timeout', ms: 30_000 }),
        req({ kind: 'details', status: 200, reason: 'ok', ms: 80 }),
      ]),
    );
    const r = rows();
    expect(r).toHaveLength(4);
    expect(r[0]!.textContent).toContain('list');
    expect(r[0]!.textContent).toContain('no answer');
    expect(r[0]!.textContent).toContain('Timed out');
    expect(r[0]!.textContent).toContain('30 s');
    expect(r[1]!.textContent).toContain('upload');
    expect(r[1]!.textContent).toContain('503');
    expect(r[1]!.textContent).toContain('Google problem');
    expect(r[1]!.textContent).toContain('tried again after Google problem');
    expect(r[1]!.textContent).toContain('4.2 s');
    expect(r[1]!.textContent).toContain('1 MB');
    expect(r[2]!.textContent).toContain('our server');
    expect(r[2]!.textContent).toContain('422');
    expect(r[2]!.textContent).toContain('Refused');
    expect(r[2]!.textContent).toContain('validation_failed');
    expect(r[3]!.textContent).toContain('OK');
    expect(r[3]!.getAttribute('data-bad')).toBe('false');
    expect(host!.textContent).toContain('Requests of this pass: 4');
    expect(host!.textContent).toContain('Failed or refused: 3');
    expect(host!.querySelector('[role="table"]')).not.toBeNull();
  });

  it(`shows ${REQUESTS_SHOWN} rows and "Show all" opens the rest`, async () => {
    await mount(pass(Array.from({ length: 20 }, (_, i) => req({ ms: 100 + i }))));
    expect(rows()).toHaveLength(REQUESTS_SHOWN);
    const more = host!.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(more.textContent).toBe('Show all 20 requests');
    await act(async () => more.click());
    expect(rows()).toHaveLength(20);
    expect(host!.querySelector<HTMLButtonElement>('button[aria-expanded]')!.textContent).toBe('Show fewer');
  });

  it('tells the retries of the pass under the table, and draws nothing for a pass without requests', async () => {
    await mount(pass([req()], { retries: [{ kind: 'upload', reason: 'rate_limited', count: 2, waitMs: 3000 }] }));
    expect(host!.querySelector('[data-retries]')!.textContent).toContain('2× upload (Rate limited, waited 3.0 s)');
    act(() => root?.unmount());
    host?.remove();
    await mount(pass([]));
    expect(host!.querySelector('[data-requests]')).toBeNull();
  });

  it('is in Arabic, and a status stays left-to-right', async () => {
    await i18n.changeLanguage('ar');
    await mount(pass([req({ status: 503, reason: 'google_problem' })]));
    expect(host!.textContent).toContain('مشكلة عند جوجل');
    expect(host!.querySelector('[data-request-row] [dir="ltr"]')!.textContent).toBe('503');
  });
});

describe('the same table as text for "Copy details"', () => {
  const base = (p: PassReport): SyncDetailsInput => ({
    now: 1_790_000_100_000,
    origin: 'https://app.example',
    build: 'abc-1',
    online: true,
    visible: true,
    drive: { available: true, status: 'idle', email: null, lastError: null, lastBackupAt: null, lastLookAt: null, lastRestoreAt: null, lock: 'free' },
    unsentCaseIds: [],
    unsentPhotos: 0,
    heldCaseIds: [],
    usagePending: 0,
    usageLastError: null,
    passes: [p],
  });

  it('lists the requests of each pass, failed first, in plain English, with the retries', () => {
    const text = syncDetailsText(
      base(
        pass([req({ ms: 120 }), req({ kind: 'upload', status: 429, reason: 'rate_limited', ms: 900, bytes: 2048, retried: 'rate_limited' }), req({ kind: 'token', status: null, reason: 'no_connection', failure: 'offline', ms: 50 })], {
          retries: [{ kind: 'upload', reason: 'rate_limited', count: 1, waitMs: 2000 }],
        }),
      ),
    );
    expect(text).toContain('requests of this pass (3; failed first, then the slowest):');
    const lines = text.split('\n').filter((l) => l.startsWith('        - '));
    expect(lines[0]).toContain('upload, status 429, rate limited, 900 ms, 2 KB, tried again after: rate limited [send]');
    expect(lines[1]).toContain('token, no answer, no connection');
    expect(lines[2]).toContain('upload, status 200, OK, 120 ms');
    expect(text).toContain('tried again: 1x upload (rate limited, waited 2.0 s)');
  });

  it('says whether the problem reports are on and when the last one was sent', () => {
    const on = syncDetailsText({ ...base(pass([])), issueReports: { enabled: true, lastSent: { at: 1_790_000_000_000, kind: 'sync_slow', count: 1 } } });
    expect(on).toContain('Problem reports: on; last one sent:');
    expect(on).toContain('(sync_slow)');
    expect(syncDetailsText({ ...base(pass([])), issueReports: { enabled: false, lastSent: null } })).toContain('Problem reports: off (nothing is collected); last one sent: none yet');
  });

  it('holds no address, no token and no name', () => {
    const text = syncDetailsText(base(pass([req({ status: 500, reason: 'our_server_problem', code: 'internal_error' })])));
    expect(text).not.toMatch(/googleapis|Bearer|token=/);
  });
});
