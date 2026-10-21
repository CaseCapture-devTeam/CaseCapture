import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentPreview, PlansResponse, WalletResponse } from '@casecapture/shared';
import i18n from '@/i18n';

vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: async () => null, kvSet: async () => undefined } }));

import { ApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { billingApi } from './api';
import { CheckoutHost } from './CheckoutDialog';
import { openTopupCheckout, useCheckout } from './checkoutStore';
import { useBilling } from './store';
import { toFormData } from './logic';
import type { DentistAutoDecision, RechargeRequest } from './autoDecision';

/**
 * "Recharge without typing", the dentist's side: attach the screenshot -> Send -> "Checking your payment..." -> the result screens. Nothing is read on the device
 * any more (an AI service on the server reads it); the server's answer is replaced here, and what is checked is what the dentist sees and what goes up.
 */

const NBSP = new RegExp(String.fromCharCode(160), 'g');
const clean = (s: string | null | undefined) => (s ?? '').replace(NBSP, ' ');

const PAYMENT = { instapay: { ipa: 'dr@instapay', link: '', holder: 'Yousef Samy' }, vodafone_cash: { number: '01001420424', holder: 'Yousef Samy' }, note_en: '', note_ar: '' } as unknown as PlansResponse['payment'];
const PLANS = { plans: [], packs: [], payment: PAYMENT, currency: 'EGP', globalFeatures: {} } as unknown as PlansResponse;
const WALLET = { enabled: true, minTopup: 10_000, topupAmounts: [30_000], tiers: [], balance: 0, negative: false, casesLeft: 0, pricePerCase: 1000, level: null, currency: 'EGP', ledger: [] } as unknown as WalletResponse;
const PREVIEW = { kind: 'topup', amount: 30_000, isUpgrade: false, extraDays: 0, startsAt: '', endsAt: '', scheduled: false, renewsNow: false, poolCases: null, topup: { amount: 30_000, bonus: 0, total: 30_000 } } as unknown as PaymentPreview;

const decision = (approved: boolean, notice?: DentistAutoDecision['notice']): DentistAutoDecision => ({ approved, at: 1, ...(notice ? { notice } : {}) });
const requestOf = (auto: DentistAutoDecision | null): RechargeRequest => ({ id: 'r1', kind: 'topup', amount: 30_000, referenceCode: 'CC-1234', status: 'pending', auto }) as unknown as RechargeRequest;

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useCheckout.setState({ target: null });
  useAppConfig.setState({ config: { paymentsRead: true } as never });
  useBilling.setState({ plans: PLANS, plansState: { status: 'ready', error: null }, plansStale: false, subscription: null, wallet: WALLET });
  useSession.setState({ online: true, user: { phone: '01012345678' } as never });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  URL.createObjectURL = () => 'blob:shot';
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(billingApi, 'preview').mockResolvedValue(PREVIEW);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useCheckout.setState({ target: null });
  useAppConfig.setState({ config: null });
  vi.restoreAllMocks();
});

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
async function mountHost() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/']}>
        <CheckoutHost />
      </MemoryRouter>,
    ),
  );
  await flush();
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const text = () => clean(dialog()?.textContent);
const button = (label: string | RegExp) => [...dialog().querySelectorAll('button')].find((b) => (typeof label === 'string' ? clean(b.textContent) === label : label.test(clean(b.textContent)))) as HTMLButtonElement | undefined;
const click = (el: Element | undefined) => act(async () => void (el as HTMLElement).click());
const input = (id: string) => dialog().querySelector<HTMLInputElement>(`#${id}`);
const type = (el: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
async function attach(selector = 'input[data-shot-input]') {
  const file = dialog().querySelector<HTMLInputElement>(selector)!;
  Object.defineProperty(file, 'files', { value: [new File(['x'], 'shot.png', { type: 'image/png' })], configurable: true });
  await act(async () => void file.dispatchEvent(new Event('change', { bubbles: true })));
  await flush();
}
async function toScreenshotStep() {
  openTopupCheckout(30_000);
  await mountHost();
  await act(async () => void (await new Promise((r) => setTimeout(r, 450)))); // the top-up price is asked after the typing pauses
  await click(button('Continue to payment'));
  await click(button(/I’ve paid/));
}
async function pickShot(selector = 'input[data-shot-input]') {
  await attach(selector);
}

describe('the screenshot step: before a picture', () => {
  it('shows the per-app instructions, one big Attach button, the AI privacy line, and no typed fields', async () => {
    await toScreenshotStep();
    expect(text()).toContain('Pay EGP 300, then attach the screenshot');
    expect(text()).toContain('InstaPay: on the success screen open “More details”, then take a screenshot');
    expect(text()).toContain('Vodafone Cash: take a screenshot of the success screen, with the transaction number showing');
    expect(text()).toContain('A real screenshot, not a photo of the screen taken with another phone');
    expect(button('Attach the payment screenshot')).toBeDefined();
    expect(dialog().querySelector('[data-ai-privacy]')!.textContent).toContain('Your payment screenshot is read by an AI service to confirm it. It is never used for anything else.');
    expect(dialog().querySelector('input[data-shot-input]')!.getAttribute('accept')).toBe('image/*');
    expect(input('ck-ref')).toBeNull();
    expect(input('ck-phone')).toBeNull();
    expect(button('Send')!.disabled).toBe(true);
    // nothing about reading on the phone is left
    expect(text()).not.toMatch(/on your phone|Reading the picture/);
  });

  it('the privacy line is in Arabic too', async () => {
    await toScreenshotStep();
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(dialog().querySelector('[data-ai-privacy]')!.textContent).toContain('تُقرأ لقطة الدفع بخدمة ذكاء اصطناعي لتأكيدها، ولا تُستخدم لأي شيء آخر.');
  });
});

describe('the screenshot step: after a picture', () => {
  it('shows the sender phone from the account, a folded optional transaction id, and a Send that is ready', async () => {
    await toScreenshotStep();
    await pickShot();
    expect(text()).toContain('Your phone (from your account)');
    expect(input('ck-phone')!.value).toBe('01012345678');
    expect(input('ck-ref')).toBeNull();
    expect(button('Type the transaction id (optional)')).toBeDefined();
    expect(button('Send')!.disabled).toBe(false);
    expect(dialog().querySelector('[data-checking]')).toBeNull();
    // nothing is read on the device: no amount / receiver boxes, no ticks
    expect(input('ck-amount')).toBeNull();
    expect(input('ck-receiver')).toBeNull();
    await click(button('Type the transaction id (optional)'));
    expect(input('ck-ref')).not.toBeNull();
  });

  it('a PDF is not a screenshot: it is refused here (the server cannot read a PDF)', async () => {
    await toScreenshotStep();
    const file = dialog().querySelector<HTMLInputElement>('input[data-shot-input]')!;
    Object.defineProperty(file, 'files', { value: [new File(['x'], 'shot.pdf', { type: 'application/pdf' })], configurable: true });
    await act(async () => void file.dispatchEvent(new Event('change', { bubbles: true })));
    await flush();
    expect(text()).toContain('Attach a screenshot (a picture), not a PDF file.');
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    await click(button('Send'));
    await flush();
    expect(submit).not.toHaveBeenCalled();
  });

  it('removing the picture goes back to the Attach button', async () => {
    await toScreenshotStep();
    await pickShot();
    await click(dialog().querySelector<HTMLButtonElement>('button[aria-label="Remove"]')!);
    expect(button('Attach the payment screenshot')).toBeDefined();
    expect(input('ck-phone')).toBeNull();
  });
});

describe('sending', () => {
  it('sends the picture and the choices and nothing the device read: no read, and no transaction id when none was typed', async () => {
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    await toScreenshotStep();
    await pickShot();
    await click(button('Send'));
    await flush();
    expect(submit).toHaveBeenCalledTimes(1);
    const fields = submit.mock.calls[0]![0];
    expect(fields).toMatchObject({ kind: 'topup', topupAmount: 30_000, method: 'instapay', senderPhone: '+201012345678', transactionRef: '' });
    expect('read' in fields).toBe(false);
    const body = toFormData(fields, new Blob(['x']), 'shot.png');
    expect(body.has('read')).toBe(false);
    expect(body.has('transactionRef')).toBe(false);
    expect(body.get('receipt')).toBeInstanceOf(File);
  });

  it('a transaction id the dentist chose to type goes up', async () => {
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    await toScreenshotStep();
    await pickShot();
    await click(button('Type the transaction id (optional)'));
    await type(input('ck-ref')!, 'TX123456');
    await click(button('Send'));
    await flush();
    expect(submit.mock.calls[0]![0].transactionRef).toBe('TX123456');
    expect(toFormData(submit.mock.calls[0]![0], new Blob(['x']), 's.png').get('transactionRef')).toBe('TX123456');
  });

  it('a typed id that is not an id stops the send and opens the field with the error', async () => {
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    await toScreenshotStep();
    await pickShot();
    await click(button('Type the transaction id (optional)'));
    await type(input('ck-ref')!, 'bad!!id');
    await click(button('Send'));
    await flush();
    expect(submit).not.toHaveBeenCalled();
    expect(text()).toContain('Enter the transaction ID');
  });

  it('while the server checks (5-8 seconds): "Checking your payment…", busy, no second send, the window cannot be closed by accident', async () => {
    let answer!: (r: RechargeRequest) => void;
    const submit = vi.spyOn(billingApi, 'submit').mockImplementation(() => new Promise<RechargeRequest>((r) => (answer = r)));
    await toScreenshotStep();
    await pickShot();
    await click(button('Send'));
    await flush();
    expect(submit).toHaveBeenCalledTimes(1);
    const status = dialog().querySelector('[data-checking]')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(clean(status.textContent)).toContain('Checking your payment…');
    expect(dialog().querySelector('[aria-busy="true"]')).not.toBeNull();
    // the button says what is going on and cannot be pressed again
    const sendButton = button('Checking your payment…')!;
    expect(sendButton).toBeDefined();
    await click(sendButton);
    expect(submit).toHaveBeenCalledTimes(1);
    // the picture and the fields are locked
    expect(input('ck-phone')!.disabled).toBe(true);
    expect(button('Back')!.disabled).toBe(true);
    // Escape does not close it
    await act(async () => void dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await flush();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    // the answer arrives
    await act(async () => answer(requestOf(decision(false, 'being_checked'))));
    await flush();
    expect(text()).toContain('Received · being checked');
    expect(dialog().querySelector('[data-checking]')).toBeNull();
  });

  it('a retry after a failure keeps the same request id (the server drops duplicates)', async () => {
    const submit = vi.spyOn(billingApi, 'submit').mockRejectedValueOnce(new ApiError(500, 'server_error', 'x', {})).mockResolvedValue(requestOf(null));
    await toScreenshotStep();
    await pickShot();
    await click(button('Send'));
    await flush();
    expect(text()).toContain('We couldn’t send your request. Please try again.');
    await click(button('Send'));
    await flush();
    expect(submit.mock.calls[1]![0].clientRequestId).toBe(submit.mock.calls[0]![0].clientRequestId);
  });
});

describe('the result screens', () => {
  async function sendWith(auto: DentistAutoDecision | null, method: 'instapay' | 'vodafone' = 'instapay') {
    vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(auto));
    openTopupCheckout(30_000);
    await mountHost();
    await act(async () => void (await new Promise((r) => setTimeout(r, 450))));
    await click(button('Continue to payment'));
    if (method === 'vodafone') await click(dialog().querySelector<HTMLElement>('[role="tab"]:last-child')!);
    await click(button(/I’ve paid/));
    await pickShot();
    await click(button('Send'));
    await flush();
  }

  it('approved: "Approved · EGP 300 added", green', async () => {
    await sendWith(decision(true));
    const box = dialog().querySelector('[data-outcome="approved"]')!;
    expect(clean(box.textContent)).toContain('Approved · EGP 300 added');
    expect(clean(box.textContent)).toContain('Your credits are ready. Reference CC-1234.');
    expect(box.className).toContain('bg-ok-soft');
  });

  it('not approved: "Received · being checked" in the system voice (no person is named), amber, and no extra line for being_checked', async () => {
    await sendWith(decision(false, 'being_checked'));
    const box = dialog().querySelector('[data-outcome="received"]')!;
    expect(clean(box.textContent)).toContain('Received · being checked');
    expect(clean(box.textContent)).toContain('We will confirm it shortly. You will get a notification.');
    expect(clean(box.textContent)).not.toMatch(/Dr |Yousef/);
    expect(box.className).toContain('bg-warn-soft');
    expect(box.hasAttribute('data-notice')).toBe(true);
    expect(clean(box.textContent)).not.toMatch(/screenshot is from|does not look like|did not complete|different from this recharge/);
    expect(button('Choose the payment method')).toBeUndefined();
  });

  it('no decision at all (a request the checks did not run for): the same "received" screen', async () => {
    await sendWith(null);
    expect(text()).toContain('Received · being checked');
  });

  it('method_mismatch: names the other app and the chosen one, and a button goes back to the payment method keeping the picture', async () => {
    await sendWith(decision(false, 'method_mismatch'));
    expect(text()).toContain('This screenshot is from Vodafone Cash, but you chose InstaPay. Choose the right payment method and send it again.');
    const submit = vi.mocked(billingApi.submit);
    const first = submit.mock.calls[0]![0].clientRequestId;
    await click(button('Choose the payment method'));
    // back at the payment step
    expect(text()).toContain('Send exactly');
    await click(dialog().querySelector<HTMLElement>('[role="tab"]:last-child')!);
    await click(button(/I’ve paid/));
    // the picture is still there: Send is ready without attaching again
    expect(dialog().querySelector('input[data-shot-input]')).not.toBeNull();
    expect(button('Send')!.disabled).toBe(false);
    submit.mockResolvedValue(requestOf(decision(true)));
    await click(button('Send'));
    await flush();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]![0].method).toBe('vodafone_cash');
    // a new choice is a new request
    expect(submit.mock.calls[1]![0].clientRequestId).not.toBe(first);
    expect(dialog().querySelector('[data-outcome="approved"]')).not.toBeNull();
  });

  it.each([
    ['not_a_receipt', 'This does not look like a payment confirmation. Attach the screenshot of the successful transfer.'],
    ['not_successful', 'The screenshot shows a payment that did not complete.'],
    ['amount_differs', 'The amount in the screenshot is different from this recharge. We will check it.'],
  ] as const)('%s: one plain line, and no method button', async (notice, line) => {
    await sendWith(decision(false, notice));
    expect(text()).toContain('Received · being checked');
    expect(text()).toContain(line);
    expect(button('Choose the payment method')).toBeUndefined();
  });

  it('shows ONE line only, whatever the notice', async () => {
    await sendWith(decision(false, 'amount_differs'));
    const lines = [...dialog().querySelectorAll('[data-outcome="received"] p')].map((p) => clean(p.textContent));
    expect(lines.filter((l) => /different from this recharge|did not complete|does not look like|screenshot is from/.test(l))).toHaveLength(1);
  });

  it('is in Arabic too: the result, the notices and the checking line', async () => {
    let answer!: (r: RechargeRequest) => void;
    vi.spyOn(billingApi, 'submit').mockImplementation(() => new Promise<RechargeRequest>((r) => (answer = r)));
    await toScreenshotStep();
    await pickShot();
    await click(button('Send'));
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(clean(dialog().querySelector('[data-checking]')!.textContent)).toContain('جارٍ التحقق من دفعتك…');
    await act(async () => answer(requestOf(decision(false, 'method_mismatch'))));
    await flush();
    expect(text()).toContain('تم الاستلام · قيد المراجعة');
    expect(text()).toContain('هذه اللقطة من فودافون كاش بينما اخترت إنستاباي. اختر وسيلة الدفع الصحيحة ثم أرسلها مرة أخرى.');
    expect(button('اختر وسيلة الدفع')).toBeDefined();
  });

  it('approved, in Arabic', async () => {
    vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(decision(true)));
    await toScreenshotStep();
    await pickShot();
    await click(button('Send'));
    await act(async () => void (await i18n.changeLanguage('ar')));
    await flush();
    expect(text()).toContain('تمت الموافقة');
    expect(text()).toContain('رصيدك جاهز.');
  });
});

