import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultContentDoc, KNOWN_WIDGET_IDS, type ContentDoc } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser, syncEvents, type TestUser } from '../test/adminHelpers.js';
import { adminAuditLog, contentDrafts, contentVersions } from '../db/schema.js';

let ctx: TestContext;
let owner: TestUser;
let editor: TestUser;
let payments: TestUser;
let dentist: TestUser;

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await makeUser(ctx, 'owner');
  editor = await makeUser(ctx, 'content');
  payments = await makeUser(ctx, 'payments');
  dentist = await makeUser(ctx, 'user');
});
afterAll(() => ctx.close());

const getDraft = async (token = editor.token) =>
  (await json(await api(ctx, token, '/v1/admin/content/draft'))) as {
    doc: ContentDoc;
    source: string;
    publishedVersion: number;
    dirty: boolean;
    updatedBy: { name: string } | null;
  };
const putDraft = (doc: unknown, token = editor.token) => api(ctx, token, '/v1/admin/content/draft', { method: 'PUT', body: { doc } });
const publish = (note = '', token = editor.token) => api(ctx, token, '/v1/admin/content/publish', { body: { note } });
const auditOf = (action: string) =>
  ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, action)).orderBy(desc(adminAuditLog.createdAt));

/** Take the current draft, let `edit` change it, save it. */
async function saveEdited(edit: (doc: ContentDoc) => void, token = editor.token) {
  const { doc } = await getDraft(token);
  edit(doc);
  return putDraft(doc, token);
}

describe('permissions', () => {
  const endpoints: [string, string, unknown?][] = [
    ['GET', '/v1/admin/content/draft'],
    ['PUT', '/v1/admin/content/draft', { doc: defaultContentDoc() }],
    ['POST', '/v1/admin/content/draft/discard'],
    ['POST', '/v1/admin/content/publish', { note: '' }],
    ['GET', '/v1/admin/content/versions'],
    ['GET', '/v1/admin/content/versions/1'],
    ['POST', '/v1/admin/content/rollback', { version: 1 }],
    ['GET', '/v1/admin/content/export'],
    ['POST', '/v1/admin/content/import', { doc: defaultContentDoc() }],
    ['GET', '/v1/admin/content/plans'],
  ];

  it('payments staff, dentists and anonymous callers are refused on every content endpoint', async () => {
    for (const [method, path, body] of endpoints) {
      expect([method, path, (await api(ctx, payments.token, path, { method, body })).status]).toEqual([method, path, 403]);
      expect([method, path, (await api(ctx, dentist.token, path, { method, body })).status]).toEqual([method, path, 403]);
      expect([method, path, (await api(ctx, null, path, { method, body })).status]).toEqual([method, path, 401]);
    }
  });

  it('the content role, a manager and the owner may edit content', async () => {
    const manager = await makeUser(ctx, 'manager');
    for (const who of [editor, manager, owner]) expect((await api(ctx, who.token, '/v1/admin/content/draft')).status).toBe(200);
  });

  it('the console never lets a browser cache content answers', async () => {
    expect((await api(ctx, editor.token, '/v1/admin/content/draft')).headers.get('cache-control')).toBe('no-store');
  });
});

describe('before anything is published', () => {
  it('the draft is the built-in content at version 0, and dentists are told the same', async () => {
    const d = await getDraft();
    expect(d).toMatchObject({ source: 'builtin', publishedVersion: 0, dirty: false, updatedBy: null });
    expect(d.doc).toEqual(defaultContentDoc());

    const res = await api(ctx, dentist.token, '/v1/content');
    expect(res.status).toBe(200);
    const body = await json<{ version: number; doc: ContentDoc }>(res);
    expect(body.version).toBe(0);
    expect(body.doc).toEqual(defaultContentDoc());
    // a device that already has version 0 is up to date
    expect((await api(ctx, dentist.token, '/v1/content?since=0')).status).toBe(204);
  });

  it('cannot publish without a draft, and lists no versions', async () => {
    const res = await publish('nothing');
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('no_draft');
    expect((await json(await api(ctx, editor.token, '/v1/admin/content/versions'))).versions).toEqual([]);
  });

  it('lists the plans for the access matrix, with the free trial first', async () => {
    const res = await api(ctx, editor.token, '/v1/admin/content/plans');
    expect(res.status).toBe(200);
    const { plans } = await json<{ plans: { code: string; name: { en: string; ar: string } }[] }>(res);
    expect(plans[0]).toEqual({ code: 'trial', name: { en: 'Free trial', ar: expect.any(String) }, active: true });
    expect(plans.map((p) => p.code)).toEqual(expect.arrayContaining(['basic', 'pro']));
  });
});

