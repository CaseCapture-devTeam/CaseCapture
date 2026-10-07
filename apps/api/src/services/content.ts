import { desc, eq, sql } from 'drizzle-orm';
import {
  defaultContentDoc,
  diffContent,
  KNOWN_WIDGET_IDS,
  parseContent,
  parseContentDraft,
  recordsNewSeen,
  sameContent,
  seenWholeCatalogue,
  type ContentDoc,
  type ContentDraftResponse,
  type ContentIssue,
  type ContentVersionRow,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, guardExists, guardMissing, optimistic, RETRY, runAtomic, type BatchItem } from '../db/atomic.js';
import { contentDrafts, contentVersions, users } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { auditStmt, type AuditCtx } from './audit.js';

/**
 * The dental content published to every dentist's app. Versions are append-only (a rollback adds a NEW version that
 * copies an old one); there is one shared draft. Until something is published, the effective content is the
 * built-in content as version 0.
 */

const MAX_ISSUES = 200;

/** Invalid content: 422 with every problem as { path, code, message } (never the content itself). */
export function invalidContent(issues: ContentIssue[]): ApiError {
  return new ApiError(
    422,
    'invalid_content',
    'The content is not valid.',
    issues.slice(0, MAX_ISSUES).map((i) => ({ path: i.path, code: i.code, message: i.message })),
  );
}

type VersionRow = typeof contentVersions.$inferSelect;

/** A stored document with the version fields the database knows (so they can never disagree with the row). */
function stamp(row: Pick<VersionRow, 'version' | 'doc' | 'note' | 'publishedAt'>): ContentDoc {
  const parsed = parseContent({ ...(row.doc as object), version: row.version, publishedAt: row.publishedAt.toISOString(), note: row.note });
  // A stored version was validated when it was published; if the rules have tightened since, do not take the API down.
  return parsed.ok
    ? parsed.doc
    : ({ ...(row.doc as ContentDoc), version: row.version, publishedAt: row.publishedAt.toISOString(), note: row.note } as ContentDoc);
}

/** The newest published version number (0 = nothing published yet). */
export async function currentContentVersion(conn: Db): Promise<number> {
  const [row] = await conn
    .select({ v: sql<number>`coalesce(max(${contentVersions.version}), 0)` })
    .from(contentVersions);
  return row?.v ?? 0;
}

/** What dentists' apps get: the newest published version, or the built-in content (version 0). */
export async function getEffectiveContent(conn: Db): Promise<ContentDoc> {
  const [row] = await conn.select().from(contentVersions).orderBy(desc(contentVersions.version)).limit(1);
  return row ? stamp(row) : defaultContentDoc();
}

async function getDraftRow(conn: Db) {
  const [row] = await conn
    .select({ doc: contentDrafts.doc, updatedAt: contentDrafts.updatedAt, updatedBy: contentDrafts.updatedBy, updatedByName: users.name })
    .from(contentDrafts)
    .leftJoin(users, eq(contentDrafts.updatedBy, users.id))
    .where(eq(contentDrafts.id, 'main'))
    .limit(1);
  return row ?? null;
}

/** The draft the editor works on: the saved draft, else the newest published version, else the built-in content. */
export async function getDraftState(conn: Db): Promise<ContentDraftResponse> {
  const published = await getEffectiveContent(conn);
  const draft = await getDraftRow(conn);
  if (!draft) {
    return {
      doc: published,
      source: published.version === 0 ? 'builtin' : 'published',
      publishedVersion: published.version,
      dirty: false,
      updatedAt: null,
      updatedBy: null,
    };
  }
  const parsed = parseContent({ ...(draft.doc as object), version: published.version, publishedAt: null, note: '' });
  const doc = parsed.ok
    ? parsed.doc
    : ({ ...(draft.doc as ContentDoc), version: published.version, publishedAt: null, note: '' } as ContentDoc);
  return {
    doc,
    source: 'draft',
    publishedVersion: published.version,
    // A draft that records newly seen tools (the owner kept or removed them) is something to publish, even if the content is the same.
    dirty: !sameContent(doc, published) || recordsNewSeen(doc, published),
    updatedAt: draft.updatedAt.toISOString(),
    updatedBy: draft.updatedBy ? { id: draft.updatedBy, name: draft.updatedByName ?? '' } : null,
  };
}

/** Compact "what changed" for the audit trail. */
function auditDiff(before: ContentDoc, after: ContentDoc) {
  const d = diffContent(before, after);
  return {
    specialtiesAdded: d.specialtiesAdded,
    specialtiesRemoved: d.specialtiesRemoved,
    specialtiesChanged: d.specialtiesChanged,
    added: d.added.slice(0, 50),
    removed: d.removed.slice(0, 50),
    changed: d.changed.slice(0, 50),
    orderChanged: d.orderChanged,
    accessChanged: d.accessChanged,
    defaultsChanged: d.defaultsChanged,
    toothOptionsChanged: d.toothOptionsChanged,
  };
}

