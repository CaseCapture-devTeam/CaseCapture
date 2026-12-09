import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { users, userPrefs } from '../db/schema.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';

/** A real PNG header with the given size (only the first 24 bytes matter to the size reader), padded to `total` bytes. */
function png(width: number, height: number, total = 64): Uint8Array {
  const bytes = new Uint8Array(total);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes[40] = Math.floor(Math.random() * 255);
  bytes[41] = Math.floor(Math.random() * 255);
  return bytes;
}

function putBytes(ctx: TestContext, token: string, bytes: Uint8Array | string, type = 'image/png') {
  return ctx.app.request('/v1/me/logo', { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${token}`, 'Content-Type': type }, body: bytes as unknown as ArrayBuffer });
}
const getLogo = (ctx: TestContext, token: string) => ctx.app.request('/v1/me/logo', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${token}` } });

const put = (ctx: TestContext, token: string, changes: unknown[]) => api(ctx, token, '/v1/me/prefs', { method: 'PUT', body: { changes } });

describe('GET and PUT /v1/me/prefs', () => {
  it('needs a login', async () => {
    const ctx = await createTestContext();
    expect((await api(ctx, null, '/v1/me/prefs')).status).toBe(401);
    expect((await put(ctx, null as never, [{ key: 'doctor', value: 'x' }])).status).toBe(401);
  });

  it('starts empty and answers what was saved, with the time it was saved', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const empty = await json(await api(ctx, u.token, '/v1/me/prefs'));
    expect(empty).toEqual({ prefs: {}, logo: null, library: null, serverTime: ctx.now() });

    const res = await put(ctx, u.token, [
      { key: 'doctor', value: 'Dr Mona' },
      { key: 'defaultFormats', value: ['pdf', 'pptx'] },
    ]);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.prefs.doctor).toEqual({ value: 'Dr Mona', at: ctx.now() });
    expect(body.prefs.defaultFormats.value).toEqual(['pdf', 'pptx']);
    expect((await json(await api(ctx, u.token, '/v1/me/prefs'))).prefs.doctor.value).toBe('Dr Mona');
  });

  it('refuses a key that is not on the allow-list, a bad value, a free-text overflow and the internal logo key (422)', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    expect((await put(ctx, u.token, [{ key: 'password', value: 'x' }])).status).toBe(422);
    expect((await put(ctx, u.token, [{ key: 'logo', value: { storageKey: 'a'.repeat(48), sha256: 'x', size: 1 } }])).status).toBe(422);
    expect((await put(ctx, u.token, [{ key: 'lang', value: 'fr' }])).status).toBe(422);
    expect((await put(ctx, u.token, [{ key: 'doctor', value: 'x'.repeat(81) }])).status).toBe(422);
    expect((await put(ctx, u.token, [{ key: 'clinic', value: 'x'.repeat(121) }])).status).toBe(422);
    expect((await put(ctx, u.token, [{ key: 'defaultFormats', value: [] }])).status).toBe(422);
    expect((await put(ctx, u.token, [{ key: 'recentSpecialties', value: ['ortho', 'endo', 'perio', 'resto', 'pedo', 'tmd', 'sleep'] }])).status).toBe(422);
    expect((await put(ctx, u.token, [])).status).toBe(422);
    expect((await put(ctx, u.token, Array.from({ length: 21 }, () => ({ key: 'onboarded', value: true })))).status).toBe(422);
    expect((await put(ctx, u.token, [{ key: 'doctor', value: 'ok', agoMs: -1 }])).status).toBe(422);
    expect(await ctx.db.select().from(userPrefs)).toHaveLength(0);
  });

  it('driveExportFormats: stores one to three different kinds, refuses everything else (422) and a bad write stores nothing', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    for (const bad of [[], ['pptx', 'pptx'], ['docx'], ['image'], ['pptx', 'pdf', 'html', 'pdf'], 'pdf', null, true]) {
      expect((await put(ctx, u.token, [{ key: 'driveExportFormats', value: bad }])).status, JSON.stringify(bad)).toBe(422);
    }
    expect(await ctx.db.select().from(userPrefs)).toHaveLength(0);
    const res = await put(ctx, u.token, [{ key: 'driveExportFormats', value: ['html', 'pptx'] }]);
    expect(res.status).toBe(200);
    expect((await json(res)).prefs.driveExportFormats.value).toEqual(['html', 'pptx']);
    expect((await json(await api(ctx, u.token, '/v1/me/prefs'))).prefs.driveExportFormats.value).toEqual(['html', 'pptx']);
    expect(await ctx.db.select().from(userPrefs)).toHaveLength(1); // one row for the key: no migration, no new table
    for (const good of [['pdf'], ['pptx', 'pdf', 'html']]) {
      const other = await makeUser(ctx);
      expect((await json(await put(ctx, other.token, [{ key: 'driveExportFormats', value: good }]))).prefs.driveExportFormats.value).toEqual(good);
    }
  });

  it('refuses a body over 4 KB (413) without storing anything', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const res = await ctx.app.request('/v1/me/prefs', {
      method: 'PUT',
      headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes: [{ key: 'doctor', value: 'x'.repeat(5000) }] }),
    });
    expect(res.status).toBe(413);
    expect(await ctx.db.select().from(userPrefs)).toHaveLength(0);
  });

  it('never echoes a value in an error', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const res = await put(ctx, u.token, [{ key: 'lang', value: 'secret-value-123' }]);
    expect(JSON.stringify(await res.json())).not.toContain('secret-value-123');
  });

  it('last write wins by the time of the edit: an older edit loses, a newer one wins (and the loser is told the winner)', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    // Phone: edited 10 minutes ago. PC: edited 1 minute ago, arrives first.
    await put(ctx, u.token, [{ key: 'doctor', value: 'PC name', agoMs: 60_000 }]);
    const phone = await json(await put(ctx, u.token, [{ key: 'doctor', value: 'Phone name', agoMs: 10 * 60_000 }]));
    expect(phone.prefs.doctor.value).toBe('PC name');
    expect(phone.prefs.doctor.at).toBe(ctx.now() - 60_000);
    // A newer edit wins.
    const newer = await json(await put(ctx, u.token, [{ key: 'doctor', value: 'Newest', agoMs: 1000 }]));
    expect(newer.prefs.doctor.value).toBe('Newest');
  });

  it('a wrong device clock cannot win: only the age counts, and it is capped at 30 days', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    await put(ctx, u.token, [{ key: 'clinic', value: 'A', agoMs: 5000 }]);
    const res = await put(ctx, u.token, [{ key: 'clinic', value: 'B', agoMs: 30 * 24 * 3600 * 1000 }]);
    expect((await json(res)).prefs.clinic.value).toBe('A');
    expect((await put(ctx, u.token, [{ key: 'clinic', value: 'B', agoMs: 31 * 24 * 3600 * 1000 }])).status).toBe(422);
  });

  it('two devices racing on different keys both keep their key; on one key the newer edit wins either order', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    await Promise.all([
      put(ctx, u.token, [{ key: 'doctor', value: 'Old', agoMs: 5000 }, { key: 'lang', value: 'ar', agoMs: 0 }]),
      put(ctx, u.token, [{ key: 'doctor', value: 'New', agoMs: 100 }, { key: 'toothNumbering', value: 'Palmer' }]),
    ]);
    const all = (await json(await api(ctx, u.token, '/v1/me/prefs'))).prefs;
    expect(all.doctor.value).toBe('New');
    expect(all.lang.value).toBe('ar');
    expect(all.toothNumbering.value).toBe('Palmer');
  });

  it('keeps one dentist\'s preferences away from another', async () => {
    const ctx = await createTestContext();
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    await put(ctx, a.token, [{ key: 'doctor', value: 'Only A' }]);
    expect((await json(await api(ctx, b.token, '/v1/me/prefs'))).prefs).toEqual({});
  });

  it('the same key twice in one body: the later one counts', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const res = await json(await put(ctx, u.token, [{ key: 'doctor', value: 'first' }, { key: 'doctor', value: 'second' }]));
    expect(res.prefs.doctor.value).toBe('second');
  });

  it('is limited to 30 writes a minute per dentist', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const other = await makeUser(ctx);
    for (let i = 0; i < 30; i++) expect((await put(ctx, u.token, [{ key: 'onboarded', value: true }])).status).toBe(200);
    expect((await put(ctx, u.token, [{ key: 'onboarded', value: true }])).status).toBe(429);
    expect((await put(ctx, other.token, [{ key: 'onboarded', value: true }])).status).toBe(200);
  });
});

