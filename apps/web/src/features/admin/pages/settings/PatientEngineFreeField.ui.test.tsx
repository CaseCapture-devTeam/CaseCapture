import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, type SettingsResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';

const put = vi.fn();
vi.mock('../../api', () => ({ adminApi: { settings: { put: (...args: unknown[]) => put(...args) } } }));

import { TrialGroup } from './groups';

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
  root = null;
  host = null;
});

const TRIAL = { cases: 1, features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true } };
const RULES = { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 20_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3 };
const settings = { engagement: DEFAULT_ENGAGEMENT_SETTINGS, trial: TRIAL, rules: RULES } as unknown as SettingsResponse;

async function show(canEdit = true, initial: SettingsResponse = settings) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<TrialGroup settings={initial} onSaved={() => undefined} canEdit={canEdit} />));
}
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const field = () => host!.querySelector('#patient-engine-free') as HTMLInputElement;
const saveButton = () => [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Save') as HTMLButtonElement;

describe('Owner Console: "Free cases for the patient engine (without Pro)"', () => {
  it('is a labelled, 44px number field from 0 to 20 with the help line, showing the stored value (next to the live-pages limit)', async () => {
    await show();
    expect(field().value).toBe('3');
    expect(field().type).toBe('number');
    expect(field().min).toBe('0');
    expect(field().max).toBe('20');
    expect(field().className).toContain('h-11');
    expect(host!.querySelector('label[for="patient-engine-free"]')?.textContent).toBe('Free cases for the patient engine (without Pro)');
    expect(host!.textContent).toContain("A dentist without Pro (free trial, wallet or Basic) can use reminders, check-ins, patient phone notifications, review buttons, the full feedback details and the portfolio rating on this many cases (patient pages) in total; after that those are Pro only.");
    expect(host!.querySelector('#patient-page-free')).not.toBeNull();
  });

  it('saves what the owner types (0 is allowed), with the other rules unchanged', async () => {
    put.mockResolvedValue({ ...settings, rules: { ...RULES, patientEngineFree: 0 } });
    await show();
    type(field(), '0');
    await act(async () => saveButton().click());
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toBe('rules');
    expect(put.mock.calls[0]![1]).toEqual({ countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 20_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 0 });
    expect((put.mock.calls[0]![1] as { patientEngineFree: number }).patientEngineFree).toBe(0);
  });

  it("shows the server's refusal under the field in plain words, in both languages", async () => {
    put.mockRejectedValue(new ApiError(422, 'validation_failed', 'bad', { patientEngineFree: 'patient_engine_free_invalid' }));
    await show();
    type(field(), '21');
    await act(async () => saveButton().click());
    expect(host!.textContent).toContain('Enter a whole number from 0 to 20.');
    expect(field().className).toContain('!border-danger');
    await act(async () => root!.unmount());
    host!.remove();
    await i18n.changeLanguage('ar');
    await show();
    expect(host!.querySelector('label[for="patient-engine-free"]')?.textContent).toBe('حالات مجانية لمحرّك المرضى (بدون برو)');
    expect(field().getAttribute('dir')).toBe('ltr');
    type(field(), '99');
    const save = [...host!.querySelectorAll('button')].find((b) => b.type === 'submit' || /حفظ/.test(b.textContent ?? '')) as HTMLButtonElement;
    await act(async () => save.click());
    expect(host!.textContent).toContain('أدخل عددًا صحيحًا بين 0 و20.');
  });

  it('an empty box is sent as nothing valid, not as zero', async () => {
    put.mockResolvedValue(settings);
    await show();
    type(field(), '');
    expect(field().value).toBe('');
    await act(async () => saveButton().click());
    expect(Number.isNaN((put.mock.calls[0]![1] as { patientEngineFree: number }).patientEngineFree)).toBe(true);
  });

  it('a view-only staff member sees it but cannot change it', async () => {
    await show(false);
    expect(field().disabled).toBe(true);
    expect(saveButton()).toBeUndefined();
  });

  it('settings remembered from before the field existed show an empty box, and saving other rules does not invent a value', async () => {
    const old = { engagement: DEFAULT_ENGAGEMENT_SETTINGS, trial: TRIAL, rules: { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 20_000, patientPagesMax: 50 } } as unknown as SettingsResponse;
    put.mockResolvedValue(old);
    await show(true, old);
    expect(field().value).toBe('');
    type(host!.querySelector('#grace') as HTMLInputElement, '10');
    await act(async () => saveButton().click());
    expect(put.mock.calls[0]![1]).toEqual({ countRule: 'export', offlineGraceDays: 10, pulseEveryMs: 20_000, patientPagesMax: 50 });
  });
});