/** Batch guard: the newest published version is still `version` (nobody published or rolled back since we read it). */
const newestVersionIs = (db: Db, version: number) => guard(db, sql`(select coalesce(max(${contentVersions.version}), 0) from ${contentVersions}) = ${version}`);

/** Batch guard: the draft row is exactly as we read it (same content, same save time), or still absent. */
const draftIs = (db: Db, draft: { doc: unknown; updatedAt: Date } | null) =>
  draft
    ? guardExists(db, sql`select 1 from ${contentDrafts} where ${contentDrafts.id} = 'main' and ${contentDrafts.updatedAt} = ${draft.updatedAt.getTime()}`)
    : guardMissing(db, sql`select 1 from ${contentDrafts} where ${contentDrafts.id} = 'main'`);

/** Save the draft (validated). `action` is what the audit trail calls it ('content.draft_saved' or 'content.imported'). */
export async function saveDraft(
  db: Db,
  ctx: AuditCtx,
  input: unknown,
  action: 'content.draft_saved' | 'content.imported' = 'content.draft_saved',
): Promise<ContentDraftResponse> {
  await optimistic(async () => {
    const published = await getEffectiveContent(db);
    const parsed = parseContentDraft(input, published.version);
    if (!parsed.ok) throw invalidContent(parsed.issues);
    const doc: ContentDoc = { ...parsed.doc, version: published.version, publishedAt: null, note: '' };

    const before = await getDraftRow(db);
    const unchanged = before && sameContent(before.doc as ContentDoc, doc) && !recordsNewSeen(doc, before.doc as ContentDoc);
    if (unchanged && action !== 'content.imported') return true;
    const base = before ? (before.doc as ContentDoc) : published;
    const done = await runAtomic(db, [
      newestVersionIs(db, published.version),
      draftIs(db, before),
      db
        .insert(contentDrafts)
        .values({ id: 'main', doc, updatedBy: ctx.actorId, updatedAt: new Date(ctx.now) })
        .onConflictDoUpdate({ target: contentDrafts.id, set: { doc, updatedBy: ctx.actorId, updatedAt: new Date(ctx.now) } }),
      auditStmt(db, ctx, action, { type: 'content', id: 'draft' }, null, null, {
        baseVersion: published.version,
        diff: auditDiff(base, doc),
      }),
    ]);
    return done ? true : RETRY;
  });
  return getDraftState(db);
}

export async function discardDraft(db: Db, ctx: AuditCtx): Promise<ContentDraftResponse> {
  await optimistic(async () => {
    const draft = await getDraftRow(db);
    if (!draft) return true;
    const done = await runAtomic(db, [
      draftIs(db, draft),
      db.delete(contentDrafts).where(eq(contentDrafts.id, 'main')),
      auditStmt(db, ctx, 'content.draft_discarded', { type: 'content', id: 'draft' }),
    ]);
    return done ? true : RETRY;
  });
  return getDraftState(db);
}

async function actorRef(db: Db, id: string | null): Promise<{ id: string; name: string } | null> {
  if (!id) return null;
  const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, id)).limit(1);
  return { id, name: u?.name ?? '' };
}

/**
 * The statement that appends a version. The number is explicit (newest + 1) and the batch is guarded by
 * `newestVersionIs`, so two publishes at the same moment can never both take the same number: the loser starts again.
 */
function insertVersionStmt(db: Db, ctx: AuditCtx, version: number, doc: ContentDoc, note: string, isRollbackOf: number | null): { stored: ContentDoc; stmt: BatchItem<'sqlite'> } {
  const publishedAt = new Date(ctx.now);
  const stored: ContentDoc = { ...doc, version, publishedAt: publishedAt.toISOString(), note };
  return { stored, stmt: db.insert(contentVersions).values({ version, doc: stored, note, publishedBy: ctx.actorId, publishedAt, isRollbackOf }) };
}

/**
 * The document with the "seen tools" snapshot stamped: every tool of the catalogue at this moment. A tool the owner left out of a
 * specialty is therefore remembered as a choice, and is not offered to dentists again later. Whatever the editor sent is replaced
 * (the server alone decides what the catalogue was), and the result is checked with the shared rules before it is stored.
 */
