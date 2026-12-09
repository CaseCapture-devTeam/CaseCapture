import { randomUUID } from 'node:crypto';
import { ISSUE_HIST_BUCKETS, type PostIssuesBody } from '@casecapture/shared';
import type { TestContext } from './helpers.js';

/** The Cloudflare request facts a test can attach to a request (`request.cf`). */
export interface TestCf {
  country?: string;
  region?: string;
  asn?: number;
  asOrganization?: string;
  colo?: string;
  httpProtocol?: string;
}

export const DEVICE = { browser: 'Chrome 141', os: 'Android 12', formFactor: 'tablet', installed: true, netType: '4g' } as const;

/** The oldest build id a test uses, and a newer one (the time inside is base 36 milliseconds). */
export const OLD_BUILD = `aaaa111-${Date.UTC(2026, 9, 10).toString(36)}`;
export const NEW_BUILD = `bbbb222-${Date.UTC(2026, 9, 18).toString(36)}`;

export const report = (over: Partial<PostIssuesBody['reports'][number]> = {}): PostIssuesBody['reports'][number] => ({
  id: randomUUID(),
  kind: 'sync_slow',
  signature: 'sync.slow.send',
  at: Date.now() - 1000,
  facts: { outcome: 'ok', totalMs: 25_000 },
  ...over,
});

export const hist = (...at: [number, number][]): number[] => {
  const h = new Array<number>(ISSUE_HIST_BUCKETS).fill(0);
  for (const [i, n] of at) h[i] = n;
  return h;
};

export const body = (over: Partial<PostIssuesBody> = {}): PostIssuesBody => ({
  deviceId: randomUUID(),
  build: NEW_BUILD,
  device: { ...DEVICE },
  reports: [report()],
  tallies: [],
  ...over,
});

/** POST /v1/issues; `cf` is attached to the request the way Cloudflare does. */
export async function postIssues(ctx: TestContext, token: string | null, b: unknown, cf?: TestCf): Promise<Response> {
  const req = new Request('http://localhost/v1/issues', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(b),
  });
  if (cf) Object.defineProperty(req, 'cf', { value: cf });
  return ctx.app.fetch(req);
}

export const EGYPT_VODAFONE: TestCf = { country: 'EG', region: 'Cairo', asn: 36935, asOrganization: 'Vodafone Egypt', colo: 'CAI', httpProtocol: 'HTTP/2' };
