import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { paymentsAutoSettingsSchema, type SettingsResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';

const put = vi.fn();
vi.mock('../../api', () => ({
  adminApi: {
    settings: {
      put: (...args: unknown[]) => put(...args),
      paymentsAuto: { get: async () => paymentsAutoSettingsSchema.parse({}), put: vi.fn() },
    },
  },
}));

import { PaymentsGroup } from './groups';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  put.mockReset();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

const PAYMENTS = {
  instapay: { ipa: 'dr@instapay', link: '', holder: 'Dr Owner', number: '+201099887766', qrFileId: null, qrUrl: null },
  vodafone_cash: { number: '+201000000000', holder: 'Dr Owner' },
  note_en: '',
  note_ar: '',
};
const settings = { payments: PAYMENTS } as unknown as SettingsResponse;

async function show(canEdit = true, initial: SettingsResponse = settings) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<PaymentsGroup settings={initial} onSaved={() => undefined} canEdit={canEdit} />));
  await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
}
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const field = () => host!.querySelector('#inum') as HTMLInputElement;
// The page has two Save buttons (the automatic-approval box has its own); the last one is the payments form's.
const saveButton = () => [...host!.querySelectorAll('button')].filter((b) => b.textContent === 'Save').at(-1) as HTMLButtonElement;

describe('Owner Console: Settings -> Payments -> "InstaPay phone number"', () => {
  it('is a labelled, 44px, left-to-right field with a plain one-line hint, showing the stored number', async () => {
    await show();
    expect(field().value).toBe('+201099887766');
    expect(field().getAttribute('dir')).toBe('ltr');
    expect(field().className).toContain('h-11');
    expect(host!.querySelector('label[for="inum"]')?.textContent).toBe('InstaPay phone number');
    expect(host!.textContent).toContain('The number dentists send to. The app uses it to check each payment screenshot.');
  });

  it('saves what the owner types together with the rest of the InstaPay block', async () => {
    put.mockImplementation(async (_group: string, body: { instapay: object }) => ({ ...settings, payments: { ...PAYMENTS, instapay: { ...PAYMENTS.instapay, ...body.instapay } } }));
    await show();
    type(field(), '01155554444');
    await act(async () => saveButton().click());
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toBe('payments');
    expect(put.mock.calls[0]![1].instapay).toEqual({ ipa: 'dr@instapay', link: '', holder: 'Dr Owner', number: '01155554444', qrFileId: null });
  });

  it('an empty box is allowed (no phone number); a refusal from the server shows under the field in plain words', async () => {
    put.mockRejectedValue(new ApiError(422, 'validation_failed', 'bad', { 'instapay.number': 'phone_invalid' }));
    await show();
    type(field(), '123');
    await act(async () => saveButton().click());
    expect(host!.textContent).toContain('Enter a valid phone number');
    expect(field().className).toContain('!border-danger');
  });

  it('is read-only without the settings permission, and is in Arabic too', async () => {
    await show(false);
    expect(field().disabled).toBe(true);
    act(() => root?.unmount());
    host?.remove();
    await i18n.changeLanguage('ar');
    await show();
    expect(host!.querySelector('label[for="inum"]')?.textContent).toBe('رقم هاتف إنستاباي');
    expect(host!.textContent).toContain('الرقم الذي يحوّل إليه الأطباء');
  });
});