describe('the clinic logo', () => {
  it('stores a PNG, shows its fingerprint in the prefs answer and serves it only to its owner', async () => {
    const ctx = await createTestContext();
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    const bytes = png(256, 128);
    const res = await putBytes(ctx, a.token, bytes);
    expect(res.status).toBe(200);
    const { logo } = await json(res);
    expect(logo).toMatchObject({ size: 64, at: ctx.now() });
    expect(logo.sha256).toMatch(/^[0-9a-f]{64}$/);

    const prefs = await json(await api(ctx, a.token, '/v1/me/prefs'));
    expect(prefs.logo).toEqual(logo);
    expect(JSON.stringify(prefs)).not.toMatch(/storageKey/);

    const got = await getLogo(ctx, a.token);
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect(got.headers.get('cache-control')).toBe('private, no-store');
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes);

    // Another dentist has no logo, and cannot see this one.
    expect((await getLogo(ctx, b.token)).status).toBe(404);
    expect((await json(await api(ctx, b.token, '/v1/me/prefs'))).logo).toBeNull();
    expect((await getLogo(ctx, null as never)).status).toBe(401);
  });

  it('refuses a file that is not a PNG, is too big, or has too many pixels (422)', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    // A JPEG with a PNG label.
    expect((await putBytes(ctx, u.token, Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]))).status).toBe(422);
    // Text.
    expect((await putBytes(ctx, u.token, 'hello')).status).toBe(422);
    // Not labelled as a PNG.
    expect((await putBytes(ctx, u.token, png(64, 64), 'image/jpeg')).status).toBe(422);
    // 257 KB (still under the 300 KB request limit, over the 256 KB logo limit).
    expect((await putBytes(ctx, u.token, png(64, 64, 257 * 1024))).status).toBe(422);
    // 513 px.
    expect((await putBytes(ctx, u.token, png(513, 100))).status).toBe(422);
    expect((await putBytes(ctx, u.token, png(100, 513))).status).toBe(422);
    // Far over the request limit.
    expect((await putBytes(ctx, u.token, png(64, 64, 400 * 1024))).status).toBe(413);
    expect(ctx.storage.files.size).toBe(0);
    expect(await ctx.db.select().from(userPrefs)).toHaveLength(0);
  });

  it('accepts exactly 512 px and exactly 256 KB', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    expect((await putBytes(ctx, u.token, png(512, 512, 256 * 1024))).status).toBe(200);
  });

  it('replacing the logo deletes the old stored file; an older upload cannot replace a newer one and its file is deleted', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    await putBytes(ctx, u.token, png(100, 100));
    expect(ctx.storage.files.size).toBe(1);
    const second = png(120, 120);
    ctx.advance(1000);
    const res = await putBytes(ctx, u.token, second);
    expect(res.status).toBe(200);
    expect(ctx.storage.files.size).toBe(1);
    expect(new Uint8Array(await (await getLogo(ctx, u.token)).arrayBuffer())).toEqual(second);

    // A request that arrives with an older clock stamp cannot win: simulate by moving the clock back.
    ctx.advance(-5000);
    const older = png(130, 130);
    const lost = await json(await putBytes(ctx, u.token, older));
    expect(ctx.storage.files.size).toBe(1);
    expect(new Uint8Array(await (await getLogo(ctx, u.token)).arrayBuffer())).toEqual(second);
    expect(lost.logo.size).toBe(second.length);
  });

  it('delete removes the row and the stored file, and is fine when there is none', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    await putBytes(ctx, u.token, png(100, 100));
    const res = await ctx.app.request('/v1/me/logo', { method: 'DELETE', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}` } });
    expect(res.status).toBe(200);
    expect(ctx.storage.files.size).toBe(0);
    expect((await getLogo(ctx, u.token)).status).toBe(404);
    expect((await json(await api(ctx, u.token, '/v1/me/prefs'))).logo).toBeNull();
    const again = await ctx.app.request('/v1/me/logo', { method: 'DELETE', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}` } });
    expect(again.status).toBe(200);
  });

  it('is limited to 6 requests a minute', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    for (let i = 0; i < 6; i++) expect((await getLogo(ctx, u.token)).status).toBe(404);
    expect((await getLogo(ctx, u.token)).status).toBe(429);
  });
});

