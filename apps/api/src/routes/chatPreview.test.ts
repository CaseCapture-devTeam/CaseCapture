import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHAT_PREVIEW_IMAGE_HEIGHT, CHAT_PREVIEW_IMAGE_WIDTH, buildChatPreviewText } from '@casecapture/shared';
import type { D1Meter } from '../db/d1.js';
import { jpegSize, CHAT_PREVIEW_IMAGE_TTL_SECONDS } from '../services/chatPreview.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { PAGE, dentistWithExports } from '../test/portfolioHelpers.js';

/**
 * CHAT LINK PREVIEWS (CLAUDE.md rule 7, the eighth stated exception): the readable record and the card picture a dentist's device sends with a shared-case link and with a patient page, and what the public routes
 * (which the Pages function asks when a chat app fetches the link) answer. Reading never counts an open; everything goes with the link; the picture goes when it is unticked.
 */
const DAY = 86_400_000;
const bytes = new Uint8Array(64).fill(7);
const PAID_CASE = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
const meter: D1Meter = { calls: 0 };

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true, d1Meter: meter });
});
afterEach(async () => {
  await ctx.close();
});

/** A JPEG that says it is `w` x `h` (start of image, one start-of-frame marker, end of image): all the server looks at. */
function jpeg(w = CHAT_PREVIEW_IMAGE_WIDTH, h = CHAT_PREVIEW_IMAGE_HEIGHT, filler = 0, tail: number[] = [0xff, 0xd9]): Uint8Array {
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
  return Uint8Array.from([0xff, 0xd8, ...sof, ...new Array(filler).fill(1), ...tail]);
}
const b64 = (u: Uint8Array): string => Buffer.from(u).toString('base64');

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/octet-stream' });
async function dentist(): Promise<TestUser> {
  const u = await makeUser(ctx);
  await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind) values (${'pp-' + u.id}, ${u.id}, ${PAID_CASE}, ${'ev-' + u.id}, 'free_page', 1, 'patient_page')`);
  return u;
}
const newShare = async (u: TestUser, headers: Record<string, string> = {}): Promise<string> => {
  const res = await ctx.app.request('/v1/share', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), ...headers }, body: bytes });
  expect(res.status).toBe(201);
  return (await json(res)).share.id;
};
async function newPage(u: TestUser): Promise<string> {
  const res = await ctx.app.request('/v1/patient-pages', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...auth(u), 'X-Charge-For': PAID_CASE }, body: bytes });
  expect(res.status).toBe(201);
  return (await json(res)).page.id;
}

const SHARE_WORDS = buildChatPreviewText({ kind: 'share', lang: 'en', specialty: 'Orthodontics', caseType: 'Non-extraction case', doctor: 'Dr. Yousef Samy Abbas', firstName: null });
const body = (words = SHARE_WORDS, extra: Record<string, unknown> = {}) => ({ title: words.title, description: words.description, ribbon: words.ribbon, by: words.by, lang: 'en', card: 'ortho', ...extra });
const putPreview = (u: TestUser, kind: 'share' | 'patient-pages', id: string, b: unknown) => api(ctx, u.token, `/v1/${kind}/${id}/preview`, { method: 'PUT', body: b });
const delPreview = (u: TestUser, kind: 'share' | 'patient-pages', id: string) => api(ctx, u.token, `/v1/${kind}/${id}/preview`, { method: 'DELETE' });
const get = (path: string, ip = '203.0.113.9') => ctx.app.request(path, { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': ip, 'user-agent': 'WhatsApp/2.23.20.0' } });
const row = async (table: 'share_links' | 'patient_pages', id: string) => (await ctx.db.all<Record<string, unknown>>(sql.raw(`select * from ${table} where id = '${id}'`)))[0]!;
const previewKeys = (r: Record<string, unknown>) => Object.entries(r).filter(([k]) => k.startsWith('preview_'));

describe('jpegSize', () => {
  it('reads the size a JPEG says it has and refuses anything else', () => {
    expect(jpegSize(jpeg())).toEqual({ width: 1200, height: 630 });
    expect(jpegSize(jpeg(800, 400))).toEqual({ width: 800, height: 400 });
    expect(jpegSize(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]))).toBeNull();
    expect(jpegSize(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
});

describe('PUT /v1/share/:id/preview', () => {
  it('stores the words and the picture, answers them publicly, and counts no open', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    const image = jpeg(1200, 630, 500);
    const res = await putPreview(u, 'share', id, body(SHARE_WORDS, { image: b64(image) }));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true, hasImage: true });

    const stored = await row('share_links', id);
    expect(stored).toMatchObject({ preview_title: 'Orthodontics · Non-extraction case', preview_desc: 'Dr. Yousef Samy Abbas shared a case with you on CaseCapture.', preview_ribbon: 'Orthodontics · Non-extraction case', preview_by: 'Dr. Yousef Samy Abbas', preview_lang: 'en', preview_card: 'ortho', preview_at: ctx.now() });
    const key = String(stored.preview_image_key);
    expect(key).toMatch(/^[a-f0-9]{48}$/);
    const file = ctx.storage.files.get(key)!;
    expect([...file.bytes]).toEqual([...image]);
    expect(file.mime).toBe('image/jpeg');
    expect(file.ttlSeconds).toBe(CHAT_PREVIEW_IMAGE_TTL_SECONDS);

    const opensBefore = [stored.open_count, stored.first_opened_at, stored.last_opened_at, stored.renewed_at];
    const pub = await get(`/v1/public/share/${id}/preview`);
    expect(pub.status).toBe(200);
    expect(pub.headers.get('cache-control')).toBe('public, max-age=300');
    expect(await json(pub)).toEqual({ id, title: SHARE_WORDS.title, description: SHARE_WORDS.description, ribbon: SHARE_WORDS.ribbon, lang: 'en', card: 'ortho', hasImage: true });

    const img = await get(`/v1/public/share/${id}/preview.jpg`);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/jpeg');
    expect(img.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(jpegSize(new Uint8Array(await img.arrayBuffer()))).toEqual({ width: 1200, height: 630 });

    // (f) a bot's look is not an open: nothing was counted, no clock was started, nothing was renewed
    const after = await row('share_links', id);
    expect([after.open_count, after.first_opened_at, after.last_opened_at, after.renewed_at]).toEqual(opensBefore);
    expect(after.open_count).toBe(0);
    expect(after.first_opened_at).toBeNull();
  });

  it('answers the public record in ONE database call and the picture in two (the row, then the file)', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await putPreview(u, 'share', id, body(SHARE_WORDS, { image: b64(jpeg()) }));
    meter.calls = 0;
    expect((await get(`/v1/public/share/${id}/preview`)).status).toBe(200);
    expect(meter.calls).toBe(1);
    meter.calls = 0;
    expect((await get(`/v1/public/share/${id}/preview.jpg`)).status).toBe(200);
    expect(meter.calls).toBe(1);
  });

  it('keeps the picture when the body leaves it out, replaces it (the old file goes) and removes it with null (the file and the key go)', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await putPreview(u, 'share', id, body(SHARE_WORDS, { image: b64(jpeg(1200, 630, 10)) }));
    const first = String((await row('share_links', id)).preview_image_key);
    // words only: the picture stays
    expect((await putPreview(u, 'share', id, body(SHARE_WORDS))).status).toBe(200);
    expect(String((await row('share_links', id)).preview_image_key)).toBe(first);
    expect(ctx.storage.files.has(first)).toBe(true);
    // a new picture: the old file is deleted
    await putPreview(u, 'share', id, body(SHARE_WORDS, { image: b64(jpeg(1200, 630, 20)) }));
    const second = String((await row('share_links', id)).preview_image_key);
    expect(second).not.toBe(first);
    expect(ctx.storage.files.has(first)).toBe(false);
    expect(ctx.storage.files.has(second)).toBe(true);
    // (h) the dentist unticks the consent: the picture is removed, the words stay
    const res = await putPreview(u, 'share', id, body(SHARE_WORDS, { image: null }));
    expect(await json(res)).toEqual({ ok: true, hasImage: false });
    expect(ctx.storage.files.has(second)).toBe(false);
    const after = await row('share_links', id);
    expect(after.preview_image_key).toBeNull();
    expect(after.preview_title).toBe(SHARE_WORDS.title);
    expect((await json(await get(`/v1/public/share/${id}/preview`))).hasImage).toBe(false);
    expect((await get(`/v1/public/share/${id}/preview.jpg`)).status).toBe(404);
  });

  it('refuses a picture that is not a 1200 x 630 JPEG of at most 200 KB, and keeps nothing', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    const bad: Record<string, string> = {
      'wrong size': b64(jpeg(1000, 630)),
      'a PNG': b64(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 4, 176, 0, 0, 2, 118])),
      'too big': b64(jpeg(1200, 630, 205 * 1024)),
      'something behind the end marker': b64(jpeg(1200, 630, 0, [0xff, 0xd9, 1, 2, 3])),
      'not base64': '***not base64***',
      empty: '',
    };
    for (const [what, image] of Object.entries(bad)) {
      const res = await putPreview(u, 'share', id, body(SHARE_WORDS, { image }));
      expect(res.status, what).toBe(422);
    }
    expect(previewKeys(await row('share_links', id)).every(([, v]) => v === null)).toBe(true);
    expect(ctx.storage.files.size).toBe(1); // only the page's own bytes
  });

  it('strips control characters, caps every length and refuses anything that looks like a phone number, an e-mail address or a web address', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    const long = 'x'.repeat(200);
    const res = await putPreview(u, 'share', id, { title: `Ortho\u0000dontics‮ ${long}`, description: `Hello\n\n  world ${long}`, ribbon: long, by: long, lang: 'en', card: 'nonsense' });
    expect(res.status).toBe(200);
    const r = await row('share_links', id);
    expect(String(r.preview_title)).toBe(`Ortho dontics ${'x'.repeat(66)}`.slice(0, 80));
    expect(String(r.preview_title).length).toBeLessThanOrEqual(80);
    expect(String(r.preview_desc).length).toBeLessThanOrEqual(160);
    expect(String(r.preview_ribbon).length).toBeLessThanOrEqual(60);
    expect(String(r.preview_by).length).toBeLessThanOrEqual(80);
    expect(String(r.preview_desc)).not.toMatch(/\n/);
    expect(r.preview_card).toBe('general');
    for (const personal of ['Sara 01012345678', 'Sara ٠١٠١٢٣٤٥٦٧', 'sara@example.com', 'see https://x.test']) {
      const refused = await putPreview(u, 'share', id, body({ ...SHARE_WORDS, title: personal }));
      expect(refused.status, personal).toBe(422);
      expect((await json(refused)).error.code).toBe('preview_invalid');
    }
    expect((await putPreview(u, 'share', id, { ...body(), lang: 'fr' })).status).toBe(422);
    expect((await putPreview(u, 'share', id, { ...body(), title: '' })).status).toBe(422);
  });

  it('is the owner\'s only: another dentist, an unknown id, a stopped link and no login all answer 404 / 401, and keep nothing', async () => {
    const owner = await makeUser(ctx);
    const other = await makeUser(ctx);
    const id = await newShare(owner);
    expect((await putPreview(other, 'share', id, body())).status).toBe(404);
    expect((await putPreview(owner, 'share', 'abcdefghijklmnop', body())).status).toBe(404);
    expect((await putPreview(owner, 'share', 'short', body())).status).toBe(404);
    expect((await ctx.app.request(`/v1/share/${id}/preview`, { method: 'PUT', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' }, body: JSON.stringify(body()) })).status).toBe(401);
    expect((await delPreview(other, 'share', id)).status).toBe(404);
    expect(previewKeys(await row('share_links', id)).every(([, v]) => v === null)).toBe(true);
    // stopped link: nothing can be added, and a picture sent with the refused call is not kept
    expect((await api(ctx, owner.token, `/v1/share/${id}`, { method: 'DELETE' })).status).toBe(200);
    const files = ctx.storage.files.size;
    expect((await putPreview(owner, 'share', id, body(SHARE_WORDS, { image: b64(jpeg()) }))).status).toBe(404);
    expect(ctx.storage.files.size).toBe(files);
  });

  it('takes the whole record away with DELETE', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await putPreview(u, 'share', id, body(SHARE_WORDS, { image: b64(jpeg()) }));
    const key = String((await row('share_links', id)).preview_image_key);
    expect((await delPreview(u, 'share', id)).status).toBe(200);
    expect(previewKeys(await row('share_links', id)).every(([, v]) => v === null)).toBe(true);
    expect(ctx.storage.files.has(key)).toBe(false);
    expect((await get(`/v1/public/share/${id}/preview`)).status).toBe(404);
  });
});

describe('what a chat app is told about a share link', () => {
  it('(c) leaves the patient\'s name out of everything unless the dentist switched it on: words, database row and public answer', async () => {
    const u = await makeUser(ctx);
    const off = await newShare(u);
    const on = await newShare(u);
    const plain = buildChatPreviewText({ kind: 'share', lang: 'en', specialty: 'Orthodontics', caseType: 'Non-extraction case', doctor: 'Dr. Yousef Samy Abbas', firstName: null });
    const named = buildChatPreviewText({ kind: 'share', lang: 'en', specialty: 'Orthodontics', caseType: 'Non-extraction case', doctor: 'Dr. Yousef Samy Abbas', firstName: 'Sara' });
    await putPreview(u, 'share', off, body(plain));
    await putPreview(u, 'share', on, body(named));
    const scan = async (id: string) => JSON.stringify([await row('share_links', id), await (await get(`/v1/public/share/${id}/preview`)).text()]);
    expect(await scan(off)).not.toContain('Sara');
    const withName = await scan(on);
    expect(withName).toContain('Sara · Non-extraction case · Orthodontics');
    expect(withName).toContain('Sara · Orthodontics');
    // only the FIRST name: nothing else of a full name, never an age or a phone
    expect(withName).not.toMatch(/Hassan|\b12\b|0101/);
  });

  it('(e) answers 404 for no record, an unknown id, a stopped link and an ended link, and the same for the picture', async () => {
    const u = await makeUser(ctx);
    const none = await newShare(u);
    const id = await newShare(u);
    const ended = await newShare(u);
    for (const x of [id, ended]) await putPreview(u, 'share', x, body(SHARE_WORDS, { image: b64(jpeg()) }));
    expect((await get(`/v1/public/share/${none}/preview`)).status).toBe(404);
    expect((await get('/v1/public/share/abcdefghijklmnop/preview')).status).toBe(404);
    expect((await get('/v1/public/share/bad/preview')).status).toBe(404);

    await api(ctx, u.token, `/v1/share/${id}`, { method: 'DELETE' });
    expect((await get(`/v1/public/share/${id}/preview`)).status).toBe(404);
    expect((await get(`/v1/public/share/${id}/preview.jpg`)).status).toBe(404);
    const stoppedRow = await row('share_links', id);
    expect(previewKeys(stoppedRow).every(([, v]) => v === null)).toBe(true);

    // ended: nobody opened it for 9 days. The public answer is 404 at once; the record and picture go when somebody knocks on the dead link (or at the owner's next list).
    ctx.advance(9 * DAY);
    expect((await get(`/v1/public/share/${ended}/preview`)).status).toBe(404);
    const endedKey = String((await row('share_links', ended)).preview_image_key);
    expect(ctx.storage.files.has(endedKey)).toBe(true);
    expect((await get(`/v1/public/share/${ended}`)).status).toBe(404); // the open route finishes the dead link off
    expect(previewKeys(await row('share_links', ended)).every(([, v]) => v === null)).toBe(true);
    expect(ctx.storage.files.has(endedKey)).toBe(false);
  });

  it('stopping the link takes the picture out of the file store', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await putPreview(u, 'share', id, body(SHARE_WORDS, { image: b64(jpeg()) }));
    const key = String((await row('share_links', id)).preview_image_key);
    expect(ctx.storage.files.has(key)).toBe(true);
    meter.calls = 0;
    expect((await api(ctx, u.token, `/v1/share/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect(meter.calls).toBe(1);
    expect(ctx.storage.files.has(key)).toBe(false);
    expect(ctx.storage.files.size).toBe(0);
  });

  it('"make a new link" (replace) takes the old link\'s record and picture away with it', async () => {
    const u = await makeUser(ctx);
    const ref = '11111111-2222-4333-8444-555555555555';
    const old = await newShare(u, { 'x-share-case': ref });
    await putPreview(u, 'share', old, body(SHARE_WORDS, { image: b64(jpeg()) }));
    const key = String((await row('share_links', old)).preview_image_key);
    const fresh = await newShare(u, { 'x-share-case': ref, 'x-share-replace': '1' });
    expect(fresh).not.toBe(old);
    expect(ctx.storage.files.has(key)).toBe(false);
    expect(previewKeys(await row('share_links', old)).every(([, v]) => v === null)).toBe(true);
    expect((await get(`/v1/public/share/${old}/preview`)).status).toBe(404);
  });

  it('answers the ready-made card of the specialty when the record has a picture the store lost', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await putPreview(u, 'share', id, body(SHARE_WORDS, { image: b64(jpeg()) }));
    ctx.storage.files.delete(String((await row('share_links', id)).preview_image_key));
    const res = await get(`/v1/public/share/${id}/preview.jpg`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/og/ortho-en.jpg');
  });

  it('survives an update of the shared copy and keeps the record (the device sends the words again with the update)', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await putPreview(u, 'share', id, body(SHARE_WORDS, { image: b64(jpeg()) }));
    ctx.advance(60_000);
    const upd = await ctx.app.request(`/v1/share/${id}`, { method: 'PUT', headers: auth(u), body: new Uint8Array(80).fill(9) });
    expect(upd.status).toBe(200);
    expect((await json(await get(`/v1/public/share/${id}/preview`))).title).toBe(SHARE_WORDS.title);
  });
});

