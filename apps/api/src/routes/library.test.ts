import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { TEAM_EMAILS_PREF_KEY, TEAM_EMAILS_PREF_OFF } from '@casecapture/shared';
import { userPrefs } from '../db/schema.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';

const template = (over: Record<string, unknown> = {}) => ({
  id: 'ortho',
  name: 'Orthodontics',
  nameAr: 'تقويم الأسنان',
  icon: '🦷',
  desc: 'Braces',
  descAr: 'تقويم',
  titles: { problem: 'Problem list', steps: 'Treatment steps', plan: 'Treatment plan' },
  problem: [{ label: 'Skeletal', presets: ['Class I skeletal'], slot: 0 }],
  steps: [{ label: 'Phase', presets: [] }],
  plan: [{ label: 'Appliance', presets: ['Fixed'], why: ['Crowding'], key: 'Appliance' }],
  findings: ['Crowding'],
  cc: ['Crooked teeth'],
  caseTypes: ['Class II'],
  photoCats: [{ id: 'extraoral', label: 'Extra-oral', kind: 'face' }],
  shots: [{ label: 'Frontal', cat: 'extraoral', icon: 'face-front' }],
  widgets: ['cephalometry'],
  clinical: { v: 1, tools: [{ id: 'perio', on: true }], baseTools: ['perio'] },
  builtIn: false,
  baseId: 'ortho',
  updatedAt: 1_790_000_000_000,
  ...over,
});
const learned = (value = 'Fixed', over: Record<string, unknown> = {}) => ({
  id: `ortho|plan.appliance::${value.toLowerCase()}`,
  field: 'ortho|plan.appliance',
  value,
  count: 3,
  lastUsed: 1_790_000_000_000,
  custom: false,
  pinned: false,
  hidden: false,
  ...over,
});
const pair = { id: 'ortho|findings=crowding||ortho|plan.appliance=fixed', a: 'ortho|findings=crowding', b: 'ortho|plan.appliance=fixed', count: 2 };
const correction = (over: Record<string, unknown> = {}) => ({ id: 4, specialty: 'ortho', features: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8], nameHint: '', from: 'extraoral', to: 'intraoral', at: 1_790_000_000_000, ...over });
const library = (over: Record<string, unknown> = {}) => ({ v: 1, templates: [template()], learned: [learned()], pairs: [pair], corrections: [correction()], ...over });

const put = (ctx: TestContext, u: TestUser | null, body: unknown, headers: Record<string, string> = {}) =>
  ctx.app.request('/v1/me/library', {
    method: 'PUT',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...(u ? { Authorization: `Bearer ${u.token}` } : {}), 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const get = (ctx: TestContext, u: TestUser | null, headers: Record<string, string> = {}) =>
  ctx.app.request('/v1/me/library', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...(u ? { Authorization: `Bearer ${u.token}` } : {}), ...headers } });
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

