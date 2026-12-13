import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createD1Db, type D1Meter } from '../db/d1.js';
import type { DbHandle } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import * as schema from '../db/schema.js';
import { fakeD1 } from '../test/fakeD1.js';
import { getOverview } from './adminOverview.js';

const NOW = Date.UTC(2026, 9, 5, 12, 0, 0);
const DAY = 86_400_000;

describe('The owner overview on the Cloudflare D1 path', () => {
  it('gives the same answer as on libsql and costs a fixed number of D1 calls (sign-up sources add none)', async () => {
    const client = createClient({ url: ':memory:' });
    await client.execute('PRAGMA foreign_keys = ON');
    const db = drizzle(client, { schema });
    const handle: DbHandle = { db, kind: 'libsql', close: async () => client.close() };
    await runMigrations(handle);
    const user = (id: string, ageDays: number, source: string | null) =>
      db.run(sql`insert into users (id, name, email, phone, password_hash, role, signup_source, created_at) values (${id}, ${id}, ${id + '@example.com'}, ${'+2010000000' + id.length + ageDays}, 'x', 'user', ${source}, ${NOW - ageDays * DAY})`);
    await user('a', 1, 'share');
    await user('b', 2, 'share');
    await user('c', 3, 'file');
    await user('dd', 40, 'share');
    await user('ee', 50, 'file');
    await user('fff', 5, null);

    const meter: D1Meter = { calls: 0 };
    const d1 = createD1Db(fakeD1(client), meter);
    const viaLibsql = await getOverview(db, NOW);
    meter.calls = 0;
    const viaD1 = await getOverview(d1, NOW);

    expect(viaD1).toEqual(viaLibsql);
    // The overview is several separate reads (it is not one batch); this pins the number (14 before and after the sign-up source figures were added) so a new figure cannot quietly add a call.
    expect(meter.calls).toBe(14);
    expect(viaD1.users.total).toBe(6);
    expect(viaD1.conversion.sources30).toEqual({ share: 2, file: 1 });
    expect(viaD1.conversion.sourcesTotal).toEqual({ share: 3, file: 2 });
    client.close();
  });
});