export function withCatalogueSnapshot(doc: ContentDoc): ContentDoc {
  const stamped: ContentDoc = { ...doc, seenWidgets: [...KNOWN_WIDGET_IDS] };
  const check = parseContent(stamped);
  if (!check.ok) throw invalidContent(check.issues);
  return check.doc;
}

/** Publish the draft as the next version. It reaches every dentist's app on its next sync. */
export async function publishDraft(db: Db, ctx: AuditCtx, note: string): Promise<ContentVersionRow> {
  return optimistic(async () => {
    const draft = await getDraftRow(db);
    if (!draft) throw new ApiError(409, 'no_draft', 'There is no draft to publish.');
    const published = await getEffectiveContent(db);
    const parsed = parseContentDraft(draft.doc, published.version);
    if (!parsed.ok) throw invalidContent(parsed.issues);
    // The very first publish may equal the built-in content; after that an unchanged draft is not a new version - unless the
    // published version has not yet seen every tool of the catalogue: publishing then records them as seen (the owner may have
    // removed the newly offered tools, and that choice must stick).
    if (published.version > 0 && sameContent(parsed.doc, published) && seenWholeCatalogue(published))
      throw new ApiError(409, 'no_changes', 'The draft is the same as the published content.');

    const { stored, stmt } = insertVersionStmt(db, ctx, published.version + 1, withCatalogueSnapshot(parsed.doc), note, null);
    const done = await runAtomic(db, [
      newestVersionIs(db, published.version),
      draftIs(db, draft),
      stmt,
      db.delete(contentDrafts).where(eq(contentDrafts.id, 'main')),
      auditStmt(
        db,
        ctx,
        'content.published',
        { type: 'content', id: String(stored.version) },
        { version: published.version },
        { version: stored.version, note },
        { diff: auditDiff(published, stored) },
      ),
    ]);
    if (!done) return RETRY;
    return {
      version: stored.version,
      note,
      publishedBy: await actorRef(db, ctx.actorId),
      publishedAt: stored.publishedAt!,
      isRollbackOf: null,
    };
  });
}

/** Republish an earlier version as a NEW version (history is never rewritten). An unpublished draft is left alone. */
export async function rollbackTo(db: Db, ctx: AuditCtx, version: number, note?: string): Promise<ContentVersionRow> {
  return optimistic(async () => {
    const [target] = await db.select().from(contentVersions).where(eq(contentVersions.version, version)).limit(1);
    if (!target) throw new ApiError(404, 'not_found', 'Version not found.');
    const published = await getEffectiveContent(db);
    const parsed = parseContent(stamp(target));
    if (!parsed.ok) throw invalidContent(parsed.issues);
    if (sameContent(parsed.doc, published))
      throw new ApiError(409, 'already_current', 'The published content is already the same as this version.');

    const text = (note ?? '').trim() || `Rolled back to version ${version}`;
    const { stored, stmt } = insertVersionStmt(db, ctx, published.version + 1, parsed.doc, text, version);
    const done = await runAtomic(db, [
      newestVersionIs(db, published.version),
      stmt,
      auditStmt(
        db,
        ctx,
        'content.rolled_back',
        { type: 'content', id: String(stored.version) },
        { version: published.version },
        { version: stored.version, note: text },
        { rolledBackTo: version, diff: auditDiff(published, stored) },
      ),
    ]);
    if (!done) return RETRY;
    return {
      version: stored.version,
      note: text,
      publishedBy: await actorRef(db, ctx.actorId),
      publishedAt: stored.publishedAt!,
      isRollbackOf: version,
    };
  });
}

/** Newest first. The documents themselves are not listed (fetch one with getVersionDoc). */
export async function listVersions(db: Db, limit = 200): Promise<ContentVersionRow[]> {
  const rows = await db
    .select({
      version: contentVersions.version,
      note: contentVersions.note,
      publishedBy: contentVersions.publishedBy,
      publishedByName: users.name,
      publishedAt: contentVersions.publishedAt,
      isRollbackOf: contentVersions.isRollbackOf,
    })
    .from(contentVersions)
    .leftJoin(users, eq(contentVersions.publishedBy, users.id))
    .orderBy(desc(contentVersions.version))
    .limit(limit);
  return rows.map((r) => ({
    version: r.version,
    note: r.note,
    publishedBy: r.publishedBy ? { id: r.publishedBy, name: r.publishedByName ?? '' } : null,
    publishedAt: r.publishedAt.toISOString(),
    isRollbackOf: r.isRollbackOf,
  }));
}

export async function getVersionDoc(db: Db, version: number): Promise<ContentDoc> {
  const [row] = await db.select().from(contentVersions).where(eq(contentVersions.version, version)).limit(1);
  if (!row) throw new ApiError(404, 'not_found', 'Version not found.');
  return stamp(row);
}
