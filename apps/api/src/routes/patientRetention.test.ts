import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PATIENT_ANSWERS_PER_PAGE_MAX,
  PATIENT_ANSWERS_PER_PAGE_PER_DAY,
  PATIENT_ANSWER_DAYS,
  PATIENT_NOTIFY_ERROR,
  PATIENT_NOTIFY_INTERVAL_MS,
  PATIENT_PUSH_MAX_DEVICES,
  patientOwnerKeyResponseSchema,
  publicPushKeyResponseSchema,
  pushPayloadSchema,
} from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { call, rows } from '../test/teamHelpers.js';
import { fakePushService, makePhone, type Phone } from '../test/pushHelpers.js';
import { answerBox, giveAccountKey, makePage, newPageId, publicCall } from '../test/patientRetentionHelpers.js';

const DAY = 86_400_000;

let ctx: TestContext;
let service: ReturnType<typeof fakePushService>;
let tasks: Promise<unknown>[];
/** What the fake push service answers per endpoint (default 201). */
let status: Map<string, number | Error>;
let owner: TestUser;
let key: string;
let page: string;

beforeEach(async () => {
  tasks = [];
  status = new Map();
  service = fakePushService((url) => status.get(url) ?? 201);
  ctx = await createTestContext({ simpleCatalogue: true, fetch: service.fetch, defer: (t) => tasks.push(t) });
  owner = await makeUser(ctx, 'user');
  key = await giveAccountKey(ctx, owner);
  page = await makePage(ctx, owner);
});
afterEach(async () => {
  await ctx.close();
});

const settle = async () => void (await Promise.all(tasks.splice(0)));
const answerRows = () => rows<Record<string, unknown>>(ctx, sql`select * from patient_page_answers order by created_at, id`);
const pushRows = (pageId = page) => rows<Record<string, unknown>>(ctx, sql`select * from patient_page_push where page_id = ${pageId} order by created_at, id`);
const postAnswer = (pageId: string, body: unknown, ip?: string) => publicCall(ctx, 'POST', `/v1/public/patient-page/${pageId}/answer`, body, ip);
/** A dentist's own phone, so an answer can buzz it. */
async function dentistPhone(user: TestUser, lang: 'en' | 'ar' = 'en'): Promise<Phone> {
  const phone = await makePhone(lang);
  expect((await call(ctx, user.token, 'PUT', '/v1/me/push', phone.body)).status).toBe(200);
  ctx.advance(7);
  return phone;
}
const sentTo = async (phone: Phone) => Promise.all(service.sent.filter((s) => s.url === phone.endpoint).map((s) => phone.decrypt(s.body)));
const notify = (token: string | null, pageId: string, body?: unknown) => api(ctx, token, `/v1/patient-pages/${pageId}/notify`, { method: 'POST', ...(body !== undefined ? { body } : {}) });

// ---------------------------------------------------------------- public: owner key, answer, push key, phone

