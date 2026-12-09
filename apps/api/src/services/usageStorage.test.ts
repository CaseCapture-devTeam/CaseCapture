import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { makeUser } from '../test/adminHelpers.js';
import { DAILY_CRON, handleScheduled } from '../scheduled.js';
import { STORAGE_DENTISTS_PER_BATCH, writeUsageStorage } from './usageStorage.js';

const NOW = Date.UTC(2026, 9, 12, 7, 0, 0);
const DAY = 86_400_000;
const TODAY = '2026-10-12';

interface Held {
  user_id: string;
  day: string;
  team_bytes: number;
  pages_bytes: number;
  share_bytes: number;
  logo_bytes: number;
  library_bytes: number;
}

describe('the daily storage snapshot (usage_storage)', () => {
  let ctx: TestContext;
  beforeEach(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.close();
  });

  const held = () => ctx.db.all<Held>(sql`select * from usage_storage order by user_id`);

  const teamCase = (id: string, lead: string, bodySize: number) =>
    ctx.db.run(sql`insert into team_cases (id, lead_id, charge_ref, body_size, created_at, active_at, changed_at) values (${id}, ${lead}, ${'ref-' + id}, ${bodySize}, ${NOW}, ${NOW}, ${NOW})`);
  const teamBlob = (caseId: string, id: string, size: number) =>
    ctx.db.run(sql`insert into team_blobs (team_case_id, id, storage_key, size, created_at) values (${caseId}, ${id}, ${'k-' + caseId + id}, ${size}, ${NOW})`);
  const page = (id: string, user: string, size: number, extra: { revoked?: boolean; gone?: boolean } = {}) =>
    ctx.db.run(
      sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at, revoked_at) values (${id}, ${user}, ${extra.gone ? 'gone:' + id : 'k-' + id}, ${size}, ${NOW}, ${NOW}, ${extra.revoked ? NOW : null})`,
    );
  const share = (id: string, user: string, size: number, createdAt: number, revoked = false) =>
    ctx.db.run(sql`insert into share_links (id, user_id, storage_key, size, created_at, revoked_at) values (${id}, ${user}, ${'k-' + id}, ${size}, ${createdAt}, ${revoked ? createdAt : null})`);
  const pref = (user: string, key: string, size: number) =>
    ctx.db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values (${user}, ${key}, ${JSON.stringify({ storageKey: 'k', sha256: 'h', size })}, ${NOW})`);

  it('sums what each dentist holds: team files, patient pages, share links, logo and library', async () => {
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    const c = await makeUser(ctx);
    // a leads one case: body 100 + photos 30 + 20 ; another dentist's photo on someone else's case is not a's
    await teamCase('CASEAAAAAAAAAAAA', a.id, 100);
    await teamBlob('CASEAAAAAAAAAAAA', 'p1', 30);
    await teamBlob('CASEAAAAAAAAAAAA', 'p2', 20);
    await teamCase('CASEBBBBBBBBBBBB', b.id, 7);
    // a: two live pages, one stopped, one purged
    await page('PAGE000000000001', a.id, 1000);
    await page('PAGE000000000002', a.id, 500);
    await page('PAGE000000000003', a.id, 9999, { revoked: true });
    await page('PAGE000000000004', a.id, 8888, { gone: true });
    // a: one alive share (made an hour ago), one stopped, one old and never opened (dead after 7 days)
    await share('SHARE00000000001', a.id, 4000, NOW - 3_600_000);
    await share('SHARE00000000002', a.id, 5000, NOW - 3_600_000, true);
    await share('SHARE00000000003', a.id, 6000, NOW - 8 * DAY);
    await pref(a.id, 'logo', 250);
    await pref(a.id, 'library', 4096);
    await pref(a.id, 'doctor_name', 12345); // not a file row: ignored

    const result = await writeUsageStorage(ctx.db, NOW);
    expect(result).toEqual({ dentists: 3, written: 2 });
    const rows = await held();
    expect(rows).toEqual([
      { user_id: a.id, day: TODAY, team_bytes: 150, pages_bytes: 1500, share_bytes: 4000, logo_bytes: 250, library_bytes: 4096 },
      { user_id: b.id, day: TODAY, team_bytes: 7, pages_bytes: 0, share_bytes: 0, logo_bytes: 0, library_bytes: 0 },
    ].sort((x, y) => x.user_id.localeCompare(y.user_id)));
    // c holds nothing: no row at all
    expect(rows.find((r) => r.user_id === c.id)).toBeUndefined();
  });

  it('is idempotent on one day, replaces a dentist who emptied their space, and keeps the earlier days', async () => {
    const a = await makeUser(ctx);
    await page('PAGE000000000001', a.id, 1000);
    await writeUsageStorage(ctx.db, NOW);
    await writeUsageStorage(ctx.db, NOW);
    expect(await held()).toHaveLength(1);

    await ctx.db.run(sql`delete from patient_pages`);
    await writeUsageStorage(ctx.db, NOW);
    expect(await held()).toEqual([]);

    await page('PAGE000000000002', a.id, 300);
    await writeUsageStorage(ctx.db, NOW);
    await writeUsageStorage(ctx.db, NOW + DAY);
    expect((await held()).map((r) => [r.day, r.pages_bytes])).toEqual([
      ['2026-10-12', 300],
      ['2026-10-13', 300],
    ]);
  });

  it('only looks at dentists, never at staff accounts', async () => {
    const owner = await makeUser(ctx, 'owner');
    await page('PAGE000000000001', owner.id, 1000);
    expect(await writeUsageStorage(ctx.db, NOW)).toEqual({ dentists: 0, written: 0 });
    expect(await held()).toEqual([]);
  });

  it(`works in windows of ${STORAGE_DENTISTS_PER_BATCH} dentists, one batch each, and covers every one of them`, async () => {
    const count = STORAGE_DENTISTS_PER_BATCH * 2 + 5;
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      ids.push(id);
      await ctx.db.run(sql`insert into users (id, name, email, phone, password_hash, role) values (${id}, ${'d' + i}, ${id + '@example.com'}, ${'+20' + String(i).padStart(10, '0')}, 'x', 'user')`);
    }
    // the first, a window edge, the first of the next window and the very last each hold a library
    for (const i of [0, STORAGE_DENTISTS_PER_BATCH - 1, STORAGE_DENTISTS_PER_BATCH, count - 1]) await pref(ids[i]!, 'library', i + 1);
    const batch = vi.spyOn(ctx.db, 'batch');
    const result = await writeUsageStorage(ctx.db, NOW);
    expect(batch).toHaveBeenCalledTimes(3);
    expect(result).toEqual({ dentists: count, written: 4 });
    expect((await held()).map((r) => r.library_bytes).sort((x, y) => x - y)).toEqual([1, STORAGE_DENTISTS_PER_BATCH, STORAGE_DENTISTS_PER_BATCH + 1, count]);
  });

  it('holds no name, key or content: only sizes', async () => {
    const columns = await ctx.db.all<{ name: string; type: string }>(sql`select name, type from pragma_table_info('usage_storage')`);
    expect(columns.filter((c) => c.type.toLowerCase() === 'text').map((c) => c.name)).toEqual(['user_id', 'day']);
  });
});

