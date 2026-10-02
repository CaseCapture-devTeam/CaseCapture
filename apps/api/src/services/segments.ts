import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import {
  MAX_CUSTOM_SEGMENTS,
  OPPORTUNITY_IDS,
  SEGMENT_PREVIEW_SAMPLE,
  isOpportunityId,
  type OpportunityId,
  type SegmentCreateInput,
  type SegmentDto,
  type SegmentPatchInput,
  type SegmentPreviewInput,
  type SegmentPreviewResponse,
  type SegmentRule,
  type SegmentsResponse,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, guardExists, guardMissing, optimistic, queryRows, RETRY, runAtomic, selectBatch } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { campaigns, segments } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { readInsightSettings } from './adminInsights.js';
import { auditStmt, type AuditCtx } from './audit.js';
import type { JsonCache } from './cache.js';
import { opportunityCountsSql, type OpportunityContext } from './insightOpportunities.js';
import { builtinCountSql, builtinSampleSql, countRuleSql, sampleRuleSql } from './segmentSql.js';

/**
 * Segments: saved rules (custom) plus the six built-in Insights groups (read-only rows with `builtin_id`).
 * Counts are live (computed from the database) but cached for a minute, because every Messaging page view asks for all of them.
 * Segment rows hold rules only - no dentist's data.
 */

export const SEGMENT_COUNTS_CACHE_KEY = 'segments:counts:v1';
export const SEGMENT_COUNTS_CACHE_SECONDS = 60;

type Row = typeof segments.$inferSelect;

/** What the builtin rows keep in `rule` (never evaluated: the Insights definition is used). */
const PLACEHOLDER_RULE = { all: [] } as unknown as SegmentRule;