describe('GET /v1/public/patient-page/:id/owner-key', () => {
  it("hands out the dentist's ACCOUNT public key (no login, no-store) and nothing else", async () => {
    const res = await publicCall(ctx, 'GET', `/v1/public/patient-page/${page}/owner-key`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = patientOwnerKeyResponseSchema.parse(await json(res));
    expect(body).toEqual({ publicKey: key });
  });

  it('answers the same 404 page_gone for an unknown, a stopped and an expired page and for a bad id; owner_key_none when the dentist has no account key', async () => {
    const stopped = await makePage(ctx, owner, { revokedAt: ctx.now() - 5 });
    const old = await makePage(ctx, owner, { updatedAt: ctx.now() - 91 * DAY });
    for (const id of [newPageId(), stopped, old, 'short', 'x'.repeat(40)]) {
      const res = await publicCall(ctx, 'GET', `/v1/public/patient-page/${id}/owner-key`);
      expect(res.status, id).toBe(404);
      expect((await json(res)).error.code).toBe('page_gone');
    }
    const other = await makeUser(ctx, 'user');
    const noKeyPage = await makePage(ctx, other);
    const res = await publicCall(ctx, 'GET', `/v1/public/patient-page/${noKeyPage}/owner-key`);
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe('owner_key_none');
  });

  it('is rate limited per IP', async () => {
    for (let i = 0; i < 60; i++) expect((await publicCall(ctx, 'GET', `/v1/public/patient-page/${page}/owner-key`, undefined, '198.51.100.9')).status).toBe(200);
    expect((await publicCall(ctx, 'GET', `/v1/public/patient-page/${page}/owner-key`, undefined, '198.51.100.9')).status).toBe(429);
    expect((await publicCall(ctx, 'GET', `/v1/public/patient-page/${page}/owner-key`, undefined, '198.51.100.10')).status).toBe(200);
  });
});

describe('POST /v1/public/patient-page/:id/answer', () => {
  it('stores ONE row (the box as sent, the owner of the page, urgent 0) and answers {ok:true} with no-store', async () => {
    const box = answerBox();
    const res = await postAnswer(page, { box });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await json(res)).toEqual({ ok: true });
    const stored = await answerRows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ page_id: page, owner_user_id: owner.id, box, urgent: 0, created_at: ctx.now(), handled_at: null });
  });

  it('keeps CIPHERTEXT only: no column of the stored row holds anything but the box, ids, a time and the one clear bit; a plaintext answer is refused', async () => {
    const box = answerBox();
    expect((await postAnswer(page, { box, urgent: true })).status).toBe(200);
    const [row] = await answerRows();
    expect(Object.keys(row!).sort()).toEqual(['box', 'created_at', 'handled_at', 'id', 'owner_user_id', 'page_id', 'urgent']);
    expect(row!.urgent).toBe(1);
    // Every column except the box is a short id, a number or null: nothing could hold a patient's words.
    for (const [column, value] of Object.entries(row!)) {
      if (column === 'box') expect(value).toBe(box);
      else expect(typeof value === 'number' || value === null || String(value).length <= 36, column).toBe(true);
    }
    // A client that sends the words of the answer (or anything but a box) is refused, and nothing is kept.
    const refused: unknown[] = [
      { kind: 'feel', value: 'pain', at: 1 },
      { box, kind: 'feel', value: 'pain' },
      { box, note: 'PLAINTEXT-NOTE-XYZ' },
      { box: 'PLAINTEXT-ANSWER-XYZ' },
      { box: box.slice(0, 300) },
      { box: `${box}!` },
      { box, urgent: 'yes' },
      {},
      [box],
    ];
    for (const body of refused) {
      const res = await postAnswer(page, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(await res.text()).not.toContain('PLAINTEXT');
    }
    expect(await answerRows()).toHaveLength(1);
  });

  it('refuses a box that is a hair too short or too long with a 422 (the database would refuse it too), and takes the shortest and longest allowed', async () => {
    // 342 + "." + tail: 400 characters in all is the shortest the table accepts, 3000 the longest.
    for (const [sealed, status] of [[56, 422], [57, 200], [2657, 200], [2658, 422]] as const) {
      const res = await postAnswer(page, { box: answerBox(sealed) }, `198.51.100.${sealed % 250}`);
      expect(res.status, String(sealed)).toBe(status);
    }
  });

  it("buzzes the dentist with {type, lang} and NOTHING about the patient (patient_answer, or patient_call when urgent), once per phone, in each phone's language", async () => {
    const en = await dentistPhone(owner, 'en');
    const ar = await dentistPhone(owner, 'ar');
    const stranger = await makeUser(ctx, 'user');
    const strangerPhone = await dentistPhone(stranger);
    expect((await postAnswer(page, { box: answerBox() })).status).toBe(200);
    await settle();
    expect(await sentTo(en)).toEqual([{ type: 'patient_answer', lang: 'en' }]);
    expect(await sentTo(ar)).toEqual([{ type: 'patient_answer', lang: 'ar' }]);
    expect(await sentTo(strangerPhone)).toEqual([]);
    service.clear();
    ctx.advance(7);
    expect((await postAnswer(page, { box: answerBox(), urgent: true })).status).toBe(200);
    await settle();
    expect(await sentTo(en)).toEqual([{ type: 'patient_call', lang: 'en' }]);
    // Every payload is exactly the contract: no page id, no name, nothing else.
    for (const s of service.sent) {
      const payload = pushPayloadSchema.parse(await (s.url === en.endpoint ? en : ar).decrypt(s.body));
      expect(Object.keys(payload).sort()).toEqual(['lang', 'type']);
    }
  });

  it('buzzes with its own generic sentence (patient_low) for a LOW rating or some pain: only the clear `low` bit travels, never the stars; urgent still wins', async () => {
    const en = await dentistPhone(owner, 'en');
    expect((await postAnswer(page, { box: answerBox(), low: true })).status).toBe(200);
    await settle();
    expect(await sentTo(en)).toEqual([{ type: 'patient_low', lang: 'en' }]);
    service.clear();
    ctx.advance(7);
    expect((await postAnswer(page, { box: answerBox(), low: true, urgent: true })).status).toBe(200);
    await settle();
    expect(await sentTo(en)).toEqual([{ type: 'patient_call', lang: 'en' }]);
    // the stored row holds no trace of the bit: the server only picked the sentence
    expect(Object.keys((await answerRows())[0]!).sort()).toEqual(['box', 'created_at', 'handled_at', 'id', 'owner_user_id', 'page_id', 'urgent']);
  });

  it('writes ONE generic bell row (patient_low, no data) for a low answer or a call request, in the same batch as the answer; a plain answer, a refused one and a second low one while the first is unread write none', async () => {
    const notices = () => rows<Record<string, unknown>>(ctx, sql`select user_id, type, data, read_at from notifications where type = 'patient_low'`);
    expect((await postAnswer(page, { box: answerBox() })).status).toBe(200);
    expect(await notices()).toEqual([]);
    expect((await postAnswer(newPageId(), { box: answerBox(), low: true })).status).toBe(404);
    expect(await notices()).toEqual([]);
    expect((await postAnswer(page, { box: answerBox(), low: true })).status).toBe(200);
    expect(await notices()).toEqual([{ user_id: owner.id, type: 'patient_low', data: '{}', read_at: null }]);
    // a second one while the first is still unread does not pile up
    expect((await postAnswer(page, { box: answerBox(), urgent: true }, '198.51.100.2')).status).toBe(200);
    expect(await notices()).toHaveLength(1);
    // once the dentist has read it, the next low answer rings the bell again
    await ctx.db.run(sql`update notifications set read_at = 1 where type = 'patient_low'`);
    expect((await postAnswer(page, { box: answerBox(), low: true }, '198.51.100.3')).status).toBe(200);
    expect(await notices()).toHaveLength(2);
    // the dentist's bell list shows it, with nothing that says who or what
    const list = await api(ctx, owner.token, '/v1/notifications');
    const body = await json(list);
    const row = body.notifications.find((n: { type: string }) => n.type === 'patient_low');
    expect(row).toMatchObject({ type: 'patient_low', data: {} });
  });

  it('sends nothing when the dentist has no phone, and nothing at all for an answer that was refused', async () => {
    expect((await postAnswer(page, { box: answerBox() })).status).toBe(200);
    await settle();
    expect(service.sent).toHaveLength(0);
    const phone = await dentistPhone(owner);
    expect((await postAnswer(newPageId(), { box: answerBox() })).status).toBe(404);
    await settle();
    expect(await sentTo(phone)).toEqual([]);
  });

  it('a stopped, an expired and an unknown page answer the same 404 page_gone, insert nothing and buzz nobody', async () => {
    const phone = await dentistPhone(owner);
    const stopped = await makePage(ctx, owner, { revokedAt: ctx.now() - 5 });
    const old = await makePage(ctx, owner, { updatedAt: ctx.now() - 91 * DAY });
    for (const id of [newPageId(), stopped, old, 'short']) {
      const res = await postAnswer(id, { box: answerBox() });
      expect(res.status, id).toBe(404);
      expect((await json(res)).error.code).toBe('page_gone');
    }
    await settle();
    expect(await answerRows()).toEqual([]);
    expect(await sentTo(phone)).toEqual([]);
  });

  it(`accepts at most ${PATIENT_ANSWERS_PER_PAGE_PER_DAY} a day per page (429 answers_limit), the next UTC day starts afresh, and another page is not affected`, async () => {
    ctx.setNow(Date.UTC(2026, 10, 3, 9, 0, 0));
    const live = await makePage(ctx, owner);
    const other = await makePage(ctx, owner);
    for (let i = 0; i < PATIENT_ANSWERS_PER_PAGE_PER_DAY; i++) expect((await postAnswer(live, { box: answerBox() }, `198.51.100.${i + 1}`)).status).toBe(200);
    const res = await postAnswer(live, { box: answerBox() }, '198.51.100.200');
    expect(res.status).toBe(429);
    expect((await json(res)).error.code).toBe('answers_limit');
    expect(await rows(ctx, sql`select id from patient_page_answers where page_id = ${live}`)).toHaveLength(PATIENT_ANSWERS_PER_PAGE_PER_DAY);
    expect((await postAnswer(other, { box: answerBox() }, '198.51.100.201')).status).toBe(200);
    ctx.setNow(Date.UTC(2026, 10, 4, 0, 0, 1));
    expect((await postAnswer(live, { box: answerBox() }, '198.51.100.202')).status).toBe(200);
  });

  it(`keeps at most ${PATIENT_ANSWERS_PER_PAGE_MAX} per page (the oldest go) and deletes rows older than ${PATIENT_ANSWER_DAYS} days`, async () => {
    const t0 = ctx.now() - 150 * DAY;
    // 200 rows spread over earlier days (so today's cap is not touched) + one very old row.
    const values = Array.from({ length: PATIENT_ANSWERS_PER_PAGE_MAX }, (_, i) => sql`(${`a${String(i).padStart(3, '0')}`}, ${page}, ${owner.id}, ${answerBox()}, 0, ${t0 + i * 60_000})`);
    await ctx.db.run(sql`insert into patient_page_answers (id, page_id, owner_user_id, box, urgent, created_at) values ${sql.join(values, sql`, `)}`);
    await ctx.db.run(
      sql`insert into patient_page_answers (id, page_id, owner_user_id, box, urgent, created_at) values ('ancient', ${page}, ${owner.id}, ${answerBox()}, 0, ${ctx.now() - (PATIENT_ANSWER_DAYS + 5) * DAY})`,
    );
    expect((await postAnswer(page, { box: answerBox() })).status).toBe(200);
    const left = await answerRows();
    expect(left).toHaveLength(PATIENT_ANSWERS_PER_PAGE_MAX);
    expect(left.some((r) => r.id === 'ancient')).toBe(false);
    // 200 + the new one = 201 -> the oldest of the 200 is gone as well.
    expect(left.some((r) => r.id === 'a000')).toBe(false);
    expect(left.some((r) => r.id === 'a001')).toBe(true);
  });

  it('is rate limited per IP', async () => {
    for (let i = 0; i < 40; i++) expect((await postAnswer(newPageId(), { box: answerBox() }, '198.51.100.9')).status).toBe(404);
    const limited = await postAnswer(page, { box: answerBox() }, '198.51.100.9');
    expect(limited.status).toBe(429);
    expect((await json(limited)).error.code).toBe('rate_limited');
    expect((await postAnswer(page, { box: answerBox() }, '198.51.100.10')).status).toBe(200);
  });
});