describe('PUT and GET /v1/me/library', () => {
  it('need a login', async () => {
    const ctx = await createTestContext();
    expect((await put(ctx, null, library())).status).toBe(401);
    expect((await get(ctx, null)).status).toBe(401);
    await ctx.close();
  });

  it('GET answers 404 while nothing was saved', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const res = await get(ctx, u);
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe('not_found');
    await ctx.close();
  });

  it('round trip: what was saved comes back unchanged, with its fingerprint as the ETag, and PUT answers { library: { sha256, size, at } }', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const body = library();
    const res = await put(ctx, u, body);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const answer = await json(res);
    expect(Object.keys(answer)).toEqual(['library']);
    const stored = JSON.stringify(body);
    expect(answer.library).toEqual({ sha256: sha(stored), size: new TextEncoder().encode(stored).length, at: ctx.now() });

    const got = await get(ctx, u);
    expect(got.status).toBe(200);
    expect(got.headers.get('etag')).toBe(`"${answer.library.sha256}"`);
    expect(got.headers.get('cache-control')).toBe('private, no-store');
    expect(got.headers.get('content-type')).toContain('application/json');
    expect(await got.json()).toEqual(body);
    await ctx.close();
  });

  it('keeps the dentist own tooth-chart options when they are sent, refuses a section that breaks its rules, and a file without it stays valid', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const own = { id: 'u_ab12cd34', label: { en: 'Splint', ar: 'جبيرة' }, mark: { badge: 'SP', color: 'violet' } };
    const tooth = { v: 1, findings: [], plan: [own], hidden: ['plan:whitening'], firstBySpecialty: { ortho: { plan: ['u_ab12cd34', 'extraction'] } }, updatedAt: 1_790_000_000_000 };
    expect((await put(ctx, u, library({ toothOptions: tooth }))).status).toBe(200);
    expect(await (await get(ctx, u)).json()).toMatchObject({ toothOptions: tooth });
    // a built-in id as an "own" option, an unknown key (a place to hide a patient), a name over 60 characters: all refused, nothing replaced
    for (const bad of [{ ...tooth, plan: [{ ...own, id: 'crown' }] }, { ...tooth, plan: [{ ...own, note: 'Ahmed Ali' }] }, { ...tooth, plan: [{ ...own, label: { en: 'x'.repeat(61), ar: 'y' } }] }, { ...tooth, extra: 1 }]) {
      expect((await put(ctx, u, library({ toothOptions: bad }))).status).toBe(422);
    }
    expect(await (await get(ctx, u)).json()).toMatchObject({ toothOptions: tooth });
    await ctx.close();
  });

  it('an empty library is fine, and a second dentist neither sees nor shares it', async () => {
    const ctx = await createTestContext();
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    expect((await put(ctx, a, library({ templates: [], learned: [], pairs: [], corrections: [] }))).status).toBe(200);
    expect((await get(ctx, a)).status).toBe(200);
    expect((await get(ctx, b)).status).toBe(404);
    expect((await json(await api(ctx, b.token, '/v1/me/prefs'))).library).toBeNull();
    await ctx.close();
  });

  it('answers 304 when the device already holds the file (If-None-Match), and the whole file when it holds an older one', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const { library: fp } = await json(await put(ctx, u, library()));
    const etag = `"${fp.sha256}"`;
    for (const header of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
      const res = await get(ctx, u, { 'If-None-Match': header });
      expect([header, res.status]).toEqual([header, 304]);
      expect(res.headers.get('etag')).toBe(etag);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(await res.text()).toBe('');
    }
    const stale = await get(ctx, u, { 'If-None-Match': `"${'0'.repeat(64)}"` });
    expect(stale.status).toBe(200);
    ctx.advance(1000);
    await put(ctx, u, library({ learned: [learned('Removable')] }));
    expect((await get(ctx, u, { 'If-None-Match': etag })).status).toBe(200);
    await ctx.close();
  });

  it('replacing the library deletes the old stored file; an older save cannot replace a newer one and its file is deleted', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    await put(ctx, u, library());
    expect(ctx.storage.files.size).toBe(1);
    expect([...ctx.storage.files.values()][0]!.mime).toBe('application/json');
    ctx.advance(1000);
    const second = library({ learned: [learned('Removable')] });
    expect((await put(ctx, u, second)).status).toBe(200);
    expect(ctx.storage.files.size).toBe(1);
    expect(await (await get(ctx, u)).json()).toEqual(second);

    ctx.advance(-5000); // a request stamped before the stored file
    const lost = await json(await put(ctx, u, library({ learned: [learned('Third')] })));
    expect(ctx.storage.files.size).toBe(1);
    expect(await (await get(ctx, u)).json()).toEqual(second);
    expect(lost.library.sha256).toBe(sha(JSON.stringify(second)));
    await ctx.close();
  });

  it('If-Match: a save that missed another device\'s save is refused (412) and writes nothing; one that read the latest file goes through', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const first = await json(await put(ctx, u, library()));
    ctx.advance(1000);
    const second = await json(await put(ctx, u, library({ learned: [learned('Removable')] }), { 'If-Match': `"${first.library.sha256}"` }));
    expect(second.library.sha256).not.toBe(first.library.sha256);
    expect(ctx.storage.files.size).toBe(1);

    ctx.advance(1000);
    const stale = await put(ctx, u, library({ learned: [learned('Third')] }), { 'If-Match': `"${first.library.sha256}"` });
    expect(stale.status).toBe(412);
    expect((await json(stale)).error.code).toBe('library_changed');
    expect(ctx.storage.files.size).toBe(1);
    expect((await get(ctx, u)).headers.get('etag')).toBe(`"${second.library.sha256}"`);

    ctx.advance(61_000); // a new rate-limit window
    for (const bad of ['*', 'nonsense', `"${'z'.repeat(64)}"`, `"${'0'.repeat(64)}"`]) {
      expect([bad, (await put(ctx, u, library(), { 'If-Match': bad })).status]).toEqual([bad, 412]);
    }
    expect(ctx.storage.files.size).toBe(1);
    // nothing saved yet: a device that thinks there is a file is told so
    const fresh = await makeUser(ctx);
    expect((await put(ctx, fresh, library(), { 'If-Match': `"${first.library.sha256}"` })).status).toBe(412);
    expect(ctx.storage.files.size).toBe(1);
    await ctx.close();
  });

  describe('refuses what is not allowed', () => {
    const refused = async (body: unknown, status: number, code?: string) => {
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const res = await put(ctx, u, body);
      expect(res.status).toBe(status);
      if (code) expect((await json(res)).error.fields.map((f: { code: string }) => f.code)).toContain(code);
      // nothing was stored: no row, no file
      expect(await ctx.db.select().from(userPrefs)).toHaveLength(0);
      expect(ctx.storage.files.size).toBe(0);
      await ctx.close();
    };

    it('an unknown key anywhere (422)', async () => {
      await refused({ ...library(), kv: [] }, 422);
      await refused(library({ templates: [template({ owner: 'x' })] }), 422);
      await refused(library({ learned: [learned('Fixed', { note: 'x' })] }), 422);
      await refused(library({ corrections: [correction({ patient: 'x' })] }), 422);
    });

    it('a wrong version, wrong types and text that is not JSON (422)', async () => {
      await refused(library({ v: 2 }), 422);
      await refused(library({ templates: 'none' }), 422);
      await refused('not json {', 422);
      await refused(null, 422);
    });

    it('learned words from the chief-complaint field or any field that is not clinical vocabulary (422, the code names the rule, never the value)', async () => {
      await refused(library({ learned: [learned('Pain', { id: 'ortho|cc::pain', field: 'ortho|cc' })] }), 422, 'library_field_forbidden');
      await refused(library({ learned: [learned('Mona', { id: 'ortho|patient::mona', field: 'ortho|patient' })] }), 422, 'library_field_forbidden');
      await refused(library({ pairs: [{ ...pair, a: 'ortho|cc=pain' }] }), 422, 'library_field_forbidden');
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      const res = await put(ctx, u, library({ learned: [learned('secret-patient-word', { id: 'ortho|cc::secret-patient-word', field: 'ortho|cc' })] }));
      expect(JSON.stringify(await res.json())).not.toContain('secret-patient-word');
      await ctx.close();
    });

    it('a photo correction with a file-name hint (422): only the empty hint is accepted', async () => {
      await refused(library({ corrections: [correction({ nameHint: 'mona ahmed front' })] }), 422, 'library_name_hint_forbidden');
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      expect((await put(ctx, u, library({ corrections: [correction({ nameHint: '' })] }))).status).toBe(200);
      await ctx.close();
    });

    it('too many rows (422), a string over 200 characters (422), a clinical section nested too deep or over 64 KB (422)', async () => {
      await refused(library({ templates: Array.from({ length: 201 }, (_, i) => template({ id: `t${i}x`, clinical: undefined })) }), 422, 'library_too_many');
      await refused(library({ templates: [template({ name: 'x'.repeat(201) })] }), 422, 'library_too_long');
      let deep: unknown = 'leaf';
      for (let i = 0; i < 9; i++) deep = { n: deep };
      await refused(library({ templates: [template({ clinical: deep })] }), 422, 'library_json_too_deep_or_large');
      await refused(library({ templates: [template({ clinical: { blob: 'x'.repeat(64 * 1024) } })] }), 422, 'library_json_too_deep_or_large');
    });

    it('a request body over 512 KB (413), before anything is read', async () => {
      await refused(JSON.stringify({ ...library(), padding: 'x'.repeat(513 * 1024) }), 413);
      const ctx = await createTestContext();
      const u = await makeUser(ctx);
      // right at the limit but over after validation: many valid rows
      const many = library({ pairs: Array.from({ length: 6000 }, (_, i) => ({ ...pair, id: `p${i}-${'x'.repeat(60)}`, count: 1 })) });
      expect(JSON.stringify(many).length).toBeGreaterThan(512 * 1024);
      expect((await put(ctx, u, many)).status).toBe(413);
      await ctx.close();
    });
  });

  it('is limited to 6 saves and 30 reads a minute per dentist', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const other = await makeUser(ctx);
    for (let i = 0; i < 6; i++) expect((await put(ctx, u, library())).status).toBe(200);
    expect((await put(ctx, u, library())).status).toBe(429);
    expect((await put(ctx, other, library())).status).toBe(200);
    for (let i = 0; i < 30; i++) expect((await get(ctx, u)).status).toBe(200);
    expect((await get(ctx, u)).status).toBe(429);
    await ctx.close();
  });
});