describe('saving a draft', () => {
  it('rejects a duplicate chip with path, code and message, and saves nothing', async () => {
    const res = await saveEdited((doc) => doc.specialties.items.ortho!.problem[0]!.presets.push('mouth breather'));
    expect(res.status).toBe(422);
    const err = (await json(res)).error;
    expect(err.code).toBe('invalid_content');
    expect(err.fields).toEqual([
      {
        path: expect.stringMatching(/^specialties\.items\.ortho\.problem\.0\.presets\.\d+$/),
        code: 'duplicate',
        message: expect.any(String),
      },
    ]);
    expect((await getDraft()).source).toBe('builtin');
    expect(await ctx.db.select().from(contentDrafts)).toHaveLength(0);
  });

  it('rejects a bad cross-reference, unknown keys, and too-long text', async () => {
    let res = await saveEdited((doc) => {
      doc.specialties.items.endo!.shots[0]!.cat = 'nowhere';
    });
    expect(res.status).toBe(422);
    expect((await json(res)).error.fields).toEqual([
      { path: 'specialties.items.endo.shots.0.cat', code: 'unknown_ref', message: expect.any(String) },
    ]);

    const withExtra = { ...defaultContentDoc(), hacker: true };
    res = await putDraft(withExtra);
    expect((await json(res)).error.fields).toEqual([{ path: 'hacker', code: 'unknown_key', message: expect.any(String) }]);

    res = await saveEdited((doc) => {
      doc.specialties.items.ortho!.name.en = 'x'.repeat(121);
    });
    expect((await json(res)).error.fields).toEqual([
      { path: 'specialties.items.ortho.name.en', code: 'too_long', message: expect.any(String) },
    ]);
  });

  it('rejects a body that is not { doc }', async () => {
    expect((await api(ctx, editor.token, '/v1/admin/content/draft', { method: 'PUT', body: {} })).status).toBe(422);
    expect(
      (await api(ctx, editor.token, '/v1/admin/content/draft', { method: 'PUT', body: { doc: defaultContentDoc(), extra: 1 } })).status,
    ).toBe(422);
    expect((await putDraft('nonsense')).status).toBe(422);
  });

  it('saves a valid draft: it becomes the draft, is not published, and is audited with a summary', async () => {
    const res = await saveEdited((doc) => {
      doc.specialties.items.ortho!.findings.push('A brand new finding');
      doc.exportAccess.themes.gold = ['pro'];
    });
    expect(res.status).toBe(200);
    const saved = await json(res);
    expect(saved).toMatchObject({ source: 'draft', publishedVersion: 0, dirty: true, updatedBy: { name: expect.any(String) } });

    // dentists still see the built-in content
    expect((await json(await api(ctx, dentist.token, '/v1/content'))).version).toBe(0);
    expect(await ctx.db.select().from(contentVersions)).toHaveLength(0);

    const [row] = await auditOf('content.draft_saved');
    expect(row!.actorId).toBe(editor.id);
    expect((row!.data as any).diff).toMatchObject({
      specialtiesChanged: 1,
      specialtiesAdded: 0,
      specialtiesRemoved: 0,
      changed: ['ortho'],
      accessChanged: true,
    });
  });

  it('saving the same draft again does not add audit noise', async () => {
    const before = (await auditOf('content.draft_saved')).length;
    const { doc } = await getDraft();
    expect((await putDraft(doc)).status).toBe(200);
    expect((await auditOf('content.draft_saved')).length).toBe(before);
  });

  it('accepts a draft without version fields (the server fills them in), trims text', async () => {
    const { doc } = await getDraft();
    const { version: _v, publishedAt: _p, note: _n, ...body } = doc;
    body.specialties.items.ortho!.name.en = '  Orthodontics  ';
    const res = await putDraft(body);
    expect(res.status).toBe(200);
    const d = await json<{ doc: ContentDoc }>(res);
    expect(d.doc.specialties.items.ortho!.name.en).toBe('Orthodontics');
    expect([d.doc.version, d.doc.publishedAt, d.doc.note]).toEqual([0, null, '']);
  });

  it('discarding the draft goes back to the published (here: built-in) content and is audited', async () => {
    const res = await api(ctx, editor.token, '/v1/admin/content/draft/discard', { body: {} });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ source: 'builtin', dirty: false });
    expect(await ctx.db.select().from(contentDrafts)).toHaveLength(0);
    expect((await auditOf('content.draft_discarded')).length).toBe(1);
  });
});