describe("the patient's phone: GET /v1/public/push-key, POST and DELETE /v1/public/patient-page/:id/push", () => {
  it("hands out the server's public push key, the same one every time, never the private half", async () => {
    const res = await publicCall(ctx, 'GET', '/v1/public/push-key');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const text = await res.text();
    const body = publicPushKeyResponseSchema.parse(JSON.parse(text));
    expect(Object.keys(JSON.parse(text))).toEqual(['key']);
    expect(await json(await publicCall(ctx, 'GET', '/v1/public/push-key', undefined, '198.51.100.3'))).toEqual(body);
    const stored = JSON.parse((await rows<{ value: string }>(ctx, sql`select value from app_settings where key = 'push_vapid'`))[0]!.value) as { privateJwk: { d: string } };
    expect(text).not.toContain(stored.privateJwk.d);
  });

  it('is rate limited per IP', async () => {
    for (let i = 0; i < 30; i++) expect((await publicCall(ctx, 'GET', '/v1/public/push-key', undefined, '198.51.100.9')).status).toBe(200);
    expect((await publicCall(ctx, 'GET', '/v1/public/push-key', undefined, '198.51.100.9')).status).toBe(429);
  });

  it("remembers a phone for a page; the same phone again refreshes it; one phone may follow two pages; a dentist's own subscription is untouched", async () => {
    const other = await makePage(ctx, owner);
    const phone = await makePhone('en');
    const res = await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/push`, phone.body);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await json(res)).toEqual({ ok: true });
    expect(await pushRows()).toHaveLength(1);
    ctx.advance(1000);
    expect((await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/push`, { ...phone.body, lang: 'ar' })).status).toBe(200);
    const after = await pushRows();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ endpoint: phone.endpoint, lang: 'ar', seen_at: ctx.now(), failed_at: null });
    expect((await publicCall(ctx, 'POST', `/v1/public/patient-page/${other}/push`, phone.body)).status).toBe(200);
    expect(await pushRows(other)).toHaveLength(1);
    expect(await rows(ctx, sql`select id from push_subscriptions`)).toHaveLength(0);
  });

  it(`keeps at most ${PATIENT_PUSH_MAX_DEVICES} phones per page: the one seen longest ago goes, the new one stays`, async () => {
    const phones: Phone[] = [];
    for (let i = 0; i <= PATIENT_PUSH_MAX_DEVICES; i++) {
      const phone = await makePhone('en');
      phones.push(phone);
      expect((await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/push`, phone.body, `198.51.100.${i + 1}`)).status).toBe(200);
      ctx.advance(1000);
    }
    const left = (await pushRows()).map((r) => r.endpoint);
    expect(left).toHaveLength(PATIENT_PUSH_MAX_DEVICES);
    expect(left).not.toContain(phones[0]!.endpoint);
    expect(left).toContain(phones[PATIENT_PUSH_MAX_DEVICES]!.endpoint);
  });

  it('refuses a dead page (404 page_gone, nothing kept) and a bad body (422, never echoed)', async () => {
    const phone = await makePhone();
    const stopped = await makePage(ctx, owner, { revokedAt: ctx.now() - 5 });
    for (const id of [newPageId(), stopped]) {
      const res = await publicCall(ctx, 'POST', `/v1/public/patient-page/${id}/push`, phone.body);
      expect(res.status).toBe(404);
      expect((await json(res)).error.code).toBe('page_gone');
    }
    expect(await rows(ctx, sql`select id from patient_page_push`)).toEqual([]);
    const bad: [string, unknown][] = [
      ['an http endpoint', { ...phone.body, endpoint: 'http://push.example.net/abc' }],
      ['a loopback endpoint', { ...phone.body, endpoint: 'https://127.0.0.1/abc' }],
      ['a key off the curve', { ...phone.body, keys: { ...phone.keys, p256dh: Buffer.alloc(65, 4).toString('base64url') } }],
      ['an unknown language', { ...phone.body, lang: 'fr' }],
      ['an extra key', { ...phone.body, secret: 'SECRET-VALUE-XYZ' }],
    ];
    for (const [label, body] of bad) {
      const res = await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/push`, body);
      expect(res.status, label).toBe(422);
      const text = await res.text();
      expect(text, label).not.toContain('SECRET-VALUE-XYZ');
      expect(text, label).not.toContain(phone.endpoint);
    }
    expect(await pushRows()).toEqual([]);
  });

  it('DELETE forgets the phone for that page only, and is idempotent', async () => {
    const other = await makePage(ctx, owner);
    const phone = await makePhone();
    await publicCall(ctx, 'POST', `/v1/public/patient-page/${page}/push`, phone.body);
    await publicCall(ctx, 'POST', `/v1/public/patient-page/${other}/push`, phone.body);
    for (let i = 0; i < 2; i++) {
      const res = await publicCall(ctx, 'DELETE', `/v1/public/patient-page/${page}/push`, { endpoint: phone.endpoint });
      expect(res.status).toBe(200);
      expect(await json(res)).toEqual({ ok: true });
    }
    expect(await pushRows()).toEqual([]);
    expect(await pushRows(other)).toHaveLength(1);
    expect((await publicCall(ctx, 'DELETE', `/v1/public/patient-page/${page}/push`, {})).status).toBe(422);
  });
});

