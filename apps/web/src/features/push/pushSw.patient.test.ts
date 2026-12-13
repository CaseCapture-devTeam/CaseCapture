// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PUSH_PATIENT_TYPES, patientNewsPayloadSchema, pushLink, pushPayloadSchema } from '@casecapture/shared';

/**
 * The patient pushes in public/push-sw.js: a PATIENT's phone is told "News about your treatment" (the clinic's name and the way back to the page come from a record that lives only on that phone),
 * and the DENTIST is told, in a generic sentence, that a patient answered or asked for a call. The wording of the other notices is covered by pushSw.test.ts.
 */
const root = join(__dirname, '..', '..', '..');
const source = readFileSync(join(root, 'public', 'push-sw.js'), 'utf8');
const PAGE = 'AbCdEfGhIjKlMnOp';

type Handler = (e: unknown) => void;
function load(opts: { origin?: string; record?: unknown; noCache?: boolean; clients?: Array<{ url: string; focused: boolean; visibilityState: string; postMessage: () => void; focus: () => Promise<void> }> } = {}) {
  const handlers: Record<string, Handler> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const asked: string[] = [];
  const worker = {
    addEventListener: (type: string, fn: Handler) => void (handlers[type] = fn),
    navigator: { language: 'en-US', userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130' },
    location: { origin: opts.origin ?? 'https://casecapture.pro' },
    registration: { showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => void shown.push({ title, options })), pushManager: { subscribe: vi.fn() } },
    clients: { matchAll: vi.fn(async () => opts.clients ?? []), openWindow: vi.fn(async (u: string) => void opened.push(u)) },
    caches: opts.noCache
      ? { open: vi.fn(async () => { throw new Error('no cache'); }) }
      : {
          open: vi.fn(async (name: string) => ({
            match: async (key: string) => {
              asked.push(`${name}${key}`);
              return opts.record === undefined ? undefined : { json: async () => opts.record };
            },
          })),
        },
  };
  new Function('self', source)(worker);
  const fire = async (type: string, event: Record<string, unknown>) => {
    const waits: Promise<unknown>[] = [];
    handlers[type]!({ ...event, waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.all(waits);
  };
  return { shown, opened, asked, fire, push: (payload: unknown) => fire('push', { data: { json: () => payload } }), click: (url: string) => fire('notificationclick', { notification: { close: vi.fn(), data: { url } } }) };
}

describe('a patient\'s phone', () => {
  it('shows "News about your treatment" under the clinic\'s name from the phone\'s own record, with vibration, renotify and a tap that opens the page', async () => {
    const w = load({ record: { clinic: "Dr Yousef's Clinic", url: `https://casecapture.pro/p/${PAGE}#KEYKEYKEY&l=en`, lang: 'en' } });
    await w.push({ type: 'patient_news', page: PAGE, lang: 'en' });
    expect(w.asked).toEqual([`cc-patient-pages/__pp/${PAGE}`]);
    expect(w.shown).toHaveLength(1);
    expect(w.shown[0]!.title).toBe("Dr Yousef's Clinic");
    expect(w.shown[0]!.options).toMatchObject({ body: 'News about your treatment', tag: `patient-${PAGE}`, renotify: true, requireInteraction: true, dir: 'ltr', lang: 'en', data: { url: `/p/${PAGE}#KEYKEYKEY&l=en` } });
    expect(w.shown[0]!.options.vibrate).toEqual([200, 100, 200, 100, 200]);
    expect(w.shown[0]!.options).not.toHaveProperty('silent');
  });

  it('words it in Arabic for an Arabic phone, right to left', async () => {
    const w = load({ record: { clinic: 'عيادة', url: `https://casecapture.pro/p/${PAGE}#K`, lang: 'ar' } });
    await w.push({ type: 'patient_news', page: PAGE, lang: 'ar' });
    expect(w.shown[0]!.options).toMatchObject({ body: 'جديد عن علاجك', dir: 'rtl', lang: 'ar' });
  });

  it('is shown even when a window of the app is open and in front (the patient page never listens)', async () => {
    const w = load({ record: { clinic: 'C', url: `/p/${PAGE}#K` }, clients: [{ url: `https://casecapture.pro/p/${PAGE}`, focused: true, visibilityState: 'visible', postMessage: vi.fn(), focus: async () => undefined }] });
    await w.push({ type: 'patient_news', page: PAGE, lang: 'en' });
    expect(w.shown).toHaveLength(1);
  });

  it('with no record on the phone (cleared) still shows something harmless and opens the page address without a key; with no cache at all too', async () => {
    const none = load({ record: undefined });
    await none.push({ type: 'patient_news', page: PAGE, lang: 'en' });
    expect(none.shown[0]!.title).toBe('CaseCapture');
    expect(none.shown[0]!.options).toMatchObject({ body: 'News about your treatment', data: { url: `/p/${PAGE}` } });
    const nocache = load({ noCache: true });
    await nocache.push({ type: 'patient_news', page: PAGE, lang: 'en' });
    expect(nocache.shown[0]!.options.body).toBe('News about your treatment');
  });

  it('tells an open copy of THIS page (and only it) that there is news, so it can fetch the newer page by itself', async () => {
    const mine = vi.fn();
    const other = vi.fn();
    const app = vi.fn();
    const w = load({
      record: { clinic: 'C', url: `/p/${PAGE}#K` },
      clients: [
        { url: `https://app.test/p/${PAGE}#K&l=en`, focused: true, visibilityState: 'visible', postMessage: mine, focus: async () => undefined },
        { url: 'https://app.test/p/ZZZZZZZZZZZZZZZZ#K', focused: false, visibilityState: 'visible', postMessage: other, focus: async () => undefined },
        { url: 'https://app.test/cases', focused: false, visibilityState: 'visible', postMessage: app, focus: async () => undefined },
      ],
    });
    await w.push({ type: 'patient_news', page: PAGE, lang: 'en' });
    expect(mine).toHaveBeenCalledWith({ type: 'cc-patient-news', page: PAGE });
    expect(other).not.toHaveBeenCalled();
    expect(app).not.toHaveBeenCalled();
    // (the notification is still shown: the patient may not be looking)
    expect(w.shown).toHaveLength(1);
  });

  it('only opens an address on this site that is the page itself (a record that points elsewhere falls back to the plain page address)', async () => {
    for (const url of ['https://evil.test/p/' + PAGE + '#K', `https://casecapture.pro/other#K`, 'javascript:alert(1)', 5]) {
      const w = load({ record: { clinic: 'C', url } });
      await w.push({ type: 'patient_news', page: PAGE, lang: 'en' });
      expect(w.shown[0]!.options.data, String(url)).toEqual({ url: `/p/${PAGE}` });
    }
  });

  it('cuts a long clinic name, and a push that is not a patient push (a bad page id) is unreadable, not worded as news', async () => {
    const w = load({ record: { clinic: 'x'.repeat(200), url: `/p/${PAGE}` } });
    await w.push({ type: 'patient_news', page: PAGE, lang: 'en' });
    expect((w.shown[0]!.title as string).length).toBe(60);
    const bad = load();
    await bad.push({ type: 'patient_news', page: '../../etc/passwd', lang: 'en' });
    expect(bad.shown[0]!.options.body).toBe('Something new on CaseCapture.');
  });

  it('never puts anything but the fixed sentence in the notification, whatever else the push carries', async () => {
    const w = load({ record: { clinic: 'Clinic', url: `/p/${PAGE}#K` } });
    await w.push({ type: 'patient_news', page: PAGE, lang: 'en', name: 'Mona', treatment: 'braces', note: 'private words' });
    expect(JSON.stringify(w.shown[0])).not.toMatch(/Mona|braces|private/);
  });

  it('a tap opens the page in a window of its own (never as a message to the app)', async () => {
    const post = vi.fn();
    const w = load({ clients: [{ url: 'https://casecapture.pro/cases', focused: true, visibilityState: 'visible', postMessage: post, focus: async () => undefined }] });
    await w.click(`/p/${PAGE}#KEY&l=en`);
    expect(w.opened).toEqual([`https://casecapture.pro/p/${PAGE}#KEY&l=en`]);
    expect(post).not.toHaveBeenCalled();
  });
});

describe('a patient phone with a worker left on another address', () => {
  it('keeps the patient page path and key from an old record, and a tap opens the main address', async () => {
    const w = load({ origin: 'https://old-test.example', record: { clinic: 'C', url: `https://old-test.example/p/${PAGE}#KEY&l=ar` } });
    await w.push({ type: 'patient_news', page: PAGE, lang: 'ar' });
    expect(w.shown[0]!.options.data).toEqual({ url: `/p/${PAGE}#KEY&l=ar` });
    await w.click(`/p/${PAGE}#KEY&l=ar`);
    expect(w.opened).toEqual([`https://casecapture.pro/p/${PAGE}#KEY&l=ar`]);
  });
});

describe('the dentist', () => {
  it('is told in a generic sentence that a patient answered, or asked for a call, in both languages, and a tap opens Cases', async () => {
    for (const [type, en, ar] of [
      ['patient_answer', 'A patient answered on their page.', 'أجاب أحد المرضى على صفحته.'],
      ['patient_call', 'A patient asked you to call.', 'طلب منك أحد المرضى أن تتصل به.'],
    ] as const) {
      const a = load();
      await a.push({ type, lang: 'en' });
      expect(a.shown[0]!.options).toMatchObject({ body: en, tag: `cc-${type}`, data: { url: '/cases' } });
      const b = load();
      await b.push({ type, lang: 'ar' });
      expect(b.shown[0]!.options).toMatchObject({ body: ar, dir: 'rtl' });
      expect(pushLink({ type })).toBe('/cases');
    }
  });

  it('carries no name, tooth or note even if the payload had one', async () => {
    const w = load();
    await w.push({ type: 'patient_call', lang: 'en', fromName: 'Mona', note: 'secret' });
    expect(JSON.stringify(w.shown[0])).not.toMatch(/Mona|secret/);
  });
});

describe('the contract and the worker agree', () => {
  it('the worker words every patient type of the contract', async () => {
    for (const type of PUSH_PATIENT_TYPES) expect(source, type).toContain(`'${type}'`);
    expect(source).toContain("'patient_news'");
    const w = load();
    await w.push({ type: 'patient_answer', lang: 'en' });
    expect(w.shown[0]!.options.body).not.toMatch(/Something new/);
  });

  it('the contract accepts exactly the three patient shapes and nothing in between', () => {
    expect(pushPayloadSchema.safeParse({ type: 'patient_news', page: PAGE, lang: 'en' }).success).toBe(true);
    expect(pushPayloadSchema.safeParse({ type: 'patient_answer', lang: 'ar' }).success).toBe(true);
    expect(pushPayloadSchema.safeParse({ type: 'patient_call', lang: 'en' }).success).toBe(true);
    // no words about anyone, and a page id must be a page id
    expect(pushPayloadSchema.safeParse({ type: 'patient_news', page: PAGE, lang: 'en', clinic: 'X' }).success).toBe(false);
    expect(pushPayloadSchema.safeParse({ type: 'patient_news', page: 'short', lang: 'en' }).success).toBe(false);
    expect(pushPayloadSchema.safeParse({ type: 'patient_answer', lang: 'en', fromName: 'Mona' }).success).toBe(false);
    expect(patientNewsPayloadSchema.safeParse({ type: 'patient_news', page: PAGE, lang: 'fr' }).success).toBe(false);
  });
});
