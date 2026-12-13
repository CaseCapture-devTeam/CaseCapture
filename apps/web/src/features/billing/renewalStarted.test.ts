import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { describeNotification } from './logic';
import { LONG_NOTICE_MS, announcementDuration, notificationText } from './notifications';

/**
 * A paid renewal that waits in the queue starts by itself the moment the plan's cases run out. The notice says so plainly ("Your renewal has started"),
 * with the date it was PAID, so it never reads as a renewal nobody paid for. Old notices (no `startedBecause`) read exactly as before.
 */

const base = {
  kind: 'plan',
  name: { en: 'Monthly', ar: 'شهري' },
  paidAt: '2026-09-02T10:00:00.000Z',
  startsAt: '2026-10-03T10:00:00.000Z',
  endsAt: '2026-11-02T10:00:00.000Z',
  scheduled: false,
  renewedEarly: true,
  startedFromQueue: true,
  startedBecause: 'cases_used_up',
  monthlyCases: 15,
  poolCases: null,
};
const notice = (over: Record<string, unknown> = {}) => ({ type: 'payment_approved' as const, data: { ...base, ...over } });

describe('the notice model', () => {
  it('carries why it started and when it was paid; an ordinary approval carries neither', () => {
    expect(describeNotification(notice(), 'en')).toMatchObject({ kind: 'plan_active', startedBecause: 'cases_used_up', paidAt: '2026-09-02T10:00:00.000Z', renewedEarly: true, monthlyCases: 15, poolCases: null });
    expect(describeNotification({ type: 'payment_approved', data: { kind: 'plan', name: { en: 'Monthly', ar: 'شهري' }, endsAt: base.endsAt } }, 'en')).toMatchObject({ startedBecause: null, paidAt: null });
    expect(describeNotification(notice({ startedBecause: 'something_else' }), 'en')).toMatchObject({ startedBecause: null });
  });
});

describe('the words', () => {
  afterEach(() => i18n.changeLanguage('en'));
  const en = (over?: Record<string, unknown>) => notificationText(notice(over), i18n.t.bind(i18n), 'en');

  it('EN monthly', () => {
    expect(en()).toEqual({
      title: 'Your renewal has started',
      body: 'Your Monthly renewal, paid on 2 September 2026, started on 3 October 2026 because your credits ran out. You have 15 credits until 2 November 2026.',
    });
    expect(en({ monthlyCases: 1 }).body).toContain('You have 1 credit until');
  });
  it('EN yearly pool', () => {
    expect(en({ poolCases: 180, endsAt: '2027-10-03T10:00:00.000Z' }).body).toBe(
      'Your Monthly renewal, paid on 2 September 2026, started on 3 October 2026 because your credits ran out. You have 180 credits for the year, until 3 October 2027.',
    );
  });
  it('EN unlimited', () => {
    expect(en({ monthlyCases: null }).body).toBe('Your Monthly renewal, paid on 2 September 2026, started on 3 October 2026 because your credits ran out. You have unlimited credits until 2 November 2026.');
  });
  it('AR monthly, pool and unlimited, with the right plurals', async () => {
    await i18n.changeLanguage('ar');
    const ar = (over?: Record<string, unknown>) => notificationText(notice(over), i18n.t.bind(i18n), 'ar');
    expect(ar().title).toBe('بدأ تجديد باقتك');
    const first = ar().body;
    expect(first).toContain('بدأ تجديد باقة شهري، الذي دفع في');
    expect(first).toContain('لأن رصيدك نفد. لديك 15 رصيد حتى');
    expect(ar({ monthlyCases: 1 }).body).toContain('لديك رصيد واحد حتى');
    expect(ar({ monthlyCases: 2 }).body).toContain('لديك 2 رصيد حتى');
    expect(ar({ monthlyCases: 5 }).body).toContain('لديك 5 رصيد حتى');
    expect(ar({ monthlyCases: 0 }).body).toContain('لديك 0 رصيد حتى');
    expect(ar({ poolCases: 180 }).body).toContain('لديك 180 رصيد للسنة كلها، حتى');
    expect(ar({ poolCases: 37 }).body).toContain('لديك 37 رصيد للسنة كلها، حتى');
    expect(ar({ poolCases: 3 }).body).toContain('لديك 3 رصيد للسنة كلها، حتى');
    expect(ar({ monthlyCases: null }).body).toContain('لديك رصيد غير محدود حتى');
    // Dates are written the way the neighbouring notices write them (Arabic month names).
    expect(first).toMatch(/أيلول|سبتمبر/);
  });
  it('without startedBecause everything reads exactly as before (an old notice, an ordinary early renewal)', () => {
    const { startedBecause: _a, paidAt: _b, startedFromQueue: _c, ...old } = base;
    const r = notificationText({ type: 'payment_approved', data: old }, i18n.t.bind(i18n), 'en');
    expect(r.title).toBe('Your Monthly plan is renewed and active now');
    expect(r.body).toBe('Your new month started with 15 new credits. It runs until 2 November 2026.');
  });
  it('a started notice that lacks the paid date falls back to the ordinary wording (never a half sentence)', () => {
    expect(en({ paidAt: undefined }).title).toBe('Your Monthly plan is renewed and active now');
  });
});

