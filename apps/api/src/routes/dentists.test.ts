import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';

const search = (ctx: TestContext, token: string | null, q: string | undefined) => api(ctx, token, `/v1/dentists/search${q === undefined ? '' : `?q=${encodeURIComponent(q)}`}`);
const names = async (res: Response) => ((await json(res)).dentists as { name: string }[]).map((d) => d.name);

describe('GET /v1/dentists/search', () => {
  it('needs a login', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    expect((await search(ctx, null, 'sara')).status).toBe(401);
    expect((await api(ctx, 'not-a-token', '/v1/dentists/search?q=sara')).status).toBe(401);
  });

  it('answers only the four fields, never a phone number or an e-mail address, and is never cached', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const me = await makeUser(ctx, 'user', { name: 'Me Myself' });
    const sara = await makeUser(ctx, 'user', { name: 'Sara Hassan', email: 'sara.secret@example.com', phone: '+201099998888', governorate: 'cairo', mainSpecialty: 'endo', city: 'Maadi', clinicType: 'private' });
    const res = await search(ctx, me.token, 'sara');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body).toEqual({ dentists: [{ id: sara.id, name: 'Sara Hassan', specialty: 'endo', governorate: 'cairo' }] });
    const raw = JSON.stringify(body);
    expect(raw).not.toContain('sara.secret');
    expect(raw).not.toContain('99998888');
    expect(raw).not.toContain('Maadi');
    expect(Object.keys(body.dentists[0]).sort()).toEqual(['governorate', 'id', 'name', 'specialty']);
  });

  it('a colleague with no specialty or governorate answers null for them', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const me = await makeUser(ctx, 'user');
    const lina = await makeUser(ctx, 'user', { name: 'Lina Adel' });
    expect((await json(await search(ctx, me.token, 'lina'))).dentists).toEqual([{ id: lina.id, name: 'Lina Adel', specialty: null, governorate: null }]);
  });

  it('hides the caller, suspended accounts and staff accounts; every other active dentist is found', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const me = await makeUser(ctx, 'user', { name: 'Karim Self' });
    await makeUser(ctx, 'user', { name: 'Karim Visible' });
    await makeUser(ctx, 'user', { name: 'Karim Suspended', status: 'suspended' });
    await makeUser(ctx, 'owner', { name: 'Karim Owner' });
    await makeUser(ctx, 'support', { name: 'Karim Support' });
    const other = await makeUser(ctx, 'user', { name: 'Karim Other' });
    expect((await names(await search(ctx, me.token, 'karim'))).sort()).toEqual(['Karim Other', 'Karim Visible']);
    // The old "find me" switch is retired: a stored value of it (an account that switched it off long ago) changes nothing.
    await ctx.db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values (${other.id}, 'findable', 'false', 1)`);
    expect((await names(await search(ctx, me.token, 'karim'))).sort()).toEqual(['Karim Other', 'Karim Visible']);
  });

  it('is case-insensitive and best matches come first: starts with, then a word starts with, then inside a word', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const me = await makeUser(ctx, 'user', { name: 'Someone Else' });
    for (const name of ['Dr Omar Amin', 'Mariam Omarov', 'Omar Zaki', 'Roomar Nabil', 'Omar Ali']) await makeUser(ctx, 'user', { name });
    expect(await names(await search(ctx, me.token, 'OMAR'))).toEqual(['Omar Ali', 'Omar Zaki', 'Dr Omar Amin', 'Mariam Omarov', 'Roomar Nabil']);
  });

  it('returns at most 8 colleagues', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const me = await makeUser(ctx, 'user', { name: 'Caller' });
    for (let i = 0; i < 12; i += 1) await makeUser(ctx, 'user', { name: `Hana ${String(i).padStart(2, '0')}` });
    const list = await names(await search(ctx, me.token, 'hana'));
    expect(list).toHaveLength(8);
    expect(list[0]).toBe('Hana 00');
  });

  it('treats % and _ and a backslash in the text as plain characters, not as LIKE wildcards', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const me = await makeUser(ctx, 'user', { name: 'Caller' });
    await makeUser(ctx, 'user', { name: 'Dr Sara Hassan' });
    await makeUser(ctx, 'user', { name: '50% Smile' });
    await makeUser(ctx, 'user', { name: 'A_B Clinic' });
    expect(await names(await search(ctx, me.token, '%%'))).toEqual([]);
    expect(await names(await search(ctx, me.token, 'sa%'))).toEqual([]);
    expect(await names(await search(ctx, me.token, 'S_ra'))).toEqual([]);
    expect(await names(await search(ctx, me.token, '\\a'))).toEqual([]);
    expect(await names(await search(ctx, me.token, '0% S'))).toEqual(['50% Smile']);
    expect(await names(await search(ctx, me.token, 'A_B'))).toEqual(['A_B Clinic']);
  });

  it('refuses a missing, one-character, blank or too long text and an unknown parameter (422); an Arabic name works', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const me = await makeUser(ctx, 'user', { name: 'Caller' });
    await makeUser(ctx, 'user', { name: 'د. سارة حسن' });
    expect((await search(ctx, me.token, undefined)).status).toBe(422);
    expect((await search(ctx, me.token, '')).status).toBe(422);
    expect((await search(ctx, me.token, 'a')).status).toBe(422);
    expect((await search(ctx, me.token, '   a   ')).status).toBe(422);
    expect((await search(ctx, me.token, 'x'.repeat(61))).status).toBe(422);
    expect((await search(ctx, me.token, 'x'.repeat(60))).status).toBe(200);
    expect((await api(ctx, me.token, '/v1/dentists/search?q=sara&role=admin')).status).toBe(422);
    expect(await names(await search(ctx, me.token, 'سارة'))).toEqual(['د. سارة حسن']);
  });

  it('allows 30 searches a minute per dentist, then 429; another dentist and the next minute are fine', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const a = await makeUser(ctx, 'user');
    const b = await makeUser(ctx, 'user');
    for (let i = 0; i < 30; i += 1) expect((await search(ctx, a.token, 'sara')).status).toBe(200);
    expect((await search(ctx, a.token, 'sara')).status).toBe(429);
    expect((await search(ctx, b.token, 'sara')).status).toBe(200);
    ctx.advance(61_000);
    expect((await search(ctx, a.token, 'sara')).status).toBe(200);
  });
});

describe('the retired findable preference ("Colleagues can find me by name")', () => {
  const put = (ctx: TestContext, token: string, changes: unknown[]) => api(ctx, token, '/v1/me/prefs', { method: 'PUT', body: { changes } });

  it('an older app that still sends it is not refused: the change is dropped, nothing is stored and the other changes in the call still count', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx, 'user');
    const only = await put(ctx, u.token, [{ key: 'findable', value: false, agoMs: 5 }]);
    expect(only.status).toBe(200);
    expect((await json(only)).prefs).toEqual({});
    const mixed = await put(ctx, u.token, [{ key: 'findable', value: false }, { key: 'lang', value: 'ar' }]);
    expect(mixed.status).toBe(200);
    expect(Object.keys((await json(mixed)).prefs)).toEqual(['lang']);
    expect(await ctx.db.all(sql`select key from user_prefs where user_id = ${u.id} order by key`)).toEqual([{ key: 'lang' }]);
    // Anything else that is not on the list is still refused.
    expect((await put(ctx, u.token, [{ key: 'findable', value: false }, { key: 'nope', value: 1 }])).status).toBe(422);
  });

  it('an old stored row is never answered, and the dentist is found whatever it says', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const u = await makeUser(ctx, 'user');
    await ctx.db.run(sql`insert into user_prefs (user_id, key, value, updated_at) values (${u.id}, 'findable', 'false', 1)`);
    expect((await json(await api(ctx, u.token, '/v1/me/prefs'))).prefs).toEqual({});
  });
});