// ---------------------------------------------------------------- the dentist: list + handled

describe('GET /v1/patient-answers and POST /v1/patient-answers/handled', () => {
  it("need a login; the list is the caller's own rows, newest first, none older than 180 days, no-store; nobody else sees them", async () => {
    expect((await api(ctx, null, '/v1/patient-answers')).status).toBe(401);
    expect((await api(ctx, null, '/v1/patient-answers/handled', { body: { ids: ['0'.repeat(36)], handled: true } })).status).toBe(401);
    const stranger = await makeUser(ctx, 'user');
    const strangerPage = await makePage(ctx, stranger);
    const boxes = [answerBox(), answerBox(), answerBox()];
    for (const [i, box] of boxes.entries()) {
      await postAnswer(page, { box, urgent: i === 1 });
      ctx.advance(10);
    }
    await postAnswer(strangerPage, { box: answerBox() });
    await ctx.db.run(
      sql`insert into patient_page_answers (id, page_id, owner_user_id, box, created_at) values ('old1', ${page}, ${owner.id}, ${answerBox()}, ${ctx.now() - (PATIENT_ANSWER_DAYS + 1) * DAY})`,
    );
    const res = await api(ctx, owner.token, '/v1/patient-answers');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.serverTime).toBe(ctx.now());
    expect(body.answers.map((a: { box: string }) => a.box)).toEqual([...boxes].reverse());
    expect(body.answers[1]).toMatchObject({ pageId: page, urgent: true, handledAt: null });
    expect(Object.keys(body.answers[0]).sort()).toEqual(['box', 'createdAt', 'handledAt', 'id', 'pageId', 'urgent']);
    expect((await json(await api(ctx, stranger.token, '/v1/patient-answers'))).answers).toHaveLength(1);
    expect((await json(await api(ctx, (await makeUser(ctx, 'user')).token, '/v1/patient-answers'))).answers).toEqual([]);
  });

  it("marks the caller's answers handled (a time) and unhandled (null); another dentist's ids change nothing; bad bodies are 422", async () => {
    const stranger = await makeUser(ctx, 'user');
    const strangerPage = await makePage(ctx, stranger);
    await postAnswer(page, { box: answerBox() });
    await postAnswer(strangerPage, { box: answerBox() });
    const mine = (await json(await api(ctx, owner.token, '/v1/patient-answers'))).answers[0];
    const theirs = (await json(await api(ctx, stranger.token, '/v1/patient-answers'))).answers[0];
    ctx.advance(5000);
    const res = await api(ctx, owner.token, '/v1/patient-answers/handled', { body: { ids: [mine.id, theirs.id], handled: true } });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true });
    const handled = await rows<{ id: string; handled_at: number | null }>(ctx, sql`select id, handled_at from patient_page_answers`);
    expect(handled.find((r) => r.id === mine.id)!.handled_at).toBe(ctx.now());
    expect(handled.find((r) => r.id === theirs.id)!.handled_at).toBeNull();
    await api(ctx, owner.token, '/v1/patient-answers/handled', { body: { ids: [mine.id], handled: false } });
    expect((await json(await api(ctx, owner.token, '/v1/patient-answers'))).answers[0].handledAt).toBeNull();
    for (const body of [{ ids: [], handled: true }, { ids: ['nope'], handled: true }, { ids: [mine.id] }, { ids: [mine.id], handled: true, extra: 1 }]) {
      expect((await api(ctx, owner.token, '/v1/patient-answers/handled', { body })).status).toBe(422);
    }
  });
});

