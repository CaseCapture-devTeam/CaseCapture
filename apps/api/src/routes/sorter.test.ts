import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { SORTER_BATCH_MAX, SORTER_USER_DAILY_MAX, SORTER_USER_STORED_MAX, type PostSorterExamplesBody } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { DAILY_CRON, handleScheduled } from '../scheduled.js';
import { runSorterDaily, sorterOverview } from '../services/sorter.js';
import { MODEL_KINDS } from '../services/sorterModel.js';
import { vec } from '../test/sorterHelpers.js';
import { SORTER_SENDS_PER_HOUR } from './sorter.js';

const DAY = 86_400_000;

const example = (kind = 'face', seed = 1, source: 'auto_ok' | 'corrected' = 'corrected') => ({ kind, specialty: 'ortho', vec: vec(kind, seed), source }) as PostSorterExamplesBody['examples'][number];
const body = (...examples: PostSorterExamplesBody['examples']): PostSorterExamplesBody => ({ v: 1, examples: examples.length ? examples : [example()] });

describe('POST /v1/sorter/examples: what the dentists\' sorting teaches the shared sorter', () => {
  let ctx: TestContext;
  let dentist: TestUser;
  beforeEach(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    dentist = await makeUser(ctx);
  });
  afterEach(() => ctx.close());
  const rows = (query: string) => ctx.db.all<Record<string, unknown>>(sql.raw(query));
  const post = (token: string | null, b: unknown) => api(ctx, token, '/v1/sorter/examples', { method: 'POST', body: b });

  describe('who may send, and what', () => {
    it('needs a signed-in account', async () => {
      expect((await post(null, body())).status).toBe(401);
      expect((await post('garbage', body())).status).toBe(401);
      expect(await rows('select 1 from sorter_examples')).toHaveLength(0);
    });

    it('stores a fingerprint with its kind, specialty and source, and nothing else, then answers how many were kept', async () => {
      const res = await post(dentist.token, body(example('intra', 3, 'auto_ok')));
      expect(res.status).toBe(200);
      expect(await json(res)).toEqual({ accepted: 1, skipped: 0 });
      expect(res.headers.get('cache-control')).toBe('no-store');
      const [row] = await rows('select * from sorter_examples');
      expect(row).toMatchObject({ user_id: dentist.id, kind: 'intra', specialty: 'ortho', source: 'auto_ok', vec: vec('intra', 3) });
      expect(Object.keys(row!).sort()).toEqual(['created_at', 'extra', 'id', 'kind', 'source', 'specialty', 'user_id', 'vec']);
    });

    it('NO TEXT GUARD: refuses any field the shared format does not name (a file name, a case id, a note, a date), in the send and in every example', async () => {
      const ok = example();
      for (const bad of [
        { ...body(), fileName: 'IMG-ahmed.jpg' },
        { ...body(), caseId: 'abc' },
        { v: 1, examples: [{ ...ok, name: 'Ahmed Ali' }] },
        { v: 1, examples: [{ ...ok, note: 'front smile' }] },
        { v: 1, examples: [{ ...ok, at: 123 }] },
        { v: 1, examples: [{ ...ok, photoId: 'p1' }] },
      ]) {
        expect((await post(dentist.token, bad)).status, JSON.stringify(bad).slice(0, 70)).toBe(422);
      }
      expect(await rows('select 1 from sorter_examples')).toHaveLength(0);
    });

    it('refuses a fingerprint that is not exactly 64 numbers, an unknown kind or source, a bad specialty, a wrong version and an empty or too long list', async () => {
      const ok = example();
      for (const bad of [
        { v: 1, examples: [{ ...ok, vec: 'abc' }] },
        { v: 1, examples: [{ ...ok, vec: 'A'.repeat(100) }] },
        { v: 1, examples: [{ ...ok, vec: 'I am a patient note, please keep me for later use ok' }] },
        { v: 1, examples: [{ ...ok, kind: 'unused' }] },
        { v: 1, examples: [{ ...ok, kind: 'steps' }] },
        { v: 1, examples: [{ ...ok, source: 'guess' }] },
        { v: 1, examples: [{ ...ok, specialty: 'Dr. Ahmed Clinic' }] },
        { v: 2, examples: [ok] },
        { v: 1, examples: [] },
        { v: 1, examples: Array.from({ length: SORTER_BATCH_MAX + 1 }, (_, i) => example('face', i + 1)) },
      ]) {
        expect((await post(dentist.token, bad)).status, JSON.stringify(bad).slice(0, 70)).toBe(422);
      }
      expect(await rows('select 1 from sorter_examples')).toHaveLength(0);
    });

    it('a body larger than 16 KB is refused', async () => {
      const big = { ...body(), pad: 'x'.repeat(20 * 1024) };
      expect([413, 422]).toContain((await post(dentist.token, big)).status);
    });

    it('the same picture is one example per account: a later correction replaces the earlier (a later silent "right" does not), another account has its own', async () => {
      const other = await makeUser(ctx);
      await post(dentist.token, body(example('face', 1, 'corrected')));
      await post(dentist.token, body({ ...example('face', 1), kind: 'rad', source: 'auto_ok' }));
      await post(other.token, body(example('face', 1)));
      let all = await rows('select user_id, kind, source from sorter_examples order by user_id, kind');
      expect(all).toHaveLength(2);
      expect(all.find((r) => r.user_id === dentist.id)).toMatchObject({ kind: 'face', source: 'corrected' });
      await post(dentist.token, body({ ...example('face', 1), kind: 'rad', source: 'corrected' }));
      all = await rows('select user_id, kind, source from sorter_examples order by user_id, kind');
      expect(all.find((r) => r.user_id === dentist.id)).toMatchObject({ kind: 'rad', source: 'corrected' });
      // the same picture twice in ONE send is one example too
      await post(dentist.token, body(example('ceph', 9), example('ceph', 9)));
      expect(await rows(`select 1 from sorter_examples where user_id = '${dentist.id}'`)).toHaveLength(2);
    });
  });

  describe('limits', () => {
    it('stops at the daily cap per account, storing no more and saying how many were skipped', async () => {
      await ctx.db.run(sql.raw(`insert into sorter_examples (id, user_id, kind, specialty, vec, source, created_at) select 'e' || value, '${dentist.id}', 'face', 'ortho', 'x' || value, 'corrected', ${ctx.now()} from (with recursive n(value) as (select 1 union all select value + 1 from n where value < ${SORTER_USER_DAILY_MAX - 1}) select value from n)`));
      const res = await post(dentist.token, body(example('face', 1), example('intra', 2), example('opg', 3)));
      expect(await json(res)).toEqual({ accepted: 1, skipped: 2 });
      expect(await rows(`select 1 from sorter_examples where user_id = '${dentist.id}'`)).toHaveLength(SORTER_USER_DAILY_MAX);
    });

    it('stops at the stored cap per account (old examples do not count for the day, but they do for the store)', async () => {
      const old = ctx.now() - 3 * DAY;
      await ctx.db.run(sql.raw(`insert into sorter_examples (id, user_id, kind, specialty, vec, source, created_at) select 'e' || value, '${dentist.id}', 'face', 'ortho', 'x' || value, 'corrected', ${old} from (with recursive n(value) as (select 1 union all select value + 1 from n where value < ${SORTER_USER_STORED_MAX}) select value from n)`));
      expect(await json(await post(dentist.token, body(example('face', 1))))).toEqual({ accepted: 0, skipped: 1 });
      // a picture the account already has may still be replaced
      await ctx.db.run(sql.raw(`update sorter_examples set vec = '${vec('face', 7)}' where id = 'e1'`));
      expect(await json(await post(dentist.token, body(example('face', 7, 'corrected'))))).toEqual({ accepted: 1, skipped: 0 });
    });

    it('is rate limited per account', async () => {
      let last = 200;
      for (let i = 0; i < SORTER_SENDS_PER_HOUR + 1; i++) last = (await post(dentist.token, body(example('face', i + 1)))).status;
      expect(last).toBe(429);
    });
  });

  describe('the shared model (GET /v1/sorter/model)', () => {
    it('is public and cached, and empty (version 0) before the first build', async () => {
      const res = await api(ctx, null, '/v1/sorter/model');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toMatch(/public, max-age=\d+/);
      expect(await json(res)).toEqual({ version: 0, ev: 1, builtAt: 0, kinds: {} });
    });

    it('after the daily build it carries a few prototypes per kind, and only fingerprints', async () => {
      const t = ctx.now();
      for (const k of MODEL_KINDS) for (let i = 0; i < 20; i++) await ctx.db.run(sql.raw(`insert into sorter_examples (id, user_id, kind, specialty, vec, source, created_at) values ('${k}${i}', '${dentist.id}', '${k}', 'ortho', '${vec(k, i + 1)}', 'corrected', ${t})`));
      const r = await runSorterDaily(ctx.db, t);
      expect(r).toMatchObject({ built: true, version: 1, examples: 100 });
      const m = await json(await api(ctx, null, '/v1/sorter/model'));
      expect(m.version).toBe(1);
      expect(Object.keys(m.kinds).sort()).toEqual([...MODEL_KINDS].sort());
      expect(JSON.stringify(m)).not.toMatch(/user|case|name|photo/i);
      for (const k of Object.values<{ protos: string[]; n: number }>(m.kinds)) for (const p of k.protos) expect(p).toMatch(/^[A-Za-z0-9+/]{86}==$/);
      expect(JSON.stringify(m).length).toBeLessThan(60_000);
    });

    it('the daily build is repeatable: the same examples give the same version, new ones give the next', async () => {
      const t = ctx.now();
      const add = async (from: number, to: number) => {
        for (const k of MODEL_KINDS) for (let i = from; i < to; i++) await ctx.db.run(sql.raw(`insert into sorter_examples (id, user_id, kind, specialty, vec, source, created_at) values ('${k}${i}', '${dentist.id}', '${k}', 'ortho', '${vec(k, i + 1)}', 'corrected', ${t})`));
      };
      await add(0, 20);
      expect((await runSorterDaily(ctx.db, t)).version).toBe(1);
      expect(await runSorterDaily(ctx.db, t + DAY)).toMatchObject({ built: false, version: 1 });
      await add(20, 40);
      expect(await runSorterDaily(ctx.db, t + 2 * DAY)).toMatchObject({ built: true, version: 2 });
    });
  });

  describe('retention, accounts and the Console card', () => {
    it('the daily job removes examples older than 365 days and keeps the rest', async () => {
      const t = ctx.now();
      await ctx.db.run(sql.raw(`insert into sorter_examples (id, user_id, kind, specialty, vec, source, created_at) values ('old', '${dentist.id}', 'face', 'ortho', '${vec('face', 1)}', 'corrected', ${t - 366 * DAY}), ('new', '${dentist.id}', 'face', 'ortho', '${vec('face', 2)}', 'corrected', ${t - 364 * DAY})`));
      await runSorterDaily(ctx.db, t);
      expect((await rows('select id from sorter_examples')).map((r) => r.id)).toEqual(['new']);
    });

    it('deleting the account removes its examples at once', async () => {
      const other = await makeUser(ctx);
      await post(dentist.token, body(example('face', 1)));
      await post(other.token, body(example('face', 2)));
      await ctx.db.run(sql.raw(`delete from users where id = '${dentist.id}'`));
      expect((await rows('select user_id from sorter_examples')).map((r) => r.user_id)).toEqual([other.id]);
    });

    it('the daily firing builds the model in its own try/catch (a failure only logs)', async () => {
      const waiting: Promise<unknown>[] = [];
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const run = () => handleScheduled(() => ({ db: ctx.db, mailer: ctx.mailer, config: ctx.config }), { waitUntil: (p) => void waiting.push(p) }, ctx.now(), () => 1, DAILY_CRON);
      run();
      await Promise.all(waiting);
      expect(log).toHaveBeenCalledWith('[sorter] version=0 built=false examples=0 d1calls=1');
      await ctx.db.run(sql`drop table sorter_examples`);
      waiting.length = 0;
      run();
      await expect(Promise.all(waiting)).resolves.toBeDefined();
      expect(error).toHaveBeenCalledWith('[sorter] the daily model build failed:', expect.any(String));
      vi.restoreAllMocks();
    });

    it('the overview for the Console counts examples, dentists, corrections, the model and its accuracy on held-out examples', async () => {
      const t = ctx.now();
      for (const k of MODEL_KINDS) for (let i = 0; i < 40; i++) await ctx.db.run(sql.raw(`insert into sorter_examples (id, user_id, kind, specialty, vec, source, created_at) values ('${k}${i}', '${dentist.id}', '${k}', 'ortho', '${vec(k, i + 1)}', '${i % 2 ? 'auto_ok' : 'corrected'}', ${t})`));
      await runSorterDaily(ctx.db, t);
      const o = await sorterOverview(ctx.db, t);
      expect(o.total).toBe(200);
      expect(o.dentists).toBe(1);
      expect(o.examples['face']).toBe(40);
      expect(o.last7Days).toEqual({ total: 200, corrected: 100 });
      expect(o.model).toMatchObject({ version: 1, kindsReady: expect.arrayContaining(['face', 'opg']) });
      expect(o.accuracy!.heldOut).toBeGreaterThan(20);
      expect(o.accuracy!.correct).toBeGreaterThanOrEqual(o.accuracy!.answered * 0.9);
    });
  });
});