describe('publish, versions and rollback', () => {
  it('publishing makes version 1: dentists get it, the draft is used up, and it is audited', async () => {
    const saved = await saveEdited((doc) => {
      doc.specialties.items.ortho!.findings.push('Published finding');
      doc.specialties.items.tmd!.enabled = false;
    });
    expect(saved.status).toBe(200);

    const res = await publish('First real edit');
    expect(res.status).toBe(201);
    expect((await json(res)).version).toMatchObject({
      version: 1,
      note: 'First real edit',
      isRollbackOf: null,
      publishedBy: { id: editor.id, name: expect.any(String) },
    });

    // the draft is gone; the editor now sees the published version
    expect(await ctx.db.select().from(contentDrafts)).toHaveLength(0);
    const d = await getDraft();
    expect(d).toMatchObject({ source: 'published', publishedVersion: 1, dirty: false });
    expect(d.doc).toMatchObject({ version: 1, note: 'First real edit', publishedAt: expect.any(String) });

    // dentists
    const res2 = await api(ctx, dentist.token, '/v1/content');
    expect(res2.status).toBe(200);
    const body = await json<{ version: number; doc: ContentDoc }>(res2);
    expect(body.version).toBe(1);
    expect(body.doc.version).toBe(1);
    expect(body.doc.specialties.items.ortho!.findings).toContain('Published finding');
    expect(body.doc.specialties.items.tmd!.enabled).toBe(false);

    const [row] = await auditOf('content.published');
    expect(row).toMatchObject({ actorId: editor.id, targetType: 'content', targetId: '1' });
    expect((row!.data as any).diff).toMatchObject({ specialtiesChanged: 2, specialtiesAdded: 0, specialtiesRemoved: 0 });
    expect(row!.after).toEqual({ version: 1, note: 'First real edit' });
  });

  it('refuses a publish with nothing changed, and a note over 300 characters', async () => {
    // a draft that equals the published version
    const published = (await json(await api(ctx, editor.token, '/v1/admin/content/versions/1'))).doc as ContentDoc;
    await putDraft(published);
    const res = await publish('again');
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('no_changes');

    const long = await publish('n'.repeat(301));
    expect(long.status).toBe(422);
    await api(ctx, editor.token, '/v1/admin/content/draft/discard', { body: {} });
  });

  it('a second publish is version 2; /v1/content?since= answers 204 when up to date, the document when behind', async () => {
    await saveEdited((doc) => {
      doc.specialties.items.endo!.cc.push('Second edit complaint');
    });
    const res = await publish('Second');
    expect((await json(res)).version.version).toBe(2);

    expect((await api(ctx, dentist.token, '/v1/content?since=2')).status).toBe(204);
    expect((await api(ctx, dentist.token, '/v1/content?since=99')).status).toBe(204);
    const behind = await api(ctx, dentist.token, '/v1/content?since=1');
    expect(behind.status).toBe(200);
    expect((await json(behind)).version).toBe(2);
    expect((await json(await api(ctx, dentist.token, '/v1/content?since=0'))).version).toBe(2);
    expect((await api(ctx, dentist.token, '/v1/content?since=abc')).status).toBe(422);
    expect((await api(ctx, dentist.token, '/v1/content?since=-1')).status).toBe(422);
  });

  it('/v1/content needs a signed-in user, is private-cacheable with an ETag, and honours If-None-Match', async () => {
    expect((await api(ctx, null, '/v1/content')).status).toBe(401);
    const res = await api(ctx, dentist.token, '/v1/content');
    expect(res.headers.get('cache-control')).toBe('private, no-cache');
    const etag = res.headers.get('etag');
    expect(etag).toBe('"content-v2"');
    const cond = await ctx.app.request('/v1/content', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${dentist.token}`, 'If-None-Match': etag! } });
    expect(cond.status).toBe(304);
    expect((await api(ctx, dentist.token, '/v1/content?since=2')).headers.get('cache-control')).toBe('private, no-cache');
  });

  it('lists versions newest first with who published them; a single version can be read', async () => {
    const { versions } = await json<{
      versions: { version: number; note: string; publishedBy: { name: string } | null; isRollbackOf: number | null }[];
    }>(await api(ctx, editor.token, '/v1/admin/content/versions'));
    expect(versions.map((v) => [v.version, v.note, v.isRollbackOf])).toEqual([
      [2, 'Second', null],
      [1, 'First real edit', null],
    ]);
    expect(versions[0]!.publishedBy).toEqual({ id: editor.id, name: expect.any(String) });

    const v1 = (await json(await api(ctx, editor.token, '/v1/admin/content/versions/1'))).doc as ContentDoc;
    expect(v1.version).toBe(1);
    expect(v1.specialties.items.endo!.cc).not.toContain('Second edit complaint');
    expect((await api(ctx, editor.token, '/v1/admin/content/versions/99')).status).toBe(404);
    expect((await api(ctx, editor.token, '/v1/admin/content/versions/abc')).status).toBe(404);
  });

  it('rollback publishes an earlier version as a NEW version and keeps history; an unpublished draft is left alone', async () => {
    await saveEdited((doc) => doc.specialties.items.perio!.findings.push('Work in progress'));
    const res = await api(ctx, owner.token, '/v1/admin/content/rollback', { body: { version: 1 } });
    expect(res.status).toBe(201);
    expect((await json(res)).version).toMatchObject({
      version: 3,
      isRollbackOf: 1,
      note: 'Rolled back to version 1',
      publishedBy: { id: owner.id },
    });

    const now = (await json(await api(ctx, dentist.token, '/v1/content'))).doc as ContentDoc;
    expect(now.version).toBe(3);
    expect(now.specialties.items.endo!.cc).not.toContain('Second edit complaint');
    expect(now.specialties.items.ortho!.findings).toContain('Published finding');

    const rows = await ctx.db.select().from(contentVersions).orderBy(contentVersions.version);
    expect(rows.map((r) => [r.version, r.isRollbackOf])).toEqual([
      [1, null],
      [2, null],
      [3, 1],
    ]);
    // the draft (work in progress) was not touched
    expect((await getDraft()).doc.specialties.items.perio!.findings).toContain('Work in progress');

    const [row] = await auditOf('content.rolled_back');
    expect(row).toMatchObject({ actorId: owner.id, targetId: '3' });
    expect((row!.data as any).rolledBackTo).toBe(1);
  });

  it('rollback: custom note, unknown version, already-current version, bad body', async () => {
    const ok = await api(ctx, editor.token, '/v1/admin/content/rollback', { body: { version: 2, note: 'Back to second' } });
    expect((await json(ok)).version).toMatchObject({ version: 4, isRollbackOf: 2, note: 'Back to second' });
    expect((await api(ctx, editor.token, '/v1/admin/content/rollback', { body: { version: 99 } })).status).toBe(404);
    const same = await api(ctx, editor.token, '/v1/admin/content/rollback', { body: { version: 2 } });
    expect(same.status).toBe(409);
    expect((await json(same)).error.code).toBe('already_current');
    expect((await api(ctx, editor.token, '/v1/admin/content/rollback', { body: { version: 0 } })).status).toBe(422);
    expect((await api(ctx, editor.token, '/v1/admin/content/rollback', { body: {} })).status).toBe(422);
    await api(ctx, editor.token, '/v1/admin/content/draft/discard', { body: {} });
  });
});

describe('export and import', () => {
  it('exports the published or the draft content as a downloadable JSON file, and audits it', async () => {
    const res = await api(ctx, editor.token, '/v1/admin/content/export?source=published');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="casecapture-content-v4.json"');
    expect(res.headers.get('content-type')).toContain('application/json');
    const doc = JSON.parse(await res.text()) as ContentDoc;
    expect(doc.version).toBe(4);
    expect((await api(ctx, editor.token, '/v1/admin/content/export')).headers.get('content-disposition')).toContain('-draft.json');
    expect((await auditOf('content.exported')).length).toBe(2);
  });

  it('import makes the file the DRAFT (checked, not published) and is audited', async () => {
    const exported = JSON.parse(await (await api(ctx, editor.token, '/v1/admin/content/export?source=published')).text()) as ContentDoc;
    exported.specialties.items.sleep!.name.en = 'Sleep Medicine (imported)';
    const res = await api(ctx, editor.token, '/v1/admin/content/import', { body: { doc: exported } });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ source: 'draft', dirty: true, publishedVersion: 4 });

    // still version 4 for dentists
    const live = (await json(await api(ctx, dentist.token, '/v1/content'))).doc as ContentDoc;
    expect(live.version).toBe(4);
    expect(live.specialties.items.sleep!.name.en).toBe('Sleep Dentistry');
    expect((await getDraft()).doc.specialties.items.sleep!.name.en).toBe('Sleep Medicine (imported)');
    expect((await auditOf('content.imported')).length).toBe(1);
  });

  it('an invalid file is refused with the list of problems and does not touch the draft', async () => {
    const bad = JSON.parse(await (await api(ctx, editor.token, '/v1/admin/content/export?source=published')).text()) as ContentDoc;
    bad.specialties.items.ortho!.caseTypes = ['One', 'one'];
    const res = await api(ctx, editor.token, '/v1/admin/content/import', { body: { doc: bad } });
    expect(res.status).toBe(422);
    expect((await json(res)).error.fields).toEqual([
      { path: 'specialties.items.ortho.caseTypes.1', code: 'duplicate', message: expect.any(String) },
    ]);
    expect((await getDraft()).doc.specialties.items.sleep!.name.en).toBe('Sleep Medicine (imported)');
  });

  it('the imported draft can then be published as the next version', async () => {
    const res = await publish('Imported');
    expect((await json(res)).version.version).toBe(5);
    expect(((await json(await api(ctx, dentist.token, '/v1/content'))).doc as ContentDoc).specialties.items.sleep!.name.en).toBe(
      'Sleep Medicine (imported)',
    );
  });
});

describe('the app is told about new content', () => {
  it('POST /v1/sync carries the latest content version, and so does the licence card', async () => {
    const res = await syncEvents(ctx, dentist.token, []);
    expect(res.status).toBe(200);
    expect((await json(res)).contentVersion).toBe(5);
    expect((await licenceOf(ctx, dentist.token)).contentVersion).toBe(5);
  });
});

describe('rolling new tools out: the "seen tools" snapshot', () => {
  const published = async () => (await json(await api(ctx, dentist.token, '/v1/content'))).doc as ContentDoc;
  const unstamped = (doc: ContentDoc): ContentDoc => {
    const { seenWidgets: _seen, ...rest } = doc;
    return rest as ContentDoc;
  };
  const newestVersion = async () => {
    const [last] = await ctx.db.select({ v: contentVersions.version }).from(contentVersions).orderBy(desc(contentVersions.version)).limit(1);
    return last!.v;
  };
  /** An OLD-style version (no record of seen tools), as production data from before this change would be. */
  const insertLegacyVersion = async (doc: ContentDoc) => {
    await ctx.db.insert(contentVersions).values({ version: (await newestVersion()) + 1, doc: unstamped(doc), note: 'legacy', publishedBy: editor.id, publishedAt: new Date(), isRollbackOf: null });
  };

  it('publishing stamps the whole catalogue as seen, whatever the editor sent', async () => {
    await saveEdited((doc) => {
      doc.specialties.items.general!.findings.push('Stamp me');
      doc.seenWidgets = ['teeth']; // an editor cannot decide what the catalogue was
    });
    const res = await publish('Stamp');
    expect(res.status).toBe(201);
    const doc = await published();
    expect([...(doc.seenWidgets ?? [])].sort()).toEqual([...KNOWN_WIDGET_IDS].sort());
    expect(doc.specialties.items.general!.findings).toContain('Stamp me');
  });

  it('a draft with a repeated or badly written seen list is refused with the path', async () => {
    const repeated = await saveEdited((doc) => {
      doc.seenWidgets = ['teeth', 'teeth'];
    });
    expect(repeated.status).toBe(422);
    expect(JSON.stringify(await json(repeated))).toContain('seenWidgets');
    const badFormat = await saveEdited((doc) => {
      doc.seenWidgets = ['not a tool id!'];
    });
    expect(badFormat.status).toBe(422);
  });

  it('a version published before the snapshot existed still parses, and the next publish records the tools even if the content is the same', async () => {
    await insertLegacyVersion(await published());
    expect((await published()).seenWidgets).toBeUndefined();

    // the draft equals the published content: no visible change, but the tools are not yet recorded, so it can be published
    await putDraft(await published());
    const res = await publish('Record tools');
    expect(res.status).toBe(201);
    expect((await published()).seenWidgets).toHaveLength(KNOWN_WIDGET_IDS.length);

    // now it has seen everything: the same content again is "no changes"
    await putDraft(await published());
    expect((await publish('again')).status).toBe(409);
    await api(ctx, editor.token, '/v1/admin/content/draft/discard', { body: {} });
  });

  it('a draft that records tools as seen is something to publish, and replaces an older draft with the same content', async () => {
    const current = await published();
    // The published version has seen everything: a stamped draft with the same content is not a change.
    await putDraft({ ...current, seenWidgets: [...KNOWN_WIDGET_IDS] });
    expect((await getDraft()).dirty).toBe(false);
    await api(ctx, editor.token, '/v1/admin/content/draft/discard', { body: {} });

    // Against a version that has NOT seen everything, it is dirty even though the content is identical.
    await insertLegacyVersion(current);
    await putDraft(unstamped(current)); // an older-style draft first ...
    expect((await getDraft()).dirty).toBe(false);
    await putDraft({ ...current, seenWidgets: [...KNOWN_WIDGET_IDS] }); // ... then the stamped one must not be skipped as "unchanged"
    const d = await getDraft();
    expect(d.dirty).toBe(true);
    expect(d.doc.seenWidgets).toHaveLength(KNOWN_WIDGET_IDS.length);
    await api(ctx, editor.token, '/v1/admin/content/draft/discard', { body: {} });
  });

  it('a rollback keeps the old version as it was (its own record of seen tools)', async () => {
    const [first] = await ctx.db.select().from(contentVersions).where(eq(contentVersions.version, 1)).limit(1);
    const before = (first!.doc as ContentDoc).seenWidgets;
    const res = await api(ctx, owner.token, '/v1/admin/content/rollback', { body: { version: 1, note: 'seen check' } });
    expect(res.status).toBe(201);
    expect((await published()).seenWidgets).toEqual(before);
  });
});