// ---------------------------------------------------------------- the dentist: notify

describe('POST /v1/patient-pages/:id/notify', () => {
  async function patientPhone(lang: 'en' | 'ar', forPage = page): Promise<Phone> {
    const phone = await makePhone(lang);
    expect((await publicCall(ctx, 'POST', `/v1/public/patient-page/${forPage}/push`, phone.body)).status).toBe(200);
    ctx.advance(7);
    return phone;
  }
  const notifiedAt = async (id = page) => (await rows<{ notified_at: number | null }>(ctx, sql`select notified_at from patient_pages where id = ${id}`))[0]!.notified_at;

  it("needs a login; someone else's, an unknown, a stopped and an expired page are a 404 page_gone and nothing is sent or used up", async () => {
    await patientPhone('en');
    const stranger = await makeUser(ctx, 'user');
    expect((await notify(null, page)).status).toBe(401);
    const res = await notify(stranger.token, page);
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe('page_gone');
    const stopped = await makePage(ctx, owner, { revokedAt: ctx.now() - 5 });
    const old = await makePage(ctx, owner, { updatedAt: ctx.now() - 91 * DAY });
    for (const id of [newPageId(), stopped, old, 'short']) expect((await notify(owner.token, id)).status, id).toBe(404);
    expect(service.sent).toEqual([]);
    expect(await notifiedAt()).toBeNull();
  });

  it('with nobody subscribed answers {sent:0} and does not use the week up', async () => {
    const res = await notify(owner.token, page);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await json(res)).toEqual({ sent: 0 });
    expect(await notifiedAt()).toBeNull();
    const phone = await patientPhone('en');
    expect(await json(await notify(owner.token, page))).toEqual({ sent: 1 });
    expect(await sentTo(phone)).toHaveLength(1);
  });

  it('sends EXACTLY {type:"patient_news", page, lang} to each phone in its own language, and nothing to the phones of other pages', async () => {
    const other = await makePage(ctx, owner);
    const en = await patientPhone('en');
    const ar = await patientPhone('ar');
    const elsewhere = await patientPhone('en', other);
    const res = await notify(owner.token, page);
    expect(await json(res)).toEqual({ sent: 2 });
    expect(await sentTo(en)).toEqual([{ type: 'patient_news', page, lang: 'en' }]);
    expect(await sentTo(ar)).toEqual([{ type: 'patient_news', page, lang: 'ar' }]);
    expect(await sentTo(elsewhere)).toEqual([]);
    expect(await notifiedAt()).toBe(ctx.now());
    expect(await notifiedAt(other)).toBeNull();
  });

  it('allows one per page per week: the second is 429 notify_too_soon with retryAt, and after the week it works again', async () => {
    await patientPhone('en');
    const first = ctx.now();
    expect((await notify(owner.token, page)).status).toBe(200);
    service.clear();
    ctx.advance(2 * DAY);
    const res = await notify(owner.token, page);
    expect(res.status).toBe(429);
    const body = await json(res);
    expect(body.error.code).toBe(PATIENT_NOTIFY_ERROR.tooSoon);
    expect(body.retryAt).toBe(first + PATIENT_NOTIFY_INTERVAL_MS);
    expect(service.sent).toEqual([]);
    expect(await notifiedAt()).toBe(first);
    ctx.setNow(first + PATIENT_NOTIFY_INTERVAL_MS);
    expect(await json(await notify(owner.token, page))).toEqual({ sent: 1 });
    expect(await notifiedAt()).toBe(first + PATIENT_NOTIFY_INTERVAL_MS);
  });

  it('aftercare check-ins have their own allowance: 3 in a week, on top of the one weekly note, each with a 429 retryAt when used up; a bad kind is a 422', async () => {
    await patientPhone('en');
    const t0 = ctx.now();
    expect((await notify(owner.token, page, { kind: 'reminder' })).status).toBe(200);
    // The weekly note is used up, but the first aftercare check-in still goes out.
    expect((await notify(owner.token, page)).status).toBe(429);
    expect(await json(await notify(owner.token, page, { kind: 'aftercare' }))).toEqual({ sent: 1 });
    ctx.advance(2 * DAY);
    expect(await json(await notify(owner.token, page, { kind: 'aftercare' }))).toEqual({ sent: 1 });
    ctx.advance(2 * DAY);
    expect(await json(await notify(owner.token, page, { kind: 'aftercare' }))).toEqual({ sent: 1 });
    ctx.advance(DAY);
    service.clear();
    const fourth = await notify(owner.token, page, { kind: 'aftercare' });
    expect(fourth.status).toBe(429);
    const body = await json(fourth);
    expect(body.error.code).toBe(PATIENT_NOTIFY_ERROR.tooSoon);
    expect(body.retryAt).toBe(t0 + PATIENT_NOTIFY_INTERVAL_MS);
    expect(service.sent).toEqual([]);
    // The weekly note's clock was never moved by the check-ins.
    expect(await notifiedAt()).toBe(t0);
    // A new week: aftercare works again (a new window of three).
    ctx.setNow(t0 + PATIENT_NOTIFY_INTERVAL_MS);
    expect(await json(await notify(owner.token, page, { kind: 'aftercare' }))).toEqual({ sent: 1 });
    // Only the two known words are accepted, nothing else.
    for (const bad of [{ kind: 'urgent' }, { kind: 'aftercare', name: 'x' }]) expect((await notify(owner.token, page, bad)).status).toBe(422);
  });

  it('an aftercare check-in with nobody subscribed, or that nobody received, does not use its allowance up', async () => {
    expect(await json(await notify(owner.token, page, { kind: 'aftercare' }))).toEqual({ sent: 0 });
    const gone = await patientPhone('en');
    status.set(gone.endpoint, 410);
    expect(await json(await notify(owner.token, page, { kind: 'aftercare' }))).toEqual({ sent: 0 });
    const left = await rows<{ aftercare_from: number | null; aftercare_n: number }>(ctx, sql`select aftercare_from, aftercare_n from patient_pages where id = ${page}`);
    expect(left[0]).toEqual({ aftercare_from: null, aftercare_n: 0 });
  });

  it('forgets a phone that is gone (410), marks one that fails, and gives the week back when nobody received anything', async () => {
    const gone = await patientPhone('en');
    status.set(gone.endpoint, 410);
    expect(await json(await notify(owner.token, page))).toEqual({ sent: 0 });
    expect(await pushRows()).toEqual([]);
    expect(await notifiedAt()).toBeNull();

    const broken = await patientPhone('en');
    const good = await patientPhone('ar');
    status.set(broken.endpoint, 500);
    expect(await json(await notify(owner.token, page))).toEqual({ sent: 1 });
    const left = await pushRows();
    expect(left.find((r) => r.endpoint === broken.endpoint)!.failed_at).toBe(ctx.now());
    expect(left.find((r) => r.endpoint === good.endpoint)!.failed_at).toBeNull();
    expect(await notifiedAt()).toBe(ctx.now());

    // A phone that has been failing for more than two weeks is left alone.
    ctx.advance(8 * DAY);
    await ctx.db.run(sql`update patient_page_push set failed_at = ${ctx.now() - 15 * DAY} where endpoint = ${broken.endpoint}`);
    service.clear();
    expect(await json(await notify(owner.token, page))).toEqual({ sent: 1 });
    expect(service.sent.map((s) => s.url)).toEqual([good.endpoint]);
  });
});

