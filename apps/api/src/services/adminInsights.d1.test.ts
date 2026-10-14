import { createClient } from '@libsql/client';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { describe, expect, it } from 'vitest';
import { createD1Db, type D1Meter } from '../db/d1.js';
import type { DbHandle } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import * as schema from '../db/schema.js';
import { fakeD1 } from '../test/fakeD1.js';
import { NOW, seedInsightsFixture } from '../test/insightsFixture.js';
import { getInsights } from './adminInsights.js';

describe('Insights on the Cloudflare D1 path', () => {
  it('gives the same answer as on libsql, in exactly two D1 calls (settings, then one batch of every aggregate)', async () => {
    const client = createClient({ url: ':memory:' });
    await client.execute('PRAGMA foreign_keys = ON');
    const db = drizzle(client, { schema });
    const handle: DbHandle = { db, kind: 'libsql', close: async () => client.close() };
    await runMigrations(handle);
    await seedInsightsFixture(db);

    const meter: D1Meter = { calls: 0 };
    const d1 = createD1Db(fakeD1(client), meter);

    const viaLibsql = await getInsights(db, NOW, 90);
    meter.calls = 0;
    const viaD1 = await getInsights(d1, NOW, 90);

    expect(viaD1).toEqual(viaLibsql);
    expect(viaD1.totals.dentists).toBe(20);
    expect(viaD1.opportunities.map((o) => o.count)).toEqual([2, 1, 1, 2, 2, 2]);
    // The new period comparisons ride in the same batch (range 90: 6 registered now, 14 in the 90 days before)
    expect(viaD1).toMatchObject({
      funnel: { steps: [{ id: 'registered', count: 6, prevCount: 14 }, { prevCount: 14 }, { prevCount: 6 }, { prevCount: 1 }] },
      activity: { activeDentists: 11, prevActiveDentists: 2 },
      exports: { count: 23, prevCount: 1 },
      signupSources: { share: 2, file: 1, invite: 1, direct: 2, prev: { share: 1, file: 1, invite: 2, portfolio: 0, direct: 10 } },
    });
    // Cloudflare's free plan allows about 50 D1 calls per request (a whole batch is one call)
    expect(meter.calls).toBe(2);
    client.close();
  });

  it('still takes exactly two D1 calls with the share-visit funnel, the feature adoption of the previous range and the retention delete in the batch (before this feature: 2)', async () => {
    const client = createClient({ url: ':memory:' });
    await client.execute('PRAGMA foreign_keys = ON');
    const db = drizzle(client, { schema });
    const handle: DbHandle = { db, kind: 'libsql', close: async () => client.close() };
    await runMigrations(handle);
    const ids = await seedInsightsFixture(db);

    const DAY = 86_400_000;
    const visit = (visitor: string, daysAgo: number, seconds: number, scroll: number, cta: string | null, signup: string | null) =>
      db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at, seconds, scroll_pct, cta, signup_user_id)
        values (${visitor}, 'AAAAAAAAAAAAAAAA', ${visitor}, ${ids.A}, ${NOW - daysAgo * DAY}, ${NOW - daysAgo * DAY}, ${seconds}, ${scroll}, ${cta}, ${signup})`);
    await visit('visitor-current-0001', 3, 40, 80, 'signup', ids.G);
    await visit('visitor-current-0002', 10, 5, 10, null, null);
    await visit('visitor-previous-001', 40, 90, 55, 'login', null);
    await visit('visitor-ancient-0001', 200, 1, 1, null, null); // past the 180-day retention: deleted by the call
    await db.run(sql`insert into usage_events (id, user_id, event_id, type, occurred_at, received_at, device_id, data) values ('e1', ${ids.A}, 'e1', 'feature_used', ${NOW - 2 * DAY}, ${NOW}, 'd', '{"feature":"share_link_copy"}')`);
    await db.run(sql`insert into usage_events (id, user_id, event_id, type, occurred_at, received_at, device_id, data) values ('e2', ${ids.A}, 'e2', 'feature_used', ${NOW - 40 * DAY}, ${NOW}, 'd', '{"feature":"share_link_copy"}')`);

    const meter: D1Meter = { calls: 0 };
    const d1 = createD1Db(fakeD1(client), meter);

    const viaLibsql = await getInsights(db, NOW, 365);
    expect(viaLibsql.shareFunnel.visits).toBe(4); // the reads run before the delete in the same call
    expect(await db.all(sql`select id from share_visits order by id`)).toHaveLength(3);
    await visit('visitor-ancient-0001', 200, 1, 1, null, null);

    meter.calls = 0;
    const viaD1 = await getInsights(d1, NOW, 365);
    expect(meter.calls).toBe(2);
    expect(viaD1).toEqual(viaLibsql);
    expect(await db.all(sql`select id from share_visits`)).toHaveLength(3);

    const thirty = await getInsights(d1, NOW, 30);
    expect(thirty.shareFunnel).toMatchObject({ visits: 2, signedUp: 1, ctaSignup: 1, prev: { visits: 1, ctaLogin: 1 } });
    expect(thirty.featureAdoption.items.find((i) => i.feature === 'share_link_copy')).toEqual({ feature: 'share_link_copy', dentists: 1, uses: 1, prevDentists: 1, prevUses: 1 });
    client.close();
  });
});
