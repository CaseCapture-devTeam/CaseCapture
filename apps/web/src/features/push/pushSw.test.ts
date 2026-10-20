// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PUSH_ACCOUNT_TYPES, PUSH_NOTICE_TYPES, PUSH_TEAM_TYPES, pushLink, pushPayloadSchema, type PushPayload } from '@casecapture/shared';
import { sharedNoticeText } from '@/features/billing/notifications';

/**
 * public/push-sw.js is a plain script that the generated service worker loads. Here it runs against a made-up worker (`self`) so every handler can be called.
 * Its sentences and its link are COPIES of the bell's and of `pushLink`: the drift tests below fail when either changes without the other.
 */
const root = join(__dirname, '..', '..', '..');
const source = readFileSync(join(root, 'public', 'push-sw.js'), 'utf8');

interface FakeClient {
  url: string;
  focused: boolean;
  visibilityState: 'visible' | 'hidden';
  postMessage: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
}
const client = (over: Partial<FakeClient> = {}): FakeClient => ({
  url: 'https://casecapture.pro/cases/shared',
  focused: false,
  visibilityState: 'hidden',
  postMessage: vi.fn(),
  focus: vi.fn(async () => undefined),
  ...over,
});

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

type Handler = (e: unknown) => void;
function load(opts: { clients?: FakeClient[]; language?: string; userAgent?: string; showFailsOnce?: boolean; origin?: string } = {}) {
  const handlers: Record<string, Handler> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const subscribe = vi.fn(async (_options: unknown) => ({}));
  const list = opts.clients ?? [];
  let failed = false;
  const worker = {
    addEventListener: (type: string, fn: Handler) => void (handlers[type] = fn),
    navigator: { language: opts.language ?? 'en-US', userAgent: opts.userAgent ?? CHROME },
    location: { origin: opts.origin ?? 'https://casecapture.pro' },
    registration: {
      showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => {
        if (opts.showFailsOnce && !failed) {
          failed = true;
          throw new Error('nope');
        }
        shown.push({ title, options });
      }),
      pushManager: { subscribe },
    },
    clients: { matchAll: vi.fn(async () => list), openWindow: vi.fn(async (u: string) => void opened.push(u)) },
  };
  new Function('self', source)(worker);
  const fire = async (type: string, event: Record<string, unknown>) => {
    const waits: Promise<unknown>[] = [];
    handlers[type]!({ ...event, waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.all(waits);
  };
  const push = (payload: unknown) => fire('push', { data: { json: () => payload } });
  return { handlers, shown, opened, worker, fire, push, subscribe, list };
}

/** What a dentist's phone is sent (a patient's phone has its own shape: pushSw.patient.test.ts). */
type DentistPayload = Exclude<PushPayload, { type: 'patient_news' }>;
const payload = (over: Record<string, unknown> = {}): DentistPayload => ({ type: 'shared_activity', teamCaseId: 'tc-1', fromName: 'Dr Mona', kind: 'comment', lang: 'en', ...over }) as DentistPayload;
/** The payload the server sends for an account notice (no case, no kind, no stage). */
const accountPayload = (type: (typeof PUSH_ACCOUNT_TYPES)[number], lang: 'en' | 'ar' = 'en', fromName?: string): DentistPayload =>
  (fromName === undefined ? { type, lang } : { type, fromName, lang }) as DentistPayload;
const ENTRY_KINDS = ['step', 'comment', 'proposal', 'decision', 'photo', 'chart'] as const;

describe('push-sw.js: what a push says', () => {
  it('words every notice type in English and Arabic exactly like the bell (drift test against SHARED_WORDS)', async () => {
    for (const lang of ['en', 'ar'] as const) {
      for (const fromName of ['Mona', 'Dr Mona', 'د. منى', '']) {
        for (const type of PUSH_TEAM_TYPES) {
          const kinds = type === 'shared_activity' ? [...ENTRY_KINDS, undefined, 'something-new'] : [undefined];
          for (const kind of kinds) {
            const w = load();
            await w.push(payload({ type, kind, fromName, lang }));
            const entry = kind && (ENTRY_KINDS as readonly string[]).includes(kind) ? (kind as (typeof ENTRY_KINDS)[number]) : null;
            expect(w.shown, `${lang} ${type} ${kind}`).toHaveLength(1);
            expect(w.shown[0]!.options.body).toBe(sharedNoticeText({ type, fromName, entry }, lang));
          }
        }
      }
    }
  });

  it('says "Dr Mona commented on a shared case" with the title CaseCapture', async () => {
    const w = load();
    await w.push(payload());
    expect(w.shown[0]!.title).toBe('CaseCapture');
    expect(w.shown[0]!.options.body).toBe('Dr Mona commented on a shared case.');
  });

  it('links like pushLink() for every team type (drift test), with and without a stage', async () => {
    for (const type of PUSH_TEAM_TYPES) {
      for (const stageId of [undefined, 'p:1', 'x:abc']) {
        for (const teamCaseId of ['tc-1', 'a b/c']) {
          const w = load();
          const p = payload({ type, stageId, teamCaseId });
          await w.push(p);
          expect((w.shown[0]!.options.data as { url: string }).url, `${type} ${stageId}`).toBe(pushLink(p));
        }
      }
    }
  });

  it('shows the app icons, the right direction and language, and one notification per case that renotifies', async () => {
    const en = load();
    await en.push(payload({ teamCaseId: 'tc-7' }));
    expect(en.shown[0]!.options).toMatchObject({ icon: '/notify-256.png', badge: '/badge-96.png', dir: 'ltr', lang: 'en', tag: 'team-tc-7', renotify: true });
    const ar = load();
    await ar.push(payload({ lang: 'ar', teamCaseId: 'tc-7' }));
    expect(ar.shown[0]!.options).toMatchObject({ dir: 'rtl', lang: 'ar', tag: 'team-tc-7', renotify: true });
  });

  it('words every account notice (support reply, payments, plan, rewards, stage naming, staff role) in English and Arabic', async () => {
    const english: Record<(typeof PUSH_ACCOUNT_TYPES)[number], string> = {
      support_reply: 'Our support team replied to you.',
      payment_approved: 'Your payment was approved.',
      payment_rejected: 'Your payment was not accepted. Open CaseCapture to see why.',
      subscription_expiring: 'Your plan ends soon.',
      level_reached: 'You reached a new level.',
      referral_reward: 'Your invitation reward has arrived.',
      stage_specialist: 'A colleague named you specialist for a stage.',
      team_promoted: 'Your staff role changed.',
      share_signup: 'A colleague joined from a case you shared.',
      share_updated: 'A colleague updated a case you follow.',
      share_ask: 'New question about a shared case.',
    };
    const arabic: Record<(typeof PUSH_ACCOUNT_TYPES)[number], string> = {
      support_reply: 'ردّ عليك فريق الدعم لدينا.',
      payment_approved: 'تمت الموافقة على دفعتك.',
      payment_rejected: 'لم تتم الموافقة على دفعتك. افتح CaseCapture لمعرفة السبب.',
      subscription_expiring: 'باقتك على وشك الانتهاء.',
      level_reached: 'وصلت إلى مستوى جديد.',
      referral_reward: 'وصلتك مكافأة دعوتك.',
      stage_specialist: 'أحد الزملاء اختارك أخصائيًا لإحدى المراحل.',
      team_promoted: 'تغيّر دورك في الفريق.',
      share_signup: 'انضم زميل من حالة شاركتها.',
      share_updated: 'أحد الزملاء حدّث حالة تتابعها.',
      share_ask: 'سؤال جديد عن حالة مشاركة.',
    };
    for (const type of PUSH_ACCOUNT_TYPES) {
      const en = load();
      await en.push(accountPayload(type, 'en'));
      expect(en.shown, type).toHaveLength(1);
      expect(en.shown[0]!.title).toBe('CaseCapture');
      expect(en.shown[0]!.options.body, type).toBe(english[type]);
      expect(en.shown[0]!.options).toMatchObject({ dir: 'ltr', lang: 'en' });
      const ar = load();
      await ar.push(accountPayload(type, 'ar'));
      expect(ar.shown[0]!.options.body, type).toBe(arabic[type]);
      expect(ar.shown[0]!.options).toMatchObject({ dir: 'rtl', lang: 'ar' });
      expect(String(arabic[type])).toMatch(/[\u0600-\u06FF]/);
    }
  });

  it('a stage naming says who did it (without doubling the title); no other account notice has a name in it', async () => {
    const en = load();
    await en.push(accountPayload('stage_specialist', 'en', 'Dr Mona'));
    expect(en.shown[0]!.options.body).toBe('Dr Mona named you specialist for a stage.');
    const ar = load();
    await ar.push(accountPayload('stage_specialist', 'ar', 'منى'));
    expect(ar.shown[0]!.options.body).toBe('د. منى اختارك أخصائيًا لإحدى المراحل.');
    const other = load();
    await other.push({ type: 'payment_approved', fromName: 'Dr Mona', lang: 'en' });
    expect(other.shown[0]!.options.body).toBe('Your payment was approved.');
    expect(JSON.stringify(other.shown[0])).not.toContain('Mona');
  });

  it('links an account notice like pushLink() (and so like the bell), and the support reply opens the chat', async () => {
    for (const type of PUSH_ACCOUNT_TYPES) {
      for (const lang of ['en', 'ar'] as const) {
        const w = load();
        const p = accountPayload(type, lang);
        await w.push(p);
        expect((w.shown[0]!.options.data as { url: string }).url, type).toBe(pushLink(p));
      }
    }
    const w = load();
    await w.push(accountPayload('support_reply'));
    expect((w.shown[0]!.options.data as { url: string }).url).toBe('/?support=1');
  });

  it('keeps one notification per case for a team notice and one per type for the rest, and every one buzzes: a short vibration, never silent', async () => {
    const team = load();
    await team.push(payload({ teamCaseId: 'tc-9' }));
    expect(team.shown[0]!.options).toMatchObject({ tag: 'team-tc-9', renotify: true, vibrate: [120, 60, 120] });
    for (const type of PUSH_ACCOUNT_TYPES) {
      const w = load();
      await w.push(accountPayload(type));
      expect(w.shown[0]!.options, type).toMatchObject({ tag: 'cc-' + type, renotify: true, vibrate: [120, 60, 120], icon: '/notify-256.png', badge: '/badge-96.png' });
      expect(w.shown[0]!.options, type).not.toHaveProperty('silent');
    }
    // two different account notices do not replace each other; two of the same type do
    expect(new Set(PUSH_ACCOUNT_TYPES.map((t) => 'cc-' + t)).size).toBe(PUSH_ACCOUNT_TYPES.length);
    // the fallback for an unreadable push buzzes too
    const bad = load();
    await bad.push(null);
    expect(bad.shown[0]!.options).toMatchObject({ vibrate: [120, 60, 120], tag: 'cc-any', renotify: true });
    expect(bad.shown[0]!.options).not.toHaveProperty('silent');
  });

  it('the worker knows every type of the contract, and only those (the type lists cannot drift apart)', async () => {
    for (const type of PUSH_NOTICE_TYPES) expect(source, type).toContain(`'${type}'`);
    const w = load();
    // a type the contract does not have (the staff-only notice) is just an unreadable push
    await w.push({ type: 'payment_request_submitted', lang: 'en' });
    expect(w.shown[0]!.options.body).toBe('Something new on CaseCapture.');
    // a team type without its case id is unreadable too
    await w.push({ type: 'shared_turn', lang: 'en' });
    expect(w.shown[1]!.options.body).toBe('Something new on CaseCapture.');
  });

  it('every payload the contract accepts is one the worker can word (no type is accepted by the contract and not worded)', async () => {
    for (const type of PUSH_NOTICE_TYPES) {
      const sample = (PUSH_TEAM_TYPES as readonly string[]).includes(type) ? payload({ type }) : accountPayload(type as (typeof PUSH_ACCOUNT_TYPES)[number]);
      expect(pushPayloadSchema.safeParse(sample).success, type).toBe(true);
      const w = load();
      await w.push(sample);
      expect(w.shown[0]!.options.body, type).not.toMatch(/Something new on CaseCapture/);
    }
  });

  it('ignores whatever else an account payload carries (a name outside a stage naming, an amount, a note, a title)', async () => {
    const w = load();
    await w.push({ type: 'payment_rejected', lang: 'en', fromName: 'Dr Mona', note: 'secret reason', amount: 99900, stageTitle: 'Crown prep', teamCaseId: 'tc-1', comment: 'private words' });
    const shown = JSON.stringify(w.shown[0]);
    expect(shown).not.toMatch(/Mona|secret|99900|Crown|private|tc-1/);
    expect(w.shown[0]!.options).toMatchObject({ tag: 'cc-payment_rejected', body: 'Your payment was not accepted. Open CaseCapture to see why.' });
  });

  it('never puts anything but the sentence into the notification (no extra fields of the payload)', async () => {
    const w = load();
    await w.push({ ...payload(), comment: 'secret words', patient: 'Ali' });
    expect(JSON.stringify(w.shown[0])).not.toMatch(/secret|Ali/);
  });

  it('shows a harmless generic notification for a push it cannot read, in the device language, and never throws', async () => {
    for (const bad of [null, undefined, 'text', 42, {}, { type: 'shared_activity' }, { type: 'bogus', teamCaseId: 'x' }, { type: 'shared_turn', teamCaseId: 5 }]) {
      const w = load();
      await expect(w.push(bad)).resolves.toBeUndefined();
      expect(w.shown).toHaveLength(1);
      expect(w.shown[0]!.options).toMatchObject({ body: 'Something new on CaseCapture.', data: { url: '/' } });
    }
    const ar = load({ language: 'ar-EG' });
    await ar.push(null);
    expect(ar.shown[0]!.options).toMatchObject({ body: 'هناك جديد في CaseCapture.', dir: 'rtl', lang: 'ar' });
    // JSON that does not parse, and a push without data
    const broken = load();
    await broken.fire('push', {
      data: {
        json: () => {
          throw new SyntaxError('bad');
        },
      },
    });
    await broken.fire('push', {});
    expect(broken.shown).toHaveLength(2);
  });

  it('drops an odd stage id instead of putting it into the link', async () => {
    const w = load();
    await w.push(payload({ type: 'shared_mention', stageId: '../../x?y' }));
    expect((w.shown[0]!.options.data as { url: string }).url).toBe('/cases/shared/tc-1?tab=journey');
  });

  it('still shows something when showNotification fails the first time', async () => {
    const w = load({ showFailsOnce: true });
    await w.push(payload());
    expect(w.shown).toHaveLength(1);
  });
});

describe('push-sw.js: a window of the app is open', () => {
  it('shows nothing and tells the windows instead when one is visible and focused', async () => {
    const front = client({ focused: true, visibilityState: 'visible' });
    const back = client({ visibilityState: 'hidden' });
    const w = load({ clients: [back, front] });
    const p = payload();
    await w.push(p);
    expect(w.shown).toHaveLength(0);
    expect(front.postMessage).toHaveBeenCalledWith({ type: 'cc-push', payload: p });
    expect(back.postMessage).toHaveBeenCalledWith({ type: 'cc-push', payload: p });
  });

  it('shows the notification when the windows are open but not in front, and still tells them', async () => {
    const hidden = client({ visibilityState: 'hidden' });
    const visibleNotFocused = client({ visibilityState: 'visible', focused: false });
    const w = load({ clients: [hidden, visibleNotFocused] });
    await w.push(payload());
    expect(w.shown).toHaveLength(1);
    expect(hidden.postMessage).toHaveBeenCalledTimes(1);
  });

  it('always shows it in Apple browsers (they cancel a subscription that stays silent), even with the app in front', async () => {
    for (const userAgent of [IPHONE, SAFARI]) {
      const front = client({ focused: true, visibilityState: 'visible' });
      const w = load({ clients: [front], userAgent });
      await w.push(payload());
      expect(w.shown, userAgent).toHaveLength(1);
      expect(front.postMessage).toHaveBeenCalled();
    }
  });

  it('a window that throws on postMessage does not stop the notification', async () => {
    const odd = client({ visibilityState: 'hidden' });
    odd.postMessage.mockImplementation(() => {
      throw new Error('gone');
    });
    const w = load({ clients: [odd] });
    await w.push(payload());
    expect(w.shown).toHaveLength(1);
  });
});

describe('push-sw.js: tapping a notification', () => {
  const tap = async (w: ReturnType<typeof load>, url: unknown) => {
    const close = vi.fn();
    await w.fire('notificationclick', { notification: { close, data: { url } } });
    return close;
  };

  it('closes it and opens a new window at the case when the app is not open', async () => {
    const w = load();
    const close = await tap(w, '/cases/shared/tc-1?tab=activity');
    expect(close).toHaveBeenCalled();
    expect(w.opened).toEqual(['https://casecapture.pro/cases/shared/tc-1?tab=activity']);
  });

  it('brings an open window of the app to the front and sends it to the case (nothing reloads)', async () => {
    const other = client({ url: 'https://elsewhere.test/' });
    const open = client({ url: 'https://casecapture.pro/cases', visibilityState: 'visible' });
    const w = load({ clients: [other, open] });
    await tap(w, '/cases/shared/tc-1?tab=journey&comments=p%3A1');
    expect(open.focus).toHaveBeenCalled();
    expect(open.postMessage).toHaveBeenCalledWith({ type: 'cc-push-click', url: '/cases/shared/tc-1?tab=journey&comments=p%3A1' });
    expect(other.postMessage).not.toHaveBeenCalled();
    expect(w.opened).toEqual([]);
  });

  it('prefers the window that is in front', async () => {
    const a = client({ url: 'https://casecapture.pro/a', visibilityState: 'visible' });
    const b = client({ url: 'https://casecapture.pro/b', focused: true, visibilityState: 'visible' });
    const w = load({ clients: [a, b] });
    await tap(w, '/cases/shared');
    expect(b.postMessage).toHaveBeenCalled();
    expect(a.postMessage).not.toHaveBeenCalled();
  });

  it('opens a new window when focusing the old one fails', async () => {
    const c = client({ url: 'https://casecapture.pro/x' });
    c.focus.mockRejectedValue(new Error('not allowed'));
    const w = load({ clients: [c] });
    await tap(w, '/cases/shared/tc-2?tab=overview');
    expect(w.opened).toEqual(['https://casecapture.pro/cases/shared/tc-2?tab=overview']);
  });

  it('opens the main address even when the worker itself runs on another address (a test address never gets opened), without handing the tap to a window there', async () => {
    const stray = client({ url: 'https://old-test.example/cases', visibilityState: 'visible', focused: true });
    const w = load({ origin: 'https://old-test.example', clients: [stray] });
    await tap(w, '/cases/shared/tc-1?tab=journey');
    expect(w.opened).toEqual(['https://casecapture.pro/cases/shared/tc-1?tab=journey']);
    expect(stray.postMessage).not.toHaveBeenCalled();
    const bad = load({ origin: 'https://old-test.example' });
    await tap(bad, 'https://evil.test/');
    expect(bad.opened).toEqual(['https://casecapture.pro/']);
  });

  it('only ever goes to a place inside the app', async () => {
    for (const bad of ['https://evil.test/', '//evil.test/x', 'javascript:alert(1)', undefined, 5]) {
      const w = load();
      await tap(w, bad);
      expect(w.opened).toEqual(['https://casecapture.pro/']);
    }
  });
});

describe('push-sw.js: the browser replaces the subscription', () => {
  it('subscribes again with the same key and tells the open windows', async () => {
    const win = client();
    const w = load({ clients: [win] });
    const key = new Uint8Array([4, 1, 2]).buffer;
    await w.fire('pushsubscriptionchange', { oldSubscription: { options: { applicationServerKey: key } }, newSubscription: null });
    expect(w.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: key });
    expect(win.postMessage).toHaveBeenCalledWith({ type: 'cc-push-changed' });
  });

  it('does not subscribe twice when the browser already gave a new subscription, and survives a failure', async () => {
    const win = client();
    const w = load({ clients: [win] });
    await w.fire('pushsubscriptionchange', { oldSubscription: { options: { applicationServerKey: new ArrayBuffer(1) } }, newSubscription: {} });
    expect(w.subscribe).not.toHaveBeenCalled();
    expect(win.postMessage).toHaveBeenCalledWith({ type: 'cc-push-changed' });
    w.subscribe.mockRejectedValueOnce(new Error('denied'));
    await expect(w.fire('pushsubscriptionchange', { oldSubscription: { options: { applicationServerKey: new ArrayBuffer(1) } } })).resolves.toBeUndefined();
  });
});