describe('the library in the preferences answer and the pulse', () => {
  it('GET /v1/me/prefs shows the library fingerprint next to the logo, never its storage key and never as a normal preference', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const { library: fp } = await json(await put(ctx, u, library()));
    const prefs = await json(await api(ctx, u.token, '/v1/me/prefs'));
    expect(prefs.library).toEqual(fp);
    expect(prefs.logo).toBeNull();
    expect(prefs.prefs).toEqual({});
    expect(JSON.stringify(prefs)).not.toMatch(/storageKey/);
    // a preference save echoes it too
    const saved = await json(await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'doctor', value: 'Dr A' }] } }));
    expect(saved.library).toEqual(fp);
    expect(Object.keys(saved.prefs)).toEqual(['doctor']);
    await ctx.close();
  });

  it('is not writable through /v1/me/prefs (422): only PUT /v1/me/library can set it', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const res = await api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes: [{ key: 'library', value: { storageKey: 'a'.repeat(48), sha256: 'x', size: 1 } }] } });
    expect(res.status).toBe(422);
    expect(await ctx.db.select().from(userPrefs)).toHaveLength(0);
    await ctx.close();
  });

  it('the pulse prefs fingerprint moves when the library is saved', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const read = async () => {
      ctx.advance(61_000);
      return (await json(await api(ctx, u.token, '/v1/me/pulse'))).prefs as string;
    };
    const before = await read();
    await put(ctx, u, library());
    expect(await read()).not.toBe(before);
    await ctx.close();
  });
});

