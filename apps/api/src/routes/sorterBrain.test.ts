import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { SORTER_EXTRA_DIM, sorterModelSchema } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { runSorterDaily, sorterOverview } from '../services/sorter.js';
import { vec } from '../test/sorterHelpers.js';

/** The extra numbers of a synthetic photo of a kind (no real picture): its colours and shape differ by kind. */
const extra = (kind: string, seed: number): number[] => {
  const x = new Array<number>(SORTER_EXTRA_DIM).fill(0);
  const j = ((seed * 37) % 100) / 2000;
  x[0] = kind === 'face' ? 0.5 + j : 0.02 + j; // skin
  x[1] = kind === 'intra' ? 0.5 + j : 0.02; // mouth
  x[11] = kind === 'ceph' ? 0.4 + j : 0.05; // dark
  x[14] = kind === 'face' ? 1 : 0; // a face was found
  x[SORTER_EXTRA_DIM - 1] = kind === 'ceph' ? 1 : 0; // gray
  return x;
};
const KINDS = ['face', 'intra', 'ceph'] as const;

describe('the nightly brain, taught by many dentists through the real route', () => {
  let ctx: TestContext;
  let dentists: TestUser[];
  beforeEach(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    dentists = [];
    for (let i = 0; i < 12; i++) dentists.push(await makeUser(ctx));
  });
  afterEach(() => ctx.close());

  const teach = async (who: TestUser, from: number, n: number, withExtras = true) => {
    const examples = KINDS.flatMap((k) => Array.from({ length: n }, (_, i) => ({ kind: k, specialty: 'ortho', vec: vec(k, from + i), source: 'auto_ok', ...(withExtras ? { x: extra(k, from + i) } : {}) })));
    for (let i = 0; i < examples.length; i += 25) {
      const res = await api(ctx, who.token, '/v1/sorter/examples', { method: 'POST', body: { v: 1, ...(withExtras ? { xv: 1 } : {}), examples: examples.slice(i, i + 25) } });
      expect(res.status).toBe(200);
    }
  };

  it('stores the extra numbers only with their version, as numbers', async () => {
    await teach(dentists[0]!, 1, 2, true);
    await teach(dentists[1]!, 100, 2, false);
    const rows = await ctx.db.all<{ user_id: string; extra: string | null }>(sql`select user_id, extra from sorter_examples`);
    expect(rows.filter((r) => r.user_id === dentists[0]!.id).every((r) => JSON.parse(r.extra!).length === SORTER_EXTRA_DIM)).toBe(true);
    expect(rows.filter((r) => r.user_id === dentists[1]!.id).every((r) => r.extra === null)).toBe(true);
  });

  it('12 dentists teach face / intraoral / ceph: the brain is built, each kind passes the gate, and the model every device downloads carries it (nothing about a person)', async () => {
    for (const [i, d] of dentists.entries()) await teach(d, i * 1000, 10);
    const r = await runSorterDaily(ctx.db, ctx.now());
    expect(r.built).toBe(true);
    const m = await json(await api(ctx, null, '/v1/sorter/model'));
    const parsed = sorterModelSchema.safeParse(m);
    expect(parsed.success).toBe(true);
    expect(parsed.data!.brain!.on.sort()).toEqual(['ceph', 'face', 'intra']);
    expect(JSON.stringify(m)).not.toMatch(/user|dentist|case|name|photo|@/i);
    expect(JSON.stringify(m).length).toBeLessThan(60_000);
    const o = await sorterOverview(ctx.db, ctx.now());
    expect(o.withExtras).toBe(12 * 30);
    expect(o.brain!.kinds.face).toMatchObject({ dentists: 12, on: true });
  });

  it('a few dentists only: a brain is trained, but no kind is switched on yet, and the Console says why', async () => {
    for (const [i, d] of dentists.slice(0, 4).entries()) await teach(d, i * 1000, 12);
    await runSorterDaily(ctx.db, ctx.now());
    const m = sorterModelSchema.parse(await json(await api(ctx, null, '/v1/sorter/model')));
    expect(m.brain?.on ?? []).toEqual([]);
    const o = await sorterOverview(ctx.db, ctx.now());
    expect(o.brain!.kinds.intra).toMatchObject({ dentists: 4, on: false, waiting: 'dentists' });
  });

  it('the nightly job is repeatable: nothing new, the same version', async () => {
    for (const [i, d] of dentists.entries()) await teach(d, i * 1000, 6);
    const a = await runSorterDaily(ctx.db, ctx.now());
    const b = await runSorterDaily(ctx.db, ctx.now() + 86_400_000);
    expect(b).toMatchObject({ built: false, version: a.version });
  });
});

