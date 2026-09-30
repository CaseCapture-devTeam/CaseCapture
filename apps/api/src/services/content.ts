import { desc, eq, sql } from 'drizzle-orm';
import {
  defaultContentDoc,
  diffContent,
  parseContent,
  parseContentDraft,
  sameContent,
  type ContentDoc,
  type ContentDraftResponse,
  type ContentIssue,
  type ContentVersionRow,
} from '@casecapture/shared';
import type { Db, DbExecutor } from '../db/client.js';
import { exec, runTx } from '../db/tx.js';
import { contentDrafts, contentVersions, users } from '../db/schema.js';
import { ApiError } from '../lib/errors.js';
import { audit, type AuditCtx } from './audit.js';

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
export async function currentContentVersion(conn: Db | DbExecutor): Promise<number> {
  const [row] = await exec(conn)
    .select({ v: sql<number>`coalesce(max(${contentVersions.version}), 0)::int` })
    .from(contentVersions);
  return row?.v ?? 0;
}

/** What dentists' apps get: the newest published version, or the built-in content (version 0). */
export async function getEffectiveContent(conn: Db | DbExecutor): Promise<ContentDoc> {
  const [row] = await exec(conn).select().from(contentVersions).orderBy(desc(contentVersions.version)).limit(1);
  return row ? stamp(row) : defaultContentDoc();
}

async function getDraftRow(conn: Db | DbExecutor) {
  const [row] = await exec(conn)
    .select({ doc: contentDrafts.doc, updatedAt: contentDrafts.updatedAt, updatedBy: contentDrafts.updatedBy, updatedByName: users.name })
    .from(contentDrafts)
    .leftJoin(users, eq(contentDrafts.updatedBy, users.id))
    .where(eq(contentDrafts.id, 'main'))
    .limit(1);
  return row ?? null;
}

/** The draft the editor works on: the saved draft, else the newest published version, else the built-in content. */
export async function getDraftState(conn: Db | DbExecutor): Promise<ContentDraftResponse> {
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
    dirty: !sameContent(doc, published),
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
  };
}

/** Save the draft (validated). `action` is what the audit trail calls it ('content.draft_saved' or 'content.imported'). */
export async function saveDraft(
  db: Db,
  ctx: AuditCtx,
  input: unknown,
  action: 'content.draft_saved' | 'content.imported' = 'content.draft_saved',
): Promise<ContentDraftResponse> {
  return runTx(db, async (tx) => {
    const published = await getEffectiveContent(tx);
    const parsed = parseContentDraft(input, published.version);
    if (!parsed.ok) throw invalidContent(parsed.issues);
    const doc: ContentDoc = { ...parsed.doc, version: published.version, publishedAt: null, note: '' };

    const before = await getDraftRow(tx);
    const unchanged = before && sameContent(before.doc as ContentDoc, doc);
    if (!unchanged || action === 'content.imported') {
      await tx
        .insert(contentDrafts)
        .values({ id: 'main', doc, updatedBy: ctx.actorId, updatedAt: new Date(ctx.now) })
        .onConflictDoUpdate({ target: contentDrafts.id, set: { doc, updatedBy: ctx.actorId, updatedAt: new Date(ctx.now) } });
      const base = before ? (before.doc as ContentDoc) : published;
      await audit(tx, ctx, action, { type: 'content', id: 'draft' }, null, null, {
        baseVersion: published.version,
        diff: auditDiff(base, doc),
      });
    }
    return getDraftState(tx);
  });
}

export async function discardDraft(db: Db, ctx: AuditCtx): Promise<ContentDraftResponse> {
  return runTx(db, async (tx) => {
    const removed = await tx.delete(contentDrafts).where(eq(contentDrafts.id, 'main')).returning({ id: contentDrafts.id });
    if (removed.length > 0) await audit(tx, ctx, 'content.draft_discarded', { type: 'content', id: 'draft' });
    return getDraftState(tx);
  });
}

async function actorRef(tx: DbExecutor, id: string | null): Promise<{ id: string; name: string } | null> {
  if (!id) return null;
  const [u] = await tx.select({ name: users.name }).from(users).where(eq(users.id, id)).limit(1);
  return { id, name: u?.name ?? '' };
}

/** Only one publish or rollback at a time (they read the newest version and add the next). */
async function lockContent(tx: DbExecutor): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('content_versions'))`);
}

async function insertVersion(
  tx: DbExecutor,
  ctx: AuditCtx,
  doc: ContentDoc,
  note: string,
  isRollbackOf: number | null,
): Promise<ContentDoc> {
  const publishedAt = new Date(ctx.now);
  const [row] = await tx
    .insert(contentVersions)
    .values({ doc, note, publishedBy: ctx.actorId, publishedAt, isRollbackOf })
    .returning({ version: contentVersions.version });
  const version = row!.version;
  const stored: ContentDoc = { ...doc, version, publishedAt: publishedAt.toISOString(), note };
  await tx.update(contentVersions).set({ doc: stored }).where(eq(contentVersions.version, version));
  return stored;
}

/** Publish the draft as the next version. It reaches every dentist's app on its next sync. */
export async function publishDraft(db: Db, ctx: AuditCtx, note: string): Promise<ContentVersionRow> {
  return runTx(db, async (tx) => {
    await lockContent(tx);
    const draft = await getDraftRow(tx);
    if (!draft) throw new ApiError(409, 'no_draft', 'There is no draft to publish.');
    const published = await getEffectiveContent(tx);
    const parsed = parseContentDraft(draft.doc, published.version);
    if (!parsed.ok) throw invalidContent(parsed.issues);
    // The very first publish may equal the built-in content; after that an unchanged draft is not a new version.
    if (published.version > 0 && sameContent(parsed.doc, published))
      throw new ApiError(409, 'no_changes', 'The draft is the same as the published content.');

    const stored = await insertVersion(tx, ctx, parsed.doc, note, null);
    await tx.delete(contentDrafts).where(eq(contentDrafts.id, 'main'));
    await audit(
      tx,
      ctx,
      'content.published',
      { type: 'content', id: String(stored.version) },
      { version: published.version },
      { version: stored.version, note },
      { diff: auditDiff(published, stored) },
    );
    return {
      version: stored.version,
      note,
      publishedBy: await actorRef(tx, ctx.actorId),
      publishedAt: stored.publishedAt!,
      isRollbackOf: null,
    };
  });
}

/** Republish an earlier version as a NEW version (history is never rewritten). An unpublished draft is left alone. */
export async function rollbackTo(db: Db, ctx: AuditCtx, version: number, note?: string): Promise<ContentVersionRow> {
  return runTx(db, async (tx) => {
    await lockContent(tx);
    const [target] = await tx.select().from(contentVersions).where(eq(contentVersions.version, version)).limit(1);
    if (!target) throw new ApiError(404, 'not_found', 'Version not found.');
    const published = await getEffectiveContent(tx);
    const parsed = parseContent(stamp(target));
    if (!parsed.ok) throw invalidContent(parsed.issues);
    if (sameContent(parsed.doc, published))
      throw new ApiError(409, 'already_current', 'The published content is already the same as this version.');

    const text = (note ?? '').trim() || `Rolled back to version ${version}`;
    const stored = await insertVersion(tx, ctx, parsed.doc, text, version);
    await audit(
      tx,
      ctx,
      'content.rolled_back',
      { type: 'content', id: String(stored.version) },
      { version: published.version },
      { version: stored.version, note: text },
      { rolledBackTo: version, diff: auditDiff(published, stored) },
    );
    return {
      version: stored.version,
      note: text,
      publishedBy: await actorRef(tx, ctx.actorId),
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