describe('a Pro link\'s readable address', () => {
  it('answers by /dr/<handle>/<name> too', async () => {
    const u = await dentistWithExports(ctx, 10);
    expect((await api(ctx, u.token, '/v1/portfolio', { method: 'PUT', body: { ...PAGE, handle: 'dr-sara' } })).status).toBe(200);
    const id = await newShare(u);
    await ctx.db.run(sql`update share_links set slug = 'ortho-case' where id = ${id}`);
    await putPreview(u, 'share', id, body());
    const res = await get('/v1/public/share/by/dr-sara/ortho-case/preview');
    expect(res.status).toBe(200);
    expect((await json(res)).id).toBe(id);
    expect((await get('/v1/public/share/by/dr-sara/nothing/preview')).status).toBe(404);
    expect((await get('/v1/public/share/by/NOT A HANDLE/x/preview')).status).toBe(404);
  });
});

describe('patient pages', () => {
  const ARABIC = buildChatPreviewText({ kind: 'patient', lang: 'ar', specialty: 'تقويم الأسنان', caseType: '', doctor: 'د. يوسف سامي عباس', firstName: null });

  it('(d) stores an Arabic record and answers it publicly, with no open counted', async () => {
    const u = await dentist();
    const id = await newPage(u);
    const res = await putPreview(u, 'patient-pages', id, { title: ARABIC.title, description: ARABIC.description, ribbon: ARABIC.ribbon, by: ARABIC.by, lang: 'ar', card: 'ortho', image: b64(jpeg()) });
    expect(res.status).toBe(200);
    const before = await row('patient_pages', id);
    const pub = await get(`/v1/public/patient-page/${id}/preview`);
    expect(pub.status).toBe(200);
    expect(await json(pub)).toEqual({ id, title: 'رحلة علاجك · د. يوسف سامي عباس', description: ARABIC.description, ribbon: 'رحلة علاجك', lang: 'ar', card: 'ortho', hasImage: true });
    expect((await get(`/v1/public/patient-page/${id}/preview.jpg`)).headers.get('content-type')).toBe('image/jpeg');
    const after = await row('patient_pages', id);
    expect([after.open_count, after.last_opened_at, after.updated_at]).toEqual([before.open_count, before.last_opened_at, before.updated_at]);
    expect(after.open_count).toBe(0);
  });

  it('is the owner\'s only, and a stopped page loses its words and picture', async () => {
    const u = await dentist();
    const other = await makeUser(ctx);
    const id = await newPage(u);
    expect((await putPreview(other, 'patient-pages', id, body())).status).toBe(404);
    expect((await putPreview(u, 'patient-pages', id, body(SHARE_WORDS, { image: b64(jpeg()) }))).status).toBe(200);
    const key = String((await row('patient_pages', id)).preview_image_key);
    expect(ctx.storage.files.has(key)).toBe(true);
    expect((await api(ctx, u.token, `/v1/patient-pages/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect(ctx.storage.files.has(key)).toBe(false);
    expect(previewKeys(await row('patient_pages', id)).every(([, v]) => v === null)).toBe(true);
    expect((await get(`/v1/public/patient-page/${id}/preview`)).status).toBe(404);
    expect((await putPreview(u, 'patient-pages', id, body())).status).toBe(404);
  });

  it('an unticked photo (image: null) removes the picture and keeps the words; DELETE removes the record', async () => {
    const u = await dentist();
    const id = await newPage(u);
    await putPreview(u, 'patient-pages', id, body(SHARE_WORDS, { image: b64(jpeg()) }));
    const key = String((await row('patient_pages', id)).preview_image_key);
    await putPreview(u, 'patient-pages', id, body(SHARE_WORDS, { image: null }));
    expect(ctx.storage.files.has(key)).toBe(false);
    expect((await json(await get(`/v1/public/patient-page/${id}/preview`))).hasImage).toBe(false);
    expect((await delPreview(u, 'patient-pages', id)).status).toBe(200);
    expect((await get(`/v1/public/patient-page/${id}/preview`)).status).toBe(404);
  });

  it('an ended page (90 days without an update) answers 404 and the owner\'s next list takes its record and picture away', async () => {
    const u = await dentist();
    const id = await newPage(u);
    await ctx.db.run(sql`update patient_pages set case_ref = ${PAID_CASE} where id = ${id}`);
    await putPreview(u, 'patient-pages', id, body(SHARE_WORDS, { image: b64(jpeg()) }));
    const key = String((await row('patient_pages', id)).preview_image_key);
    ctx.advance(95 * DAY);
    expect((await get(`/v1/public/patient-page/${id}/preview`)).status).toBe(404);
    expect((await api(ctx, u.token, '/v1/patient-pages')).status).toBe(200);
    expect(ctx.storage.files.has(key)).toBe(false);
    const gone = await row('patient_pages', id); // a page that belongs to a case stays as a row, without its words or picture
    expect(previewKeys(gone).every(([, v]) => v === null)).toBe(true);
  });
});

describe('GET /v1/public/portfolio/:handle/preview', () => {
  it('answers what the public page already shows (name, clinic, city, specialty, the rating badge only when on) and counts no open', async () => {
    const u = await dentistWithExports(ctx, 10);
    expect((await api(ctx, u.token, '/v1/portfolio', { method: 'PUT', body: { ...PAGE, handle: 'dr-sara' } })).status).toBe(200);
    const before = (await ctx.db.all<Record<string, unknown>>(sql`select open_count from portfolio_pages`))[0]!.open_count;
    const res = await get('/v1/public/portfolio/dr-sara/preview');
    expect(res.status).toBe(200);
    const out = await json(res);
    expect(Object.keys(out).sort()).toEqual(['city', 'clinic', 'name', 'rating', 'specialty']);
    expect(out.rating).toBeNull();
    expect((await ctx.db.all<Record<string, unknown>>(sql`select open_count from portfolio_pages`))[0]!.open_count).toBe(before);
    expect((await get('/v1/public/portfolio/nobody/preview')).status).toBe(404);
    await ctx.db.run(sql`insert or replace into app_settings (key, value, updated_at) values ('global_features', '{"portfolio":false}', 1)`);
    expect((await get('/v1/public/portfolio/dr-sara/preview')).status).toBe(404);
  });
});
