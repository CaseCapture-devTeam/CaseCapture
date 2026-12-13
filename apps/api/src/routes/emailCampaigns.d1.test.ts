import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { DAY_MS } from '../lib/billingMath.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';

const EMAIL = { subjectEn: 'Hello', subjectAr: 'مرحبا', bodyEn: 'Body', bodyAr: 'نص' };

/**
 * Cloudflare's free plan allows about 50 D1 calls per request (a whole `batch` counts as ONE). One send-batch request claims its recipients
 * in one batch and records every result in one batch, so its cost must not grow with the number of emails in the batch.
 */
describe('what one send-batch request costs, in Cloudflare D1 calls', () => {
  const meter: D1Meter = { calls: 0 };
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
  });
  afterAll(() => ctx.close());

  it('is the same few calls for 2 emails and for 30, and works through the D1 batch adapter (claim, send, record)', async () => {
    const owner = await makeUser(ctx, 'owner');
    for (let i = 0; i < 32; i++) await makeUser(ctx, 'user', { marketingOptIn: true, marketingOptInAt: new Date(ctx.now() - DAY_MS) });
    const put = await api(ctx, owner.token, '/v1/admin/email/settings', { method: 'PUT', body: { emailEnabled: true, emailBatchSize: 2, emailDailyCeiling: 500, emailPostalLine: '', emailReplyTo: '' } });
    expect(put.status).toBe(200);
    const created = await api(ctx, owner.token, '/v1/admin/campaigns', { body: { kind: 'email', name: 'D1', segmentId: null, content: EMAIL } });
    const id = (await json(created)).campaign.id as string;
    expect((await api(ctx, owner.token, `/v1/admin/campaigns/${id}/activate`, { body: {} })).status).toBe(200);

    const run = async (): Promise<{ calls: number; sent: number }> => {
      meter.calls = 0;
      const res = await api(ctx, owner.token, `/v1/admin/campaigns/${id}/send-batch`, { body: {} });
      expect(res.status).toBe(200);
      return { calls: meter.calls, sent: (await json(res)).sent };
    };

    await run(); // warm-up (permission cache, etc.)
    const small = await run();
    expect(small.sent).toBe(2);
    await api(ctx, owner.token, '/v1/admin/email/settings', { method: 'PUT', body: { emailEnabled: true, emailBatchSize: 30, emailDailyCeiling: 500, emailPostalLine: '', emailReplyTo: '' } });
    const big = await run();
    expect(big.sent).toBe(28); // 32 recipients - 4 already sent
    expect(big.calls).toBe(small.calls);
    expect(big.calls).toBeLessThanOrEqual(10); // 8 today, sign-in check included
    expect(ctx.mailer.sent).toHaveLength(32);
  });
});
