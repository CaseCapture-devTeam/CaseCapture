import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILTIN_ROOT_IDS, type ContentDoc, type ToothOption, type ToothOptionTree } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { adminAuditLog } from '../db/schema.js';

/** The owner publishes the tooth-chart option tree with the rest of the content. A document without it stays valid everywhere. */

let ctx: TestContext;
let editor: TestUser;
let dentist: TestUser;

beforeAll(async () => {
  ctx = await createTestContext();
  editor = await makeUser(ctx, 'content');
  dentist = await makeUser(ctx, 'user');
});
afterAll(() => ctx.close());

const roots = (ids: readonly string[]): ToothOption[] => ids.map((id) => ({ id, label: { en: id, ar: id } }));
const tree = (over: Partial<ToothOptionTree> = {}): ToothOptionTree => ({ v: 1, findings: roots(BUILTIN_ROOT_IDS.findings), plan: roots(BUILTIN_ROOT_IDS.plan), firstBySpecialty: {}, ...over });
const getDraft = async () => (await json(await api(ctx, editor.token, '/v1/admin/content/draft'))) as { doc: ContentDoc; dirty: boolean };
const putDraft = (doc: unknown) => api(ctx, editor.token, '/v1/admin/content/draft', { method: 'PUT', body: { doc } });
const publish = (note = '') => api(ctx, editor.token, '/v1/admin/content/publish', { body: { note } });

describe('toothOptions in the published content', () => {
  it('a document without the field is valid, publishes and loads as before', async () => {
    const { doc } = await getDraft();
    expect('toothOptions' in doc).toBe(false);
    doc.specialties.items.ortho!.findings.push('A plain edit');
    expect((await putDraft(doc)).status).toBe(200);
    expect((await publish('plain')).status).toBe(201);
    const body = await json<{ version: number; doc: ContentDoc }>(await api(ctx, dentist.token, '/v1/content'));
    expect(body.version).toBe(1);
    expect(body.doc.toothOptions).toBeUndefined();
  });

  it('refuses a broken tree with the path of the exact option, and saves nothing', async () => {
    const { doc } = await getDraft();
    const plan = roots(BUILTIN_ROOT_IDS.plan).map((n, i) => (i === 3 ? { ...n, children: [{ id: `${n.id}.a`, label: { en: 'ok', ar: 'ok' } }, { id: `${n.id}.b`, label: { en: 'x'.repeat(61), ar: 'y' } }] } : n));
    const res = await putDraft({ ...doc, toothOptions: tree({ plan }) });
    expect(res.status).toBe(422);
    const err = (await json(res)).error as { code: string; fields: { path: string; code: string }[] };
    expect(err.code).toBe('invalid_content');
    expect(err.fields).toContainEqual({ path: 'toothOptions.plan.3.children.1.label.en', code: 'too_long', message: expect.any(String) });
    expect((await getDraft()).dirty).toBe(false);
  });

  it('refuses a tree that drops a built-in root (they are retired, never deleted)', async () => {
    const { doc } = await getDraft();
    const res = await putDraft({ ...doc, toothOptions: tree({ findings: roots(BUILTIN_ROOT_IDS.findings.slice(1)) }) });
    expect(res.status).toBe(422);
    expect((await json(res)).error.fields).toContainEqual(expect.objectContaining({ path: 'toothOptions.findings', code: 'required' }));
  });

  it('saves, publishes and serves a valid tree; dentists get it with the document', async () => {
    const { doc } = await getDraft();
    const plan = roots(BUILTIN_ROOT_IDS.plan).map((n) => (n.id === 'crown' ? { ...n, children: [{ id: 'crown.u_ab12cd34', label: { en: 'Lithium disilicate', ar: 'ليثيوم' }, mark: { badge: 'LD', color: 'violet' as const } }] } : n));
    const saved = await putDraft({ ...doc, toothOptions: tree({ plan, firstBySpecialty: { ortho: { plan: ['crown', 'extraction'] } } }) });
    expect(saved.status).toBe(200);
    expect((await getDraft()).dirty).toBe(true);
    expect((await publish('tree')).status).toBe(201);

    const body = await json<{ version: number; doc: ContentDoc }>(await api(ctx, dentist.token, '/v1/content?since=0'));
    expect(body.version).toBe(2);
    expect(body.doc.toothOptions!.plan.find((n) => n.id === 'crown')!.children![0]).toMatchObject({ id: 'crown.u_ab12cd34', mark: { badge: 'LD', color: 'violet' } });
    expect(body.doc.toothOptions!.firstBySpecialty.ortho!.plan).toEqual(['crown', 'extraction']);
  });

  it('a draft that only changes the tree is something to publish, and the audit trail says so', async () => {
    const { doc } = await getDraft();
    const t = doc.toothOptions!;
    const next = { ...t, plan: t.plan.map((n) => (n.id === 'whitening' ? { ...n, retired: true } : n)) };
    expect((await putDraft({ ...doc, toothOptions: next })).status).toBe(200);
    expect((await getDraft()).dirty).toBe(true);
    expect((await publish('retire')).status).toBe(201);
    const [row] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'content.published')).orderBy(desc(adminAuditLog.createdAt));
    expect((row!.data as { diff: { toothOptionsChanged: boolean } }).diff.toothOptionsChanged).toBe(true);
  });
});