describe('when reading is not available (the owner switched it off, or no reader), the classic typed flow shows', () => {
  async function toReceiptStep() {
    openTopupCheckout(30_000);
    await mountHost();
    await act(async () => void (await new Promise((r) => setTimeout(r, 450))));
    await click(button('Continue to payment'));
    await click(button(/I’ve paid — add receipt/));
  }

  it.each([[{ paymentsRead: false }], [{}], [null]])('paymentsRead = %j: the transaction id is required, and the old receipt step is shown', async (config) => {
    useAppConfig.setState({ config: config as never });
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    await toReceiptStep();
    expect(button('Attach the payment screenshot')).toBeUndefined();
    expect(dialog().querySelector('[data-ai-privacy]')).toBeNull();
    const file = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(file, 'files', { value: [new File(['x'], 'r.png', { type: 'image/png' })], configurable: true });
    await act(async () => void file.dispatchEvent(new Event('change', { bubbles: true })));
    await click(button('Send request'));
    await flush();
    expect(submit).not.toHaveBeenCalled(); // the id is required
    await type(input('ck-ref')!, 'TX123456');
    await click(button('Send request'));
    await flush();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0].transactionRef).toBe('TX123456');
    expect('read' in submit.mock.calls[0]![0]).toBe(false);
    expect(text()).toContain('Request sent');
  });
});