describe('the Google Drive hint', () => {
  it('is empty at first, set by PUT /v1/me/drive and cleared by DELETE', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    const first = (await json(await api(ctx, u.token, '/v1/me'))).user;
    expect(first.driveConnectedAt).toBeNull();
    expect(first.driveAccountHint).toBeNull();

    const res = await api(ctx, u.token, '/v1/me/drive', { method: 'PUT', body: { email: 'Mona@Gmail.com' } });
    expect(res.status).toBe(200);
    const set = (await json(await api(ctx, u.token, '/v1/me'))).user;
    expect(set.driveAccountHint).toBe('Mona@Gmail.com');
    expect(set.driveConnectedAt).toBe(new Date(ctx.now()).toISOString());

    const cleared = await ctx.app.request('/v1/me/drive', { method: 'DELETE', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}` } });
    expect(cleared.status).toBe(200);
    const [row] = await ctx.db.select().from(users).where(eq(users.id, u.id));
    expect(row!.driveConnectedAt).toBeNull();
    expect(row!.driveAccountHint).toBeNull();
  });

  it('PUT with { email: null } clears too, and a bad e-mail is refused', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    await api(ctx, u.token, '/v1/me/drive', { method: 'PUT', body: { email: 'a@b.co' } });
    expect((await api(ctx, u.token, '/v1/me/drive', { method: 'PUT', body: { email: 'not an email' } })).status).toBe(422);
    expect((await api(ctx, u.token, '/v1/me/drive', { method: 'PUT', body: {} })).status).toBe(422);
    expect((await api(ctx, u.token, '/v1/me/drive', { method: 'PUT', body: { email: null } })).status).toBe(200);
    expect((await json(await api(ctx, u.token, '/v1/me'))).user.driveAccountHint).toBeNull();
  });

  it('is private to the account and needs a login', async () => {
    const ctx = await createTestContext();
    const a = await makeUser(ctx);
    const b = await makeUser(ctx);
    await api(ctx, a.token, '/v1/me/drive', { method: 'PUT', body: { email: 'a@b.co' } });
    expect((await json(await api(ctx, b.token, '/v1/me'))).user.driveAccountHint).toBeNull();
    expect((await api(ctx, null, '/v1/me/drive', { method: 'PUT', body: { email: 'a@b.co' } })).status).toBe(401);
  });

  it('is limited to 10 changes a minute', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    for (let i = 0; i < 10; i++) expect((await api(ctx, u.token, '/v1/me/drive', { method: 'PUT', body: { email: 'a@b.co' } })).status).toBe(200);
    expect((await api(ctx, u.token, '/v1/me/drive', { method: 'PUT', body: { email: 'a@b.co' } })).status).toBe(429);
  });
});

describe('the Google token is never kept', () => {
  it('has no column or table that could hold one: the hint is an e-mail only', async () => {
    const ctx = await createTestContext();
    const u = await makeUser(ctx);
    // Even a token-looking body is refused (strict body), so it cannot be stored by mistake.
    const res = await api(ctx, u.token, '/v1/me/drive', { method: 'PUT', body: { email: 'a@b.co', refreshToken: 'abc' } });
    expect(res.status).toBe(422);
  });
});
