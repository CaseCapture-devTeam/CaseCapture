import { createClient } from '@libsql/client';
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
    // Cloudflare's free plan allows about 50 D1 calls per request (a whole batch is one call)
    expect(meter.calls).toBe(2);
    client.close();
  });
});
