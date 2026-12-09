import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { SUPPORT_IMAGE_DAILY_LIMIT, SUPPORT_IMAGE_MAX_BYTES } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { supportAttachments, supportMessages, supportThreads } from '../db/schema.js';
import { checkSupportImage, readImageSize } from '../services/files.js';

const WED_NOON = Date.UTC(2026, 8, 30, 9, 0);
const DAY = 24 * 60 * 60_000;
const cid = () => randomUUID();

function png(width = 640, height = 480, extra = 0): Uint8Array {
  const b = new Uint8Array(33 + extra);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}
function jpeg(width = 800, height = 600, extra = 0): Uint8Array {
  const b = new Uint8Array(30 + extra);
  b.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]);
  return b;
}
const CONTEXT = { path: '/cases/edit', appVersion: '1.2.3', lang: 'en', theme: 'dark', viewport: '390x844', online: true, plan: 'trial' };

type Field = string | Blob | undefined;
function form(fields: Record<string, Field>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    if (typeof v === 'string') f.append(k, v);
    else f.append(k, v, 'shot.jpg');
  }
  return f;
}
const blob = (bytes: Uint8Array, type = 'image/jpeg') => new Blob([bytes as unknown as ArrayBuffer], { type });
const upload = (ctx: TestContext, u: TestUser, fields: Record<string, Field>) =>
  ctx.app.request('/v1/support/messages', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${u.token}` }, body: form(fields) });
const okFields = (over: Record<string, Field> = {}): Record<string, Field> => ({ body: 'Look at this', clientId: cid(), lang: 'en', meta: JSON.stringify(CONTEXT), image: blob(jpeg()), ...over });

async function setup() {
  const ctx = await createTestContext();
  const dentist = await makeUser(ctx, 'user', { name: 'Mona Hassan' });
  const other = await makeUser(ctx, 'user', { name: 'Omar Khaled' });
  const owner = await makeUser(ctx, 'owner');
  ctx.setNow(WED_NOON);
  return { ctx, dentist, other, owner };
}

describe('image helpers', () => {
  it('reads sizes from PNG and JPEG headers and rejects spoofed or cut-off files', () => {
    expect(readImageSize(png(321, 123))).toEqual({ width: 321, height: 123 });
    expect(readImageSize(jpeg(1600, 900))).toEqual({ width: 1600, height: 900 });
    expect(checkSupportImage(png()).ok).toBe(true);
    expect(checkSupportImage(new TextEncoder().encode('%PDF-1.4 hello world, not a picture at all'))).toEqual({ ok: false, reason: 'unsupported_type' });
    expect(checkSupportImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toEqual({ ok: false, reason: 'unsupported_type' }); // no readable size
    expect(checkSupportImage(new Uint8Array(0))).toEqual({ ok: false, reason: 'empty' });
    expect(checkSupportImage(png(10, 10, SUPPORT_IMAGE_MAX_BYTES))).toEqual({ ok: false, reason: 'too_large' });
  });
});

describe('POST /v1/support/messages with a picture', () => {
  it('saves the picture with the note and the context, returns it on the message, and the owner can read it', async () => {
    const { ctx, dentist, owner } = await setup();
    const res = await upload(ctx, dentist, okFields());
    expect(res.status).toBe(200);
    const msg = (await json(res)).messages[0];
    expect(msg.body).toBe('Look at this');
    expect(msg.attachment).toMatchObject({ mime: 'image/jpeg', width: 800, height: 600 });
    expect(msg.meta).toEqual(CONTEXT);
    expect(ctx.storage.files.size).toBe(1);

    const own = await api(ctx, dentist.token, `/v1/support/attachments/${msg.attachment.id}`);
    expect(own.status).toBe(200);
    expect(own.headers.get('content-type')).toBe('image/jpeg');
    expect(own.headers.get('cache-control')).toBe('private, no-store');
    expect(own.headers.get('x-content-type-options')).toBe('nosniff');
    expect(own.headers.get('content-disposition')).toBe('inline');
    expect(new Uint8Array(await own.arrayBuffer())).toEqual(jpeg());

    const staff = await api(ctx, owner.token, `/v1/admin/support/attachments/${msg.attachment.id}`);
    expect(staff.status).toBe(200);
    expect(staff.headers.get('cache-control')).toBe('private, no-store');

    // The dentist poll and the owner thread both carry the attachment and the meta.
    const poll = await json(await api(ctx, dentist.token, '/v1/support'));
    expect(poll.messages.find((m: any) => m.attachment)?.meta).toEqual(CONTEXT);
    const [thread] = await ctx.db.select().from(supportThreads);
    const view = await json(await api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}`));
    expect(view.messages.find((m: any) => m.attachment)?.attachment.id).toBe(msg.attachment.id);
    await ctx.close();
  });

  it('accepts a picture without a note (shown as an empty text) and the inbox preview says it is a picture', async () => {
    const { ctx, dentist, owner } = await setup();
    const body = await json(await upload(ctx, dentist, okFields({ body: '', image: blob(png(), 'image/png') })));
    expect(body.messages[0].body).toBe('');
    expect(body.messages[0].attachment.mime).toBe('image/png');
    const list = await json(await api(ctx, owner.token, '/v1/admin/support/threads'));
    expect(list.items[0]).toMatchObject({ preview: '', previewImage: true });
    await ctx.close();
  });

  it('rejects other types and spoofed files with 422 invalid_image, and files over 1.5 MB with 413', async () => {
    const { ctx, dentist } = await setup();
    const pdf = await upload(ctx, dentist, okFields({ image: blob(new TextEncoder().encode('%PDF-1.4 something long enough'), 'application/pdf') }));
    expect(pdf.status).toBe(422);
    expect((await json(pdf)).error.code).toBe('invalid_image');
    // Says image/png but the bytes are text.
    const spoof = await upload(ctx, dentist, okFields({ image: blob(new TextEncoder().encode('<html><script>alert(1)</script></html>'), 'image/png') }));
    expect(spoof.status).toBe(422);
    expect((await json(spoof)).error.code).toBe('invalid_image');
    const gif = await upload(ctx, dentist, okFields({ image: blob(new TextEncoder().encode('GIF89a......'), 'image/gif') }));
    expect(gif.status).toBe(422);
    const big = await upload(ctx, dentist, okFields({ image: blob(jpeg(100, 100, SUPPORT_IMAGE_MAX_BYTES), 'image/jpeg') }));
    expect(big.status).toBe(413);
    expect((await json(big)).error.code).toBe('image_too_large');
    const missing = await upload(ctx, dentist, { body: 'no image', clientId: cid() });
    expect(missing.status).toBe(422);
    expect(ctx.storage.files.size).toBe(0);
    expect(await ctx.db.select().from(supportAttachments)).toHaveLength(0);
    await ctx.close();
  });

  it('validates the context: only letters, slashes and hyphens in the path, no extra keys, no free text', async () => {
    const { ctx, dentist } = await setup();
    const bad = async (meta: unknown) => {
      const res = await upload(ctx, dentist, okFields({ meta: typeof meta === 'string' ? meta : JSON.stringify(meta) }));
      expect(res.status).toBe(422);
      expect((await json(res)).error.fields).toContainEqual({ path: 'meta', code: 'context_invalid' });
    };
    await bad({ ...CONTEXT, path: '/cases/3f2a9c1e-1111-2222-3333-444455556666/edit' });
    await bad({ ...CONTEXT, path: '/patient/Ahmed?x=1' });
    await bad({ ...CONTEXT, path: '/' + 'a'.repeat(81) });
    await bad({ ...CONTEXT, patientName: 'Ahmed' });
    await bad({ ...CONTEXT, viewport: 'wide' });
    await bad({ ...CONTEXT, lang: 'fr' });
    await bad('not json');
    // Without any context the message is still accepted.
    expect((await upload(ctx, dentist, okFields({ meta: undefined }))).status).toBe(200);
    await ctx.close();
  });

  it('is idempotent: the same clientId twice keeps one message, one picture and one stored file', async () => {
    const { ctx, dentist } = await setup();
    const id = cid();
    const a = await json(await upload(ctx, dentist, okFields({ clientId: id })));
    const b = await json(await upload(ctx, dentist, okFields({ clientId: id })));
    expect(b.messages[0].id).toBe(a.messages[0].id);
    expect(b.messages[0].attachment.id).toBe(a.messages[0].attachment.id);
    expect(await ctx.db.select().from(supportAttachments)).toHaveLength(1);
    expect(ctx.storage.files.size).toBe(1);
    const [thread] = await ctx.db.select().from(supportThreads);
    expect(thread!.unreadStaff).toBe(1);
    // Five at once as well.
    const same = cid();
    await Promise.all([1, 2, 3, 4, 5].map(() => upload(ctx, dentist, okFields({ clientId: same }))));
    expect(await ctx.db.select().from(supportAttachments)).toHaveLength(2);
    expect(ctx.storage.files.size).toBe(2);
    await ctx.close();
  });

  it(`allows ${SUPPORT_IMAGE_DAILY_LIMIT} pictures a day, answers 429 image_limit after that, and starts again a day later`, async () => {
    const { ctx, dentist, other } = await setup();
    for (let i = 0; i < SUPPORT_IMAGE_DAILY_LIMIT; i++) expect((await upload(ctx, dentist, okFields())).status).toBe(200);
    const over = await upload(ctx, dentist, okFields());
    expect(over.status).toBe(429);
    expect((await json(over)).error.code).toBe('image_limit');
    expect(ctx.storage.files.size).toBe(SUPPORT_IMAGE_DAILY_LIMIT); // the refused picture was not kept
    // Text still works, and another dentist is not affected.
    expect((await api(ctx, dentist.token, '/v1/support/messages', { body: { body: 'text only', clientId: cid() } })).status).toBe(200);
    expect((await upload(ctx, other, okFields())).status).toBe(200);
    ctx.advance(DAY + 1000);
    expect((await upload(ctx, dentist, okFields())).status).toBe(200);
    await ctx.close();
  }, 30_000);

  it('keeps the JSON path unchanged', async () => {
    const { ctx, dentist } = await setup();
    const res = await api(ctx, dentist.token, '/v1/support/messages', { body: { body: 'Plain text', clientId: cid(), lang: 'en' } });
    expect(res.status).toBe(200);
    const msg = (await json(res)).messages[0];
    expect(msg.body).toBe('Plain text');
    expect(msg.attachment).toBeUndefined();
    expect(msg.meta).toBeUndefined();
    await ctx.close();
  });
});