describe('the review fixes on the server', () => {
  let ctx: TestContext;
  let d: TestUser;
  beforeEach(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    d = await makeUser(ctx);
  });
  afterEach(() => ctx.close());
  const send = (source: 'auto_ok' | 'corrected', kind: string) =>
    api(ctx, d.token, '/v1/sorter/examples', { method: 'POST', body: { v: 1, xv: 1, examples: [{ kind, specialty: 'ortho', vec: vec('face', 5), source, x: extra(kind, 5) }] } });

  it('a later silent "right" never replaces a correction of the same picture; a new correction does', async () => {
    expect((await send('corrected', 'intra')).status).toBe(200);
    expect((await send('auto_ok', 'face')).status).toBe(200);
    let [row] = await ctx.db.all<{ kind: string; source: string }>(sql`select kind, source from sorter_examples`);
    expect(row).toEqual({ kind: 'intra', source: 'corrected' });
    await send('corrected', 'ceph');
    [row] = await ctx.db.all<{ kind: string; source: string }>(sql`select kind, source from sorter_examples`);
    expect(row).toEqual({ kind: 'ceph', source: 'corrected' });
  });

  it('the extra numbers are stored to 3 decimals only', async () => {
    const x = extra('face', 5).map((v, i) => (i === 0 ? 0.123456789 : v));
    await api(ctx, d.token, '/v1/sorter/examples', { method: 'POST', body: { v: 1, xv: 1, examples: [{ kind: 'face', specialty: 'ortho', vec: vec('face', 6), source: 'auto_ok', x }] } });
    const [row] = await ctx.db.all<{ extra: string }>(sql`select extra from sorter_examples`);
    expect(JSON.parse(row!.extra)[0]).toBe(0.123);
  });

  it('when every example is gone, the next night replaces the model with an empty one (no stale brain stays in use)', async () => {
    const many: TestUser[] = [];
    for (let i = 0; i < 12; i++) many.push(await makeUser(ctx));
    for (const [i, u] of many.entries())
      for (let j = 0; j < 30; j += 25)
        await api(ctx, u.token, '/v1/sorter/examples', {
          method: 'POST',
          body: { v: 1, xv: 1, examples: KINDS.flatMap((k) => Array.from({ length: 8 }, (_, n) => ({ kind: k, specialty: 'ortho', vec: vec(k, i * 100 + n + j), source: 'auto_ok', x: extra(k, i * 100 + n) }))).slice(0, 24) },
        });
    const a = await runSorterDaily(ctx.db, ctx.now());
    expect(a.built).toBe(true);
    await ctx.db.run(sql`delete from sorter_examples`);
    const b = await runSorterDaily(ctx.db, ctx.now() + 86_400_000);
    expect(b).toMatchObject({ built: true, version: a.version + 1 });
    const m = sorterModelSchema.parse(await json(await api(ctx, null, '/v1/sorter/model')));
    expect(m.brain).toBeUndefined();
    expect(m.kinds).toEqual({});
    // and the night after, nothing changes
    expect(await runSorterDaily(ctx.db, ctx.now() + 2 * 86_400_000)).toMatchObject({ built: false, version: b.version });
  });
});