export function toSegmentDto(row: Row, count: number): SegmentDto {
  const builtinId = row.builtinId && isOpportunityId(row.builtinId) ? row.builtinId : null;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    rule: builtinId ? PLACEHOLDER_RULE : (row.rule as SegmentRule),
    builtinId,
    count,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Forget the cached counts (call after any segment write). */
export async function invalidateSegmentCounts(cache: JsonCache): Promise<void> {
  await cache.delete(SEGMENT_COUNTS_CACHE_KEY).catch(() => undefined);
}

/** Live counts of every segment in ONE database call (after the settings read). */
async function computeCounts(db: Db, rows: Row[], now: number): Promise<Record<string, number>> {
  const ctx: OpportunityContext = { now, ...(await readInsightSettings(db)) };
  const custom = rows.filter((r) => !r.builtinId);
  const [builtinRows, ...customRows] = await selectBatch(db, [opportunityCountsSql(ctx), ...custom.map((r) => countRuleSql(r.rule as SegmentRule, ctx))]);
  const counts: Record<string, number> = {};
  for (const r of rows) if (r.builtinId) counts[r.id] = num(builtinRows?.[0]?.[r.builtinId]);
  custom.forEach((r, i) => {
    counts[r.id] = num(customRows[i]?.[0]?.n);
  });
  return counts;
}

/** Every segment with its live count (built-ins first, in the Insights order). */
export async function listSegments(db: Db, cache: JsonCache, now: number): Promise<SegmentsResponse> {
  const rows = await db.select().from(segments).where(isNull(segments.deletedAt)).orderBy(asc(segments.createdAt), asc(segments.id));

  let counts: Record<string, number> | null = null;
  let computedAt = now;
  const hit = await cache.get(SEGMENT_COUNTS_CACHE_KEY).catch(() => null);
  if (hit) {
    try {
      const parsed = JSON.parse(hit) as { counts: Record<string, number>; computedAt: number };
      if (parsed && typeof parsed.counts === 'object' && typeof parsed.computedAt === 'number') {
        counts = parsed.counts;
        computedAt = parsed.computedAt;
      }
    } catch {
      /* a damaged copy is recomputed */
    }
  }
  // A segment created after the copy was made has no count in it: recompute.
  if (!counts || rows.some((r) => counts![r.id] === undefined)) {
    counts = await computeCounts(db, rows, now);
    computedAt = now;
    await cache.put(SEGMENT_COUNTS_CACHE_KEY, JSON.stringify({ counts, computedAt }), SEGMENT_COUNTS_CACHE_SECONDS).catch(() => undefined);
  }

  const dto = (r: Row) => toSegmentDto(r, counts![r.id] ?? 0);
  const order = (id: string | null) => (id ? OPPORTUNITY_IDS.indexOf(id as OpportunityId) : -1);
  return {
    builtin: rows.filter((r) => r.builtinId).sort((a, b) => order(a.builtinId) - order(b.builtinId)).map(dto),
    custom: rows.filter((r) => !r.builtinId).map(dto),
    computedAt: new Date(computedAt).toISOString(),
  };
}

async function loadLive(db: Db, id: string): Promise<Row> {
  const [row] = await db.select().from(segments).where(and(eq(segments.id, id), isNull(segments.deletedAt))).limit(1);
  if (!row) throw new ApiError(404, 'not_found', 'Segment not found.');
  return row;
}

/** A segment row by id for a campaign to point at (404 when missing or deleted). */
export const getLiveSegment = loadLive;

/** Count and a first-names sample for a rule, a built-in group or a saved segment, without saving anything. */
export async function previewSegment(db: Db, input: SegmentPreviewInput, now: number): Promise<SegmentPreviewResponse> {
  const ctx: OpportunityContext = { now, ...(await readInsightSettings(db)) };
  let builtin: OpportunityId | null = null;
  let rule: SegmentRule | null = null;
  if ('rule' in input) rule = input.rule;
  else if ('builtinId' in input) builtin = input.builtinId;
  else {
    const row = await loadLive(db, input.segmentId);
    if (row.builtinId && isOpportunityId(row.builtinId)) builtin = row.builtinId;
    else rule = row.rule as SegmentRule;
  }
  const [countRows, sampleRows] = await selectBatch(
    db,
    builtin
      ? [builtinCountSql(builtin, ctx), builtinSampleSql(builtin, ctx, SEGMENT_PREVIEW_SAMPLE)]
      : [countRuleSql(rule!, ctx), sampleRuleSql(rule!, ctx, SEGMENT_PREVIEW_SAMPLE)],
  );
  const count = num(countRows?.[0]?.n);
  return { count, sample: (sampleRows ?? []).map((r) => ({ id: String(r.id), name: String(r.name ?? '') })) };
}

// ---------------------------------------------------------------- writes (each is one guarded batch with its audit row)

export async function createSegment(db: Db, cache: JsonCache, ctx: AuditCtx, input: SegmentCreateInput): Promise<SegmentDto> {
  const id = crypto.randomUUID();
  const description = input.description?.trim() ? input.description : null;
  const done = await runAtomic(db, [
    // Fifty saved segments at most (the count query of the list is one statement per rule).
    guard(db, sql`(select count(*) from ${segments} where ${segments.builtinId} is null and ${segments.deletedAt} is null) < ${MAX_CUSTOM_SEGMENTS}`),
    db.insert(segments).values({ id, name: input.name, description, rule: input.rule, createdBy: ctx.actorId, createdAt: new Date(ctx.now), updatedAt: new Date(ctx.now) }),
    auditStmt(db, ctx, 'segment.create', { type: 'segment', id }, null, { name: input.name, rule: input.rule }),
  ]);
  if (!done) throw new ApiError(409, 'segment_limit', `You can save up to ${MAX_CUSTOM_SEGMENTS} segments. Delete one you no longer use first.`);
  await invalidateSegmentCounts(cache);
  const row = await loadLive(db, id);
  const [count] = await computeCountsFor(db, [row], ctx.now);
  return toSegmentDto(row, count ?? 0);
}

async function computeCountsFor(db: Db, rows: Row[], now: number): Promise<number[]> {
  const counts = await computeCounts(db, rows, now);
  return rows.map((r) => counts[r.id] ?? 0);
}

export async function updateSegment(db: Db, cache: JsonCache, ctx: AuditCtx, id: string, patch: SegmentPatchInput): Promise<SegmentDto> {
  await optimistic(async () => {
    const before = await loadLive(db, id);
    if (before.builtinId) throw new ApiError(409, 'builtin_read_only', 'The built-in segments cannot be changed.');
    const next = {
      name: patch.name ?? before.name,
      description: patch.description === undefined ? before.description : patch.description?.trim() ? patch.description : null,
      rule: patch.rule ?? (before.rule as SegmentRule),
    };
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from ${segments} where ${segments.id} = ${id} and ${segments.deletedAt} is null and ${segments.builtinId} is null and ${segments.updatedAt} = ${before.updatedAt.getTime()}`),
      db.update(segments).set({ ...next, updatedAt: new Date(ctx.now) }).where(eq(segments.id, id)),
      auditStmt(db, ctx, 'segment.update', { type: 'segment', id }, { name: before.name, rule: before.rule }, { name: next.name, rule: next.rule }),
    ]);
    return done ? true : RETRY;
  });
  await invalidateSegmentCounts(cache);
  const row = await loadLive(db, id);
  const [count] = await computeCountsFor(db, [row], ctx.now);
  return toSegmentDto(row, count ?? 0);
}

/** Soft delete. A segment that a draft, running or paused campaign still points at cannot be deleted (409). */
export async function deleteSegment(db: Db, cache: JsonCache, ctx: AuditCtx, id: string): Promise<void> {
  const inUse = sql`select 1 from ${campaigns} where ${campaigns.segmentId} = ${id} and ${campaigns.status} in ('draft', 'active', 'paused') and ${campaigns.kind} in ('announcement', 'gift')`;
  await optimistic(async () => {
    const before = await loadLive(db, id);
    if (before.builtinId) throw new ApiError(409, 'builtin_read_only', 'The built-in segments cannot be deleted.');
    const used = await queryRows<{ n: unknown }>(db, sql`select count(*) as n from (${inUse})`);
    if (num(used[0]?.n) > 0) throw new ApiError(409, 'segment_in_use', 'A campaign that is not finished still uses this segment.');
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from ${segments} where ${segments.id} = ${id} and ${segments.deletedAt} is null and ${segments.builtinId} is null`),
      guardMissing(db, inUse),
      db.update(segments).set({ deletedAt: new Date(ctx.now), updatedAt: new Date(ctx.now) }).where(eq(segments.id, id)),
      auditStmt(db, ctx, 'segment.delete', { type: 'segment', id }, { name: before.name, rule: before.rule }, null),
    ]);
    return done ? true : RETRY;
  });
  await invalidateSegmentCounts(cache);
}
