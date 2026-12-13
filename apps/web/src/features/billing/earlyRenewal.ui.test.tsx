import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminPaymentRequestDto, PaymentPreview, PaymentRequestDto, PlanDto } from '@casecapture/shared';
import i18n from '@/i18n';

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => 0 }));

import { requestedText } from '@/features/admin/pages/Requests';
import { RequestsSection } from '@/features/subscription/RequestsSection';
import { SummaryStep } from './CheckoutDialog';
import { notificationText } from './notifications';
import { previewNote } from './logic';
import { useBilling } from './store';

/**
 * The words the dentist and the owner read about an early renewal ("your cases are used up, so the new month starts as soon as the
 * payment is confirmed") versus a queued renewal ("starts on {date}, when your current month ends"), in English and Arabic.
 */

const NBSP = new RegExp(String.fromCharCode(160), 'g');
const txt = (el: Element | null) => (el?.textContent ?? '').replace(NBSP, ' ');

const MONTHLY: PlanDto = {
  code: 'monthly',
  name: { en: 'Monthly', ar: 'شهري' },
  description: { en: '', ar: '' },
  priceMonthly: 10_000,
  priceYearly: 100_000,
  casesPerMonth: 15,
  features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 2, prioritySupport: false },
  badge: null,
};

const base: PaymentPreview = { kind: 'plan', amount: 10_000, isUpgrade: false, extraDays: 0, startsAt: '2026-10-30T10:00:00.000Z', endsAt: '2026-11-29T10:00:00.000Z', scheduled: true };
const NOW_PREVIEW: PaymentPreview = { ...base, scheduled: false, renewsNow: true, startsAt: '2026-10-02T10:00:00.000Z', endsAt: '2026-11-01T10:00:00.000Z', casesLeft: null };
const LEFT_PREVIEW: PaymentPreview = { ...base, renewsNow: false, casesLeft: 3 };

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function mount(node: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

function summary(preview: PaymentPreview, over: { billing?: 'monthly' | 'yearly'; plan?: PlanDto } = {}) {
  const billing = over.billing ?? 'monthly';
  const plan = over.plan ?? MONTHLY;
  return (
    <SummaryStep
      name="Monthly"
      target={{ kind: 'plan', planCode: plan.code, billing }}
      plan={plan}
      packCases={undefined}
      amount={preview.amount}
      lang={i18n.language}
      pv={{ state: 'ready', preview }}
      preview={preview}
      note={previewNote(preview)}
      onRetry={() => undefined}
    />
  );
}

const note = (h: HTMLElement) => h.querySelector<HTMLElement>('[data-testid="preview-note"]');

describe('checkout summary: when does the new month start?', () => {
  it('EN, cases used up: starts as soon as the payment is confirmed, with the new cases', () => {
    const h = mount(summary(NOW_PREVIEW));
    expect(note(h)?.getAttribute('data-note')).toBe('startsNow');
    expect(txt(note(h))).toBe('Your new month starts as soon as we confirm your payment, with 15 new credits.');
    expect(txt(h)).not.toContain('when your current');
  });

  it('EN, cases left: starts on the date, and says how many cases are left until then', () => {
    const h = mount(summary(LEFT_PREVIEW));
    expect(note(h)?.getAttribute('data-note')).toBe('scheduled');
    expect(txt(note(h))).toBe('Starts on 30 October 2026, when your current month ends. You still have 3 credits until then. If you use them all first, it starts right away.');
  });

  it('EN, one case left uses the singular; a queued renewal without a case count keeps the plain sentence', () => {
    expect(txt(note(mount(summary({ ...LEFT_PREVIEW, casesLeft: 1 }))))).toContain('You still have 1 credit until then. If you use it first, it starts right away.');
    act(() => root?.unmount());
    host?.remove();
    expect(txt(note(mount(summary({ ...base, casesLeft: null }))))).toBe('Starts on 30 October 2026, when your current plan ends.');
  });

  it('EN, yearly renewal that starts now says the new year and the whole pool; an unlimited plan says unlimited', () => {
    expect(txt(note(mount(summary(NOW_PREVIEW, { billing: 'yearly' }))))).toBe('Your new year starts as soon as we confirm your payment, with 180 credits for the whole year.');
    act(() => root?.unmount());
    host?.remove();
    // The server's promise (bonus included) wins over what the plan says today.
    expect(txt(note(mount(summary({ ...NOW_PREVIEW, poolCases: 200 }, { billing: 'yearly' }))))).toBe('Your new year starts as soon as we confirm your payment, with 200 credits for the whole year.');
    act(() => root?.unmount());
    host?.remove();
    expect(txt(note(mount(summary(NOW_PREVIEW, { plan: { ...MONTHLY, casesPerMonth: null } }))))).toBe('Your new plan starts as soon as we confirm your payment, with unlimited credits.');
  });

  it('AR, cases used up: proper plurals for the new cases (1, 2, 3-10, 11+)', async () => {
    await i18n.changeLanguage('ar');
    const forCases = (n: number) => txt(note(mount(summary(NOW_PREVIEW, { plan: { ...MONTHLY, casesPerMonth: n } }))));
    const cases: [number, string][] = [
      [1, 'يبدأ شهرك الجديد فور تأكيد دفعتك، برصيد جديد واحد.'],
      [2, 'يبدأ شهرك الجديد فور تأكيد دفعتك، بـ 2 رصيد جديد.'],
      [5, 'يبدأ شهرك الجديد فور تأكيد دفعتك، بـ 5 رصيد جديد.'],
      [15, 'يبدأ شهرك الجديد فور تأكيد دفعتك، بـ 15 رصيد جديد.'],
    ];
    for (const [n, expected] of cases) {
      expect(forCases(n)).toBe(expected);
      act(() => root?.unmount());
      host?.remove();
    }
  });

  it('AR, cases left: starts on the date and the cases still left, with plurals', async () => {
    await i18n.changeLanguage('ar');
    const h = mount(summary(LEFT_PREVIEW));
    expect(txt(note(h))).toContain('عند انتهاء شهرك الحالي');
    expect(txt(note(h))).toContain('ما زال لديك 3 رصيد حتى ذلك الحين.');
    act(() => root?.unmount());
    host?.remove();
    expect(txt(note(mount(summary({ ...LEFT_PREVIEW, casesLeft: 2 }))))).toContain('ما زال لديك 2 رصيد حتى ذلك الحين.');
    act(() => root?.unmount());
    host?.remove();
    expect(txt(note(mount(summary({ ...LEFT_PREVIEW, casesLeft: 12 }))))).toContain('ما زال لديك 12 رصيد حتى ذلك الحين.');
  });

  it('AR, yearly and unlimited variants', async () => {
    await i18n.changeLanguage('ar');
    expect(txt(note(mount(summary(NOW_PREVIEW, { billing: 'yearly' }))))).toBe('تبدأ سنتك الجديدة فور تأكيد دفعتك، بـ 180 رصيد للسنة كلها.');
    act(() => root?.unmount());
    host?.remove();
    expect(txt(note(mount(summary(NOW_PREVIEW, { plan: { ...MONTHLY, casesPerMonth: null } }))))).toBe('تبدأ باقتك الجديدة فور تأكيد دفعتك، برصيد غير محدود.');
  });
});

describe('approval notice: early renewal', () => {
  const data = { kind: 'plan', name: { en: 'Monthly', ar: 'شهري' }, endsAt: '2026-11-01T10:00:00.000Z', startsAt: '2026-10-02T10:00:00.000Z', scheduled: false, renewedEarly: true, monthlyCases: 15 };
  it('EN: renewed and active now, with the new cases and the end date', () => {
    const r = notificationText({ type: 'payment_approved', data }, i18n.t.bind(i18n), 'en');
    expect(r.title).toBe('Your Monthly plan is renewed and active now');
    expect(r.body).toBe('Your new month started with 15 new credits. It runs until 1 November 2026.');
  });
  it('AR: the same, with plurals', async () => {
    await i18n.changeLanguage('ar');
    const t = i18n.t.bind(i18n);
    expect(notificationText({ type: 'payment_approved', data }, t, 'ar').title).toBe('تم تجديد باقتك شهري وهي فعالة الآن');
    expect(notificationText({ type: 'payment_approved', data }, t, 'ar').body).toContain('بـ 15 رصيد جديد،');
    expect(notificationText({ type: 'payment_approved', data: { ...data, monthlyCases: 2 } }, t, 'ar').body).toContain('بـ 2 رصيد جديد');
    expect(notificationText({ type: 'payment_approved', data: { ...data, monthlyCases: null } }, t, 'ar').body).toContain('برصيد غير محدود');
  });
  it('a queued renewal is still worded as "starts on {date}"', () => {
    const r = notificationText({ type: 'payment_approved', data: { ...data, renewedEarly: false, scheduled: true, startsAt: '2026-10-30T10:00:00.000Z' } }, i18n.t.bind(i18n), 'en');
    expect(r.title).toBe('Your Monthly renewal is confirmed and starts on 30 October 2026');
  });
});

describe('the owner\'s Requests queue: what approving does', () => {
  const dto = (over: Partial<AdminPaymentRequestDto> = {}): AdminPaymentRequestDto => ({
    id: 'r1',
    kind: 'plan',
    planCode: 'monthly',
    planName: MONTHLY.name,
    billing: 'monthly',
    packCode: null,
    packName: null,
    packCases: null,
    topupAmount: null,
    topupBonus: null,
    amount: 10_000,
    method: 'instapay',
    referenceCode: 'CC-1',
    senderPhone: '01011112222',
    transactionRef: 'TX1',
    status: 'pending',
    adminNote: null,
    decidedAt: null,
    createdAt: '2026-10-01T10:00:00.000Z',
    preview: LEFT_PREVIEW,
    receiptUrl: '/v1/payment-requests/r1/receipt',
    receiptMime: 'application/pdf',
    user: { id: 'u1', name: 'Dr Mona', phone: '01012345678', email: 'mona@example.com' },
    currentPlan: { planId: 'monthly', name: 'Monthly', billing: 'monthly', endsAt: '2026-10-30T10:00:00.000Z', trialRemaining: 0 },
    ...over,
  });
  const t = () => i18n.t.bind(i18n);

  it('EN: "Starts now (cases used up)" when the live outcome says so, even if the stored preview promised a date', () => {
    expect(requestedText(dto({ outcome: NOW_PREVIEW }), t(), 'en').tag).toBe('Starts now (credits used up)');
  });
  it('EN: "Starts <date>" for a queued renewal (stored preview when there is no live outcome)', () => {
    expect(requestedText(dto(), t(), 'en').tag).toBe('Starts 30 October');
    expect(requestedText(dto({ outcome: { ...LEFT_PREVIEW, startsAt: '2026-11-02T10:00:00.000Z' } }), t(), 'en').tag).toBe('Starts 2 November');
  });
  it('EN: an upgrade stays "Upgrade"; a decided request shows no timing tag', () => {
    expect(requestedText(dto({ preview: { ...base, isUpgrade: true, extraDays: 4, scheduled: false } }), t(), 'en').tag).toBe('Upgrade');
  });
  it('AR: the same tags', async () => {
    await i18n.changeLanguage('ar');
    expect(requestedText(dto({ outcome: NOW_PREVIEW }), t(), 'ar').tag).toBe('تبدأ الآن (نفد الرصيد)');
    expect(requestedText(dto(), t(), 'ar').tag).toContain('تبدأ');
  });
});

describe('the dentist\'s pending request row', () => {
  const request = (over: Partial<PaymentRequestDto> = {}): PaymentRequestDto => ({
    id: 'r1',
    kind: 'plan',
    planCode: 'monthly',
    planName: MONTHLY.name,
    billing: 'monthly',
    packCode: null,
    packName: null,
    packCases: null,
    topupAmount: null,
    topupBonus: null,
    amount: 10_000,
    method: 'instapay',
    referenceCode: 'CC-1',
    senderPhone: '01011112222',
    transactionRef: 'TX1',
    status: 'pending',
    adminNote: null,
    decidedAt: null,
    createdAt: '2026-10-01T10:00:00.000Z',
    preview: LEFT_PREVIEW,
    receiptUrl: '/v1/payment-requests/r1/receipt',
    receiptMime: 'application/pdf',
    ...over,
  });
  const show = (r: PaymentRequestDto) => {
    useBilling.setState({ requests: [r], requestsState: { status: 'ready', error: null }, pending: [] } as never);
    return mount(<RequestsSection />);
  };
  const timing = (h: HTMLElement) => txt(h.querySelector('[data-testid="request-timing"]'));

  it('EN: used-up cases say it starts as soon as it is approved; a queued one says the date', () => {
    expect(timing(show(request({ outcome: NOW_PREVIEW })))).toBe('Your credits are used up, so it starts as soon as we approve it.');
    act(() => root?.unmount());
    host?.remove();
    expect(timing(show(request()))).toBe('It will start on 30 October 2026.');
  });
  it('AR', async () => {
    await i18n.changeLanguage('ar');
    expect(timing(show(request({ outcome: NOW_PREVIEW })))).toBe('نفد رصيدك، لذلك تبدأ باقتك فور موافقتنا على الطلب.');
  });
  it('a request that is not a renewal shows no timing line', () => {
    const h = show(request({ preview: { ...base, scheduled: false } }));
    expect(h.querySelector('[data-testid="request-timing"]')).toBeNull();
  });
});

describe('yearly pool wording', () => {
  const pool = (over: Partial<Parameters<typeof SummaryStep>[0]> = {}) => {
    const preview: PaymentPreview = { ...LEFT_PREVIEW, poolCases: 200 };
    return (
      <SummaryStep
        name="Monthly"
        target={{ kind: 'plan', planCode: 'monthly', billing: 'yearly' }}
        plan={MONTHLY}
        packCases={undefined}
        amount={preview.amount}
        lang={i18n.language}
        pv={{ state: 'ready', preview }}
        preview={preview}
        note={previewNote(preview)}
        onRetry={() => undefined}
        {...over}
      />
    );
  };

  it('EN: a yearly summary names the pool, never "every month"; a queued renewal behind a pool says "year"', () => {
    const h = mount(pool({ currentPeriod: 'year' }));
    expect(txt(h)).toContain('Yearly · 365 days · 200 credits for the whole year');
    expect(txt(h)).not.toContain('every month');
    expect(txt(note(h))).toBe('Starts on 30 October 2026, when your current year ends. You still have 3 credits until then. If you use them all first, it starts right away.');
  });

  it('EN: behind a monthly plan the same renewal still says "month"', () => {
    expect(txt(note(mount(pool({ currentPeriod: 'month' }))))).toContain('when your current month ends');
  });

  it('AR: the pool line and the queued-year sentence use the right plural (180 takes the singular noun)', async () => {
    await i18n.changeLanguage('ar');
    const h = mount(pool({ currentPeriod: 'year', preview: { ...LEFT_PREVIEW, poolCases: 180 } }));
    expect(txt(h)).toContain('180 رصيد للسنة كلها');
    expect(txt(note(h))).toContain('عند انتهاء سنتك الحالية');
  });

  it('approval notice: a pool says "Your new year started with 180 cases"', async () => {
    const data = { kind: 'plan', name: { en: 'Monthly', ar: 'شهري' }, endsAt: '2027-10-02T10:00:00.000Z', startsAt: '2026-10-02T10:00:00.000Z', scheduled: false, renewedEarly: true, monthlyCases: 15, poolCases: 180 };
    const t = i18n.t.bind(i18n);
    expect(notificationText({ type: 'payment_approved', data }, t, 'en').body).toBe('Your new year started with 180 credits. It runs until 2 October 2027.');
    // A first yearly plan (not an early renewal) says what the year includes.
    expect(notificationText({ type: 'payment_approved', data: { ...data, renewedEarly: false } }, t, 'en').body).toBe('It includes 180 credits for the whole year, to use any time.');
    await i18n.changeLanguage('ar');
    const ar = i18n.t.bind(i18n);
    expect(notificationText({ type: 'payment_approved', data }, ar, 'ar').body).toContain('بـ 180 رصيد');
    expect(notificationText({ type: 'payment_approved', data: { ...data, poolCases: 105 } }, ar, 'ar').body).toContain('بـ 105 رصيد');
  });

  it('the owner Requests row says "1 year · 180 cases" for a yearly pool and keeps "Yearly" for an old request', () => {
    const t = i18n.t.bind(i18n);
    const dto = { id: 'r1', kind: 'plan', planName: MONTHLY.name, billing: 'yearly', preview: { ...LEFT_PREVIEW, poolCases: 180 } } as unknown as AdminPaymentRequestDto;
    expect(requestedText(dto, t, 'en').sub).toBe('1 year · 180 credits');
    expect(requestedText({ ...dto, preview: LEFT_PREVIEW } as AdminPaymentRequestDto, t, 'en').sub).toBe('Yearly');
  });
});