describe('the daily firing writes the snapshot', () => {
  it('runs it after the plan-ending notices, in its own try/catch', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const a = await makeUser(ctx);
    await ctx.db.run(sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at) values ('PAGE000000000001', ${a.id}, 'k1', 77, ${NOW}, ${NOW})`);
    const waiting: Promise<unknown>[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    handleScheduled(() => ({ db: ctx.db, mailer: ctx.mailer, config: ctx.config }), { waitUntil: (p) => void waiting.push(p) }, NOW, () => 3, DAILY_CRON);
    await Promise.all(waiting);
    expect(log).toHaveBeenCalledWith('[usage] storage dentists=1 written=1 d1calls=3');
    expect(await ctx.db.all(sql`select user_id, pages_bytes from usage_storage`)).toEqual([{ user_id: a.id, pages_bytes: 77 }]);

    // a failure stays in the log and never throws out of the firing
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await ctx.db.run(sql`drop table usage_storage`);
    waiting.length = 0;
    handleScheduled(() => ({ db: ctx.db, mailer: ctx.mailer, config: ctx.config }), { waitUntil: (p) => void waiting.push(p) }, NOW, undefined, DAILY_CRON);
    await expect(Promise.all(waiting)).resolves.toBeDefined();
    expect(error).toHaveBeenCalledWith('[usage] the storage snapshot failed:', expect.any(String));
    vi.restoreAllMocks();
    await ctx.close();
  });
});