describe('what is sent as a form', () => {
  it('never carries a `read` field, and leaves an empty transaction id out', () => {
    const fd = toFormData({ kind: 'pack', packCode: 'p', method: 'instapay', senderPhone: '0101', transactionRef: '', clientRequestId: 'c' }, new Blob(['x']), 'r.png');
    expect(fd.has('read')).toBe(false);
    expect(fd.has('transactionRef')).toBe(false);
    const typed = toFormData({ kind: 'pack', packCode: 'p', method: 'instapay', senderPhone: '0101', transactionRef: ' TX9 ', clientRequestId: 'c' }, new Blob(['x']), 'r.png');
    expect(typed.get('transactionRef')).toBe('TX9');
  });
});

describe('the payment instructions: the InstaPay phone number', () => {
  const withInstapay = (instapay: object) => useBilling.setState({ plans: { ...PLANS, payment: { ...PAYMENT, instapay: { ...(PAYMENT as { instapay: object }).instapay, ...instapay } } } as PlansResponse });
  const toPayStep = async () => {
    openTopupCheckout(30_000);
    await mountHost();
    await act(async () => void (await new Promise((r) => setTimeout(r, 450))));
    await click(button('Continue to payment'));
  };

  it('shows the number with a Copy button next to the address, only when the owner set it', async () => {
    withInstapay({ number: '+201099887766' });
    await toPayStep();
    expect(text()).toContain('InstaPay phone number');
    expect(text()).toContain('+201099887766');
    expect(dialog().querySelector('button[aria-label="Copy: InstaPay phone number"]')).not.toBeNull();
    // the address is still there, with its own Copy
    expect(dialog().querySelector('button[aria-label="Copy: InstaPay address"]')).not.toBeNull();
  });

  it('shows nothing extra when no number is set', async () => {
    withInstapay({ number: '' });
    await toPayStep();
    expect(text()).not.toContain('InstaPay phone number');
    expect(dialog().querySelector('button[aria-label="Copy: InstaPay phone number"]')).toBeNull();
  });

  it('a phone number alone is enough to pay with InstaPay (no "not available" warning), and the label is in Arabic too', async () => {
    withInstapay({ ipa: '', link: '', number: '+201099887766' });
    await toPayStep();
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(text()).toContain('رقم هاتف إنستاباي');
    expect(text()).toContain('+201099887766');
    expect(text()).not.toContain(i18n.t('checkout.methodUnavailable'));
  });

  it('without address, link or number the method is still "not set up yet"', async () => {
    withInstapay({ ipa: '', link: '', number: '' });
    await toPayStep();
    expect(text()).toContain('This payment method isn’t set up yet.');
  });
});
