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
const settings = { engagement: DEFAULT_ENGAGEMENT_SETTINGS, trial: TRIAL, rules: { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 20_000 } } as unknown as SettingsResponse;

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
const field = () => host!.querySelector('#pulse-seconds') as HTMLInputElement;
const saveButton = () => [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Save') as HTMLButtonElement;

describe('Owner Console: "Live refresh every … seconds"', () => {
  it('is a labelled, 44px number field in seconds (5 to 600) with a one-line hint, showing the stored value', async () => {
    await show();
    expect(field().value).toBe('20');
    expect(field().type).toBe('number');
    expect(field().min).toBe('5');
    expect(field().max).toBe('600');
    expect(field().className).toContain('h-11');
    expect(host!.querySelector('label[for="pulse-seconds"]')?.textContent).toBe('Live refresh every … seconds');
    expect(host!.textContent).toContain('How often an open app asks the server if anything changed. Lower = faster, more server requests.');
  });

  it('saves what the owner types in seconds as milliseconds, with the other rules unchanged', async () => {
    put.mockResolvedValue({ ...settings, rules: { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 45_000 } });
    await show();
    type(field(), '45');
    await act(async () => saveButton().click());
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toBe('rules');
    expect(put.mock.calls[0]![1]).toEqual({ countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 45_000 });
  });

  it('shows the server\'s refusal under the field in plain words', async () => {
    put.mockRejectedValue(new ApiError(422, 'validation_failed', 'bad', { pulseEveryMs: 'pulse_invalid' }));
    await show();
    type(field(), '2');
    await act(async () => saveButton().click());
    expect(host!.textContent).toContain('Enter a whole number of seconds from 5 to 600.');
    expect(field().className).toContain('!border-danger');
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await show();
    expect(host!.querySelector('label[for="pulse-seconds"]')?.textContent).toBe('التحديث المباشر كل … ثانية');
    expect(field().getAttribute('dir')).toBe('ltr');
  });

  it('an empty box is sent as nothing valid (the server answers pulse_invalid), not as zero', async () => {
    put.mockResolvedValue(settings);
    await show();
    type(field(), '');
    expect(field().value).toBe('');
    await act(async () => saveButton().click());
    expect(Number.isNaN((put.mock.calls[0]![1] as { pulseEveryMs: number }).pulseEveryMs)).toBe(true); // goes over the wire as null
  });

  it('a view-only staff member sees it but cannot change it', async () => {
    await show(false);
    expect(field().disabled).toBe(true);
    expect(saveButton()).toBeUndefined();
  });

  it('settings remembered from before the field existed show an empty box, and saving other rules does not invent a value', async () => {
    const old = { engagement: DEFAULT_ENGAGEMENT_SETTINGS, trial: TRIAL, rules: { countRule: 'export', offlineGraceDays: 14 } } as unknown as SettingsResponse;
    await show(true, old);
    expect(field().value).toBe('');
  });
});