describe('reading pictures', () => {
  it('another dentist gets 404, a dentist cannot use the staff route, an unknown id is 404, no login is 401', async () => {
    const { ctx, dentist, other } = await setup();
    const id = (await json(await upload(ctx, dentist, okFields()))).messages[0].attachment.id as string;
    expect((await api(ctx, other.token, `/v1/support/attachments/${id}`)).status).toBe(404);
    expect((await api(ctx, dentist.token, `/v1/admin/support/attachments/${id}`)).status).toBe(403);
    expect((await api(ctx, dentist.token, `/v1/support/attachments/${randomUUID()}`)).status).toBe(404);
    expect((await api(ctx, dentist.token, '/v1/support/attachments/not-an-id')).status).toBe(404);
    expect((await api(ctx, null, `/v1/support/attachments/${id}`)).status).toBe(401);
    expect((await api(ctx, null, `/v1/admin/support/attachments/${id}`)).status).toBe(401);
    await ctx.close();
  });
});

describe('retention', () => {
  it('deletes pictures (file and row) 30 days after the thread was resolved, not before and not while it is open', async () => {
    const { ctx, dentist, owner } = await setup();
    const msg = (await json(await upload(ctx, dentist, okFields()))).messages[0];
    const [thread] = await ctx.db.select().from(supportThreads);
    const list = () => api(ctx, owner.token, '/v1/admin/support/threads');

    // Open threads keep their pictures however old they are.
    ctx.advance(60 * DAY);
    await list();
    expect(ctx.storage.files.size).toBe(1);

    expect((await api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}/status`, { body: { status: 'resolved' } })).status).toBe(200);
    expect((await ctx.db.select().from(supportThreads).where(eq(supportThreads.id, thread!.id)))[0]!.resolvedAt).not.toBeNull();
    ctx.advance(29 * DAY);
    await list();
    expect(ctx.storage.files.size).toBe(1);
    expect((await api(ctx, dentist.token, `/v1/support/attachments/${msg.attachment.id}`)).status).toBe(200);

    ctx.advance(2 * DAY);
    await json(await api(ctx, dentist.token, '/v1/support')); // the dentist's own poll cleans up too
    expect(ctx.storage.files.size).toBe(0);
    expect(await ctx.db.select().from(supportAttachments)).toHaveLength(0);
    expect((await api(ctx, dentist.token, `/v1/support/attachments/${msg.attachment.id}`)).status).toBe(404);
    const view = await json(await api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}`));
    const kept = view.messages.find((m: any) => m.clientId === msg.clientId);
    expect(kept.attachment).toBeUndefined();
    expect(kept.body).toBe('Look at this');
    expect(await ctx.db.select().from(supportMessages).where(eq(supportMessages.id, msg.id))).toHaveLength(1);
    await ctx.close();
  });

  it('reopening a resolved thread stops the countdown', async () => {
    const { ctx, dentist, owner } = await setup();
    await upload(ctx, dentist, okFields());
    const [thread] = await ctx.db.select().from(supportThreads);
    const status = (s: string) => api(ctx, owner.token, `/v1/admin/support/threads/${thread!.id}/status`, { body: { status: s } });
    await status('resolved');
    await status('open');
    ctx.advance(90 * DAY);
    await api(ctx, owner.token, '/v1/admin/support/threads');
    expect(ctx.storage.files.size).toBe(1);
    await ctx.close();
  });
});
