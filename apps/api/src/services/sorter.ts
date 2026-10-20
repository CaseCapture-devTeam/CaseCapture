import { sql, type SQL } from 'drizzle-orm';
import {
  SORTER_EMBED_VERSION,
  SORTER_RETENTION_DAYS,
  SORTER_USER_DAILY_MAX,
  SORTER_USER_STORED_MAX,
  sorterModelSchema,
  type PostSorterExamplesAnswer,
  type PostSorterExamplesBody,
  type SorterOverview,
  type SorterModel,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { runAtomic, runAtomicProbe, selectBatch, type BatchItem } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { DAY_MS } from '../lib/billingMath.js';
import { MODEL_KINDS, buildModel, type ModelStats } from './sorterModel.js';

/**
 * THE SHARED PHOTO SORTER, SERVER SIDE. See packages/shared/src/sorter.ts for what may arrive (a numeric fingerprint, a kind, a specialty id, right-or-corrected; NOTHING else: the route's
 * schema is strict) and docs/privacy-photo-sorter-paragraph.md. Every function here costs ONE database call.
 */

export const MODEL_KEY = 'sorter.model';
export const STATS_KEY = 'sorter.stats';

/**
 * Stores a batch of examples in ONE batch: each insert is guarded by the account's daily cap and stored cap (the guards see the rows the earlier statements of the same batch inserted), so a
 * batch can never push an account over a limit. One row per fingerprint per account: a later correction of the same picture replaces the earlier. Returns how many were stored.
 */
export async function ingestSorterExamples(db: Db, userId: string, body: PostSorterExamplesBody, now: number): Promise<PostSorterExamplesAnswer> {
  const since = now - DAY_MS;
  // the same picture twice in one send is one example (the last wins)
  const byVec = new Map<string, (typeof body.examples)[number]>();
  for (const e of body.examples) byVec.set(e.vec, e);
  const list = [...byVec.values()];
  const items: BatchItem<'sqlite'>[] = [];
  for (const e of list) {
    items.push(
      db.run(sql`insert into sorter_examples (id, user_id, kind, specialty, vec, source, created_at)
        select ${crypto.randomUUID()}, ${userId}, ${e.kind}, ${e.specialty}, ${e.vec}, ${e.source}, ${now}
        where (select count(*) from sorter_examples where user_id = ${userId} and created_at > ${since}) < ${SORTER_USER_DAILY_MAX}
          and ((select count(*) from sorter_examples where user_id = ${userId}) < ${SORTER_USER_STORED_MAX} or exists (select 1 from sorter_examples where user_id = ${userId} and vec = ${e.vec}))
        on conflict (user_id, vec) do update set kind = excluded.kind, specialty = excluded.specialty, source = excluded.source, created_at = excluded.created_at`),
    );
  }
  const probe = items.length;
  items.push(db.all(sql`select count(*) as c from sorter_examples where user_id = ${userId} and created_at = ${now} and vec in (${sql.join(list.map((e) => sql`${e.vec}`), sql`, `)})`));
  const result = await runAtomicProbe(db, items, probe);
  const accepted = result.ok ? num(result.probe[0]?.c) : 0;
  return { accepted, skipped: body.examples.length - accepted };
}

/** The shared model as saved, or an empty one (version 0): ONE call. */
export async function readSorterModel(db: Db): Promise<SorterModel> {
  const [rows] = await selectBatch(db, [sql`select value from app_settings where key = ${MODEL_KEY}`]);
  const raw = rows?.[0]?.value;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  const ok = sorterModelSchema.safeParse(parsed);
  return ok.success ? ok.data : { version: 0, ev: SORTER_EMBED_VERSION, builtAt: 0, kinds: {} };
}

export type SorterStats = ModelStats & { builtAt: number };

/** The Console's small "Photo sorter" card: ONE call (counts, the model and its statistics). */
export async function sorterOverview(db: Db, now: number): Promise<SorterOverview> {
  const [byKind, totals, recent, model, stats] = await selectBatch(db, [
    sql`select kind, count(*) as c from sorter_examples group by kind`,
    sql`select count(distinct user_id) as dentists, count(*) as total from sorter_examples`,
    sql`select count(*) as total, coalesce(sum(case when source = 'corrected' then 1 else 0 end), 0) as corrected from sorter_examples where created_at >= ${now - 7 * DAY_MS}`,
    sql`select value from app_settings where key = ${MODEL_KEY}`,
    sql`select value from app_settings where key = ${STATS_KEY}`,
  ]);
  const json = (v: unknown): unknown => {
    if (typeof v !== 'string') return v;
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  };
  const m = sorterModelSchema.safeParse(json(model?.[0]?.value));
  const s = json(stats?.[0]?.value) as Partial<SorterStats> | null;
  const examples: Record<string, number> = {};
  for (const r of byKind ?? []) examples[String(r.kind)] = num(r.c);
  return {
    examples,
    total: num(totals?.[0]?.total),
    dentists: num(totals?.[0]?.dentists),
    last7Days: { total: num(recent?.[0]?.total), corrected: num(recent?.[0]?.corrected) },
    model: m.success
      ? { version: m.data.version, builtAt: m.data.builtAt, kindsReady: Object.keys(m.data.kinds), prototypes: Object.values(m.data.kinds).reduce((a, k) => a + (k?.protos.length ?? 0), 0) }
      : { version: 0, builtAt: 0, kindsReady: [], prototypes: 0 },
    accuracy: s && typeof s.heldOut === 'number' ? { heldOut: s.heldOut, answered: num(s.answered), correct: num(s.correct) } : null,
  };
}

/** The most examples read per kind when the model is built (the newest). */
export const MODEL_READ_PER_KIND = 4_000;

/**
 * The daily job: removes examples older than 365 days, builds the model from the examples left, and saves it (with its statistics) under `app_settings`. The reads are ONE call (the
 * previous model's version, then the newest examples of every kind); the removal and the two writes are ONE batch. Idempotent: the next day simply does it again. A model is only
 * replaced when it changed (a new version number), so devices that already have the newest keep it.
 */
export async function runSorterDaily(db: Db, now: number): Promise<{ built: boolean; version: number; examples: number }> {
  const reads: SQL[] = [sql`select value from app_settings where key = ${MODEL_KEY}`];
  for (const kind of MODEL_KINDS) {
    reads.push(sql`select kind, vec, source from sorter_examples where kind = ${kind} and created_at >= ${now - SORTER_RETENTION_DAYS * DAY_MS} order by created_at desc limit ${MODEL_READ_PER_KIND}`);
  }
  reads.push(sql`select kind, count(*) as c from sorter_examples where created_at >= ${now - SORTER_RETENTION_DAYS * DAY_MS} group by kind`);
  const results = await selectBatch(db, reads);
  const prevRaw = results[0]?.[0]?.value;
  let prev: unknown = prevRaw;
  if (typeof prevRaw === 'string') {
    try {
      prev = JSON.parse(prevRaw);
    } catch {
      prev = null;
    }
  }
  const prevModel = sorterModelSchema.safeParse(prev);
  const rows = MODEL_KINDS.flatMap((_, i) => (results[i + 1] ?? []).map((r) => ({ kind: String(r.kind), vec: String(r.vec), source: String(r.source) })));
  const built = buildModel(rows);
  const counts = results[results.length - 1] ?? [];
  const examples: Record<string, number> = {};
  for (const r of counts) examples[String(r.kind)] = num(r.c);
  const total = Object.values(examples).reduce((a, b) => a + b, 0);

  const items: BatchItem<'sqlite'>[] = [db.run(sql`delete from sorter_examples where created_at < ${now - SORTER_RETENTION_DAYS * DAY_MS}`)];
  const same = prevModel.success && JSON.stringify(prevModel.data.kinds) === JSON.stringify(built.kinds);
  const version = prevModel.success ? prevModel.data.version + (same ? 0 : 1) : Object.keys(built.kinds).length ? 1 : 0;
  if (!same && Object.keys(built.kinds).length) {
    const model: SorterModel = { version, ev: SORTER_EMBED_VERSION, builtAt: now, kinds: built.kinds };
    items.push(
      db.run(sql`insert into app_settings (key, value, updated_at) values (${MODEL_KEY}, ${JSON.stringify(model)}, ${now})
        on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`),
    );
  }
  // the statistics are about the CURRENT examples, every day
  const stats: SorterStats = { ...built.stats, examples, builtAt: now };
  items.push(
    db.run(sql`insert into app_settings (key, value, updated_at) values (${STATS_KEY}, ${JSON.stringify(stats)}, ${now})
      on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`),
  );
  await runAtomic(db, items);
  return { built: !same && Object.keys(built.kinds).length > 0, version, examples: total };
}