describe('the pop-up stays longer for this notice only', () => {
  it('long for the started notice, default for everything else', () => {
    expect(announcementDuration(notice())).toBe(LONG_NOTICE_MS);
    expect(announcementDuration({ type: 'payment_approved', data: { ...base, startedBecause: undefined } })).toBeUndefined();
    expect(announcementDuration({ type: 'payment_approved', data: { kind: 'plan', name: base.name, endsAt: base.endsAt } })).toBeUndefined();
    expect(announcementDuration({ type: 'payment_approved', data: { kind: 'pack', cases: 5 } })).toBeUndefined();
    expect(announcementDuration({ type: 'payment_rejected', data: {} })).toBeUndefined();
  });
});

/* ---- the whole path: a notification arrives -> one pop-up -> not again after a reload ---- */

const device = vi.hoisted(() => ({ kv: new Map<string, unknown>(), toast: vi.fn() }));
vi.mock('@/storage/db', async (orig) => ({
  ...(await orig<typeof import('@/storage/db')>()),
  kvGet: async (k: string, d: unknown) => (device.kv.has(k) ? device.kv.get(k) : d),
  kvSet: async (k: string, v: unknown) => void device.kv.set(k, v),
}));
vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: async () => null, kvSet: async () => undefined } }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: device.toast }));

describe('when it arrives on the device', { timeout: 60_000 }, () => {
  const dto = (id: string, over: Partial<NotificationDto> = {}): NotificationDto => ({ id, type: 'payment_approved', data: base, readAt: null, createdAt: '2026-10-03T10:00:00.000Z', ...over });

  beforeEach(() => {
    device.kv.clear();
    device.toast.mockClear();
    vi.resetModules();
  });

  async function freshStore(lang = 'en') {
    // The modules are loaded anew (a reload), so the language is set on the new copy.
    await (await import('@/i18n')).default.changeLanguage(lang);
    const { useBilling } = await import('./store');
    const { useSession } = await import('@/features/auth/session');
    vi.spyOn(useSession.getState(), 'refresh').mockResolvedValue(undefined as never);
    useBilling.setState({ refresh: vi.fn(async () => undefined) as never, notifications: [], unreadCount: 0 });
    return useBilling;
  }

  it('shows one clear message with the whole sentence and a longer stay, once; a reload does not show it again', async () => {
    const billing = await freshStore();
    await billing.getState().ingestNotifications([dto('n1')]);
    // The same unread notice comes again with the next sync: still one message.
    await billing.getState().ingestNotifications([dto('n1')]);
    expect(device.toast).toHaveBeenCalledTimes(1);
    const [msg, opts] = device.toast.mock.calls[0]!;
    expect(msg).toContain('Your renewal has started');
    expect(msg).toContain('paid on 2 September 2026');
    expect(msg).toContain('because your credits ran out');
    expect(opts).toMatchObject({ tone: 'ok', duration: LONG_NOTICE_MS });

    // "Reload": a new copy of the app reads what this device remembers.
    device.toast.mockClear();
    const again = await freshStore();
    await again.getState().ingestNotifications([dto('n1')]);
    expect(device.toast).not.toHaveBeenCalled();
    // A different notice is still shown.
    await again.getState().ingestNotifications([dto('n2')]);
    expect(device.toast).toHaveBeenCalledTimes(1);
  });

  it('is worded in Arabic when the app is in Arabic', async () => {
    const billing = await freshStore('ar');
    await billing.getState().ingestNotifications([dto('n3')]);
    expect(device.toast.mock.calls[0]![0]).toContain('بدأ تجديد باقتك');
  });

  it('an ordinary approval keeps the normal short pop-up and its own wording', async () => {
    const billing = await freshStore();
    await billing.getState().ingestNotifications([dto('n4', { data: { kind: 'plan', name: base.name, endsAt: base.endsAt, scheduled: false, renewedEarly: false } })]);
    const [msg, opts] = device.toast.mock.calls[0]!;
    expect(msg).not.toContain('Your renewal has started');
    expect(msg).toContain('Your Monthly plan is active until');
    expect(opts.duration).toBeUndefined();
  });
});