// ---------------------------------------------------------------- stopping a page removes what the patients left

describe('stopping or purging a page removes its phones and answers', () => {
  const stop = (id: string) => api(ctx, owner.token, `/v1/patient-pages/${id}`, { method: 'DELETE' });
  const CASE = '11111111-2222-4333-8444-555555555555';

  async function fill(id: string) {
    const phone = await makePhone();
    await publicCall(ctx, 'POST', `/v1/public/patient-page/${id}/push`, phone.body);
    await postAnswer(id, { box: answerBox() });
  }

  it('stopping a page that a case keeps (the row stays) deletes its phones and answers in the same go; other pages keep theirs', async () => {
    const kept = await makePage(ctx, owner, { caseRef: CASE });
    await fill(kept);
    await fill(page);
    expect((await stop(kept)).status).toBe(200);
    expect(await rows(ctx, sql`select id from patient_pages where id = ${kept}`)).toHaveLength(1);
    expect(await pushRows(kept)).toEqual([]);
    expect(await rows(ctx, sql`select id from patient_page_answers where page_id = ${kept}`)).toEqual([]);
    expect(await pushRows(page)).toHaveLength(1);
    expect(await rows(ctx, sql`select id from patient_page_answers where page_id = ${page}`)).toHaveLength(1);
    // The patient's page is stopped: it can no longer take an answer.
    expect((await postAnswer(kept, { box: answerBox() })).status).toBe(404);
  });

  it('stopping a page without a case deletes the row and (by cascade) everything of it', async () => {
    await fill(page);
    expect((await stop(page)).status).toBe(200);
    expect(await pushRows()).toEqual([]);
    expect(await answerRows()).toEqual([]);
  });

  it("a page that ran out (90 days) loses them when it is found dead (the owner's list, or somebody knocking), also when a case keeps the row", async () => {
    const kept = await makePage(ctx, owner, { caseRef: CASE });
    await fill(kept);
    await fill(page);
    ctx.advance(91 * DAY);
    expect((await api(ctx, owner.token, '/v1/patient-pages')).status).toBe(200);
    expect(await pushRows(kept)).toEqual([]);
    expect(await rows(ctx, sql`select id from patient_page_answers`)).toEqual([]);
    expect(await pushRows(page)).toEqual([]);

    const again = await makePage(ctx, owner, { caseRef: '99999999-2222-4333-8444-555555555555' });
    await fill(again);
    ctx.advance(91 * DAY);
    expect((await publicCall(ctx, 'GET', `/v1/public/patient-page/${again}`)).status).toBe(404);
    expect(await pushRows(again)).toEqual([]);
    expect(await rows(ctx, sql`select id from patient_page_answers`)).toEqual([]);
  });
});