describe('the team-tour preference', () => {
  it('teamTour is stored and answered like any other key, with its shape checked', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const send = (changes: unknown[]) => api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes } });
    const value = { colleague: '2026-10-08T10:00:00.000Z', lead: '2026-10-09T10:00:00.000Z' };
    const ok = await send([{ key: 'teamTour', value }]);
    expect(ok.status).toBe(200);
    expect((await json(ok)).prefs.teamTour).toEqual({ value, at: ctx.now() });
    for (const bad of [{ key: 'teamTour', value: { colleague: 'today' } }, { key: 'teamTour', value: { viewer: value.lead } }, { key: 'teamTour', value: null }, { key: 'teamTour', value: '2026-10-08T10:00:00.000Z' }]) {
      expect([JSON.stringify(bad), (await send([bad])).status]).toEqual([JSON.stringify(bad), 422]);
    }
    await ctx.close();
  });
});

describe('the team-emails preference', () => {
  it('teamEmails is stored as the JSON text true / false (the key and encoding the team mailer reads) and answered, with its shape checked', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const send = (changes: unknown[]) => api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes } });
    const ok = await send([{ key: TEAM_EMAILS_PREF_KEY, value: false }]);
    expect(ok.status).toBe(200);
    expect((await json(ok)).prefs.teamEmails).toEqual({ value: false, at: ctx.now() });
    const row = await ctx.db.select({ value: userPrefs.value }).from(userPrefs).where(and(eq(userPrefs.userId, u.id), eq(userPrefs.key, TEAM_EMAILS_PREF_KEY)));
    expect(row).toEqual([{ value: TEAM_EMAILS_PREF_OFF }]);
    for (const bad of [{ key: 'teamEmails', value: 'false' }, { key: 'teamEmails', value: 0 }, { key: 'teamEmails', value: null }]) {
      expect([JSON.stringify(bad), (await send([bad])).status]).toEqual([JSON.stringify(bad), 422]);
    }
    await ctx.close();
  });
});

describe('the two new preference keys', () => {
  it('theme and profilePromptAt are stored and answered like any other key, with their shapes checked', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const send = (changes: unknown[]) => api(ctx, u.token, '/v1/me/prefs', { method: 'PUT', body: { changes } });
    const ok = await send([
      { key: 'theme', value: 'dark' },
      { key: 'profilePromptAt', value: 1_790_000_000_000 },
    ]);
    expect(ok.status).toBe(200);
    const body = await json(ok);
    expect(body.prefs.theme).toEqual({ value: 'dark', at: ctx.now() });
    expect(body.prefs.profilePromptAt).toEqual({ value: 1_790_000_000_000, at: ctx.now() });
    for (const bad of [{ key: 'theme', value: 'blue' }, { key: 'theme', value: null }, { key: 'profilePromptAt', value: -1 }, { key: 'profilePromptAt', value: 1.5 }, { key: 'profilePromptAt', value: '5' }]) {
      expect([JSON.stringify(bad), (await send([bad])).status]).toEqual([JSON.stringify(bad), 422]);
    }
    await ctx.close();
  });
});