describe('the script is wired into the app', () => {
  it('is loaded by the generated service worker (vite.config.ts importScripts) and left out of the precache', () => {
    const config = readFileSync(join(root, 'vite.config.ts'), 'utf8');
    // (after shell-sw.js, the script that answers the app's page from the network first: see src/app/shellSw.test.ts)
    expect(config).toMatch(/importScripts:\s*\[[^\]]*'push-sw\.js'\s*\]/);
    expect(config).toMatch(/globIgnores:\s*\[[^\]]*'push-sw\.js'/);
  });

  it('is asked for again every time, like the service worker itself (public/_headers)', () => {
    const headers = readFileSync(join(root, 'public', '_headers'), 'utf8');
    expect(headers).toMatch(/^\/push-sw\.js\s*\n\s+Cache-Control:\s*no-cache/m);
    expect(headers).toMatch(/^\/sw\.js\s*\n\s+Cache-Control:\s*no-cache/m);
  });

  it('shows our logo: both pictures it names are files of the app (the status-bar one is a PNG)', () => {
    for (const name of ['notify-256.png', 'badge-96.png']) {
      expect(source).toContain(`'/${name}'`);
      const bytes = readFileSync(join(root, 'public', name));
      expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    }
  });

  it('uses no import and no module syntax (a classic worker script), and nothing newer than ES2017', () => {
    expect(source).not.toMatch(/^\s*(import|export)\s/m);
    expect(source).not.toMatch(/\?\.|\?\?|\.at\(|\.flat\(|\.replaceAll\(|Object\.fromEntries|\bBigInt\b|\bcatch\s*\{/);
  });
});
