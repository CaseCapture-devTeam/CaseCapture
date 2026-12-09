import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, type SettingsResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const put = vi.fn();
vi.mock('../../api', () => ({ adminApi: { settings: { put: (...args: unknown[]) => put(...args) } } }));

import { EngagementGroup, TrialGroup } from './groups';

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
const settings = { engagement: DEFAULT_ENGAGEMENT_SETTINGS, trial: TRIAL, rules: { countRule: 'export', offlineGraceDays: 14 } } as unknown as SettingsResponse;

async function show(canEdit = true, initial: SettingsResponse = settings, withTrialScreen = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  // The Plans page and the Settings page each keep the server's latest copy and pass it down: this does the same.
  function Page() {
    const [s, setS] = useState(initial);
    return (
      <>
        <EngagementGroup settings={s} onSaved={setS} canEdit={canEdit} />
        {withTrialScreen && <TrialGroup settings={s} onSaved={setS} canEdit={canEdit} />}
      </>
    );
  }
  await act(async () => root!.render(<Page />));
}

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const saveButton = () => [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Save') as HTMLButtonElement;
const radios = () => [...host!.querySelectorAll('input[type="radio"][name="ref-trigger"]')] as HTMLInputElement[];

describe('Owner Console: Gifts & invites form', () => {
  it('has a labelled, 44px "rewarded invites per month" field with the default of 10', async () => {
    await show();
    const cap = host!.querySelector('#ref-cap') as HTMLInputElement;
    expect(cap.value).toBe('10');
    expect(cap.className).toContain('h-11');
    expect(cap.min).toBe('0');
    expect(cap.max).toBe('1000');
    expect(host!.querySelector('label[for="ref-cap"]')?.textContent).toBe('Rewarded colleagues per month, per dentist — invites and shared cases (0 = no limit)');
    expect(host!.textContent).toContain('Paid as credits at the price per case on the day of the first export.');
  });

  it('puts the free-trial size at the top, labelled, 44px, with the current value', async () => {
    await show();
    const trial = host!.querySelector('#gift-trial-cases') as HTMLInputElement;
    expect(trial.value).toBe('1');
    expect(trial.className).toContain('h-11');
    expect(host!.querySelector('label[for="gift-trial-cases"]')?.textContent).toBe('Free trial cases for new accounts');
    // It comes before every other field of the form.
    const fields = [...host!.querySelectorAll('input')];
    expect(fields[0]).toBe(trial);
  });

  it('shows the three reward moments as a radio group with a one-line explanation each; first export is selected by default', async () => {
    await show();
    expect(radios().map((r) => r.value)).toEqual(['register', 'first_export', 'first_payment']);
    expect(radios().map((r) => r.checked)).toEqual([false, true, false]);
    expect(host!.querySelector('[role="radiogroup"]')).not.toBeNull();
    for (const r of radios()) {
      const label = host!.querySelector(`label[for="${r.id}"]`)!;
      expect(label.textContent!.length).toBeGreaterThan(30); // a title and its explanation
      expect(label.className).toContain('min-h-11');
    }
    expect(host!.textContent).toContain('When the invited dentist signs up');
    expect(host!.textContent).toContain('When they export their first case');
    expect(host!.textContent).toContain('When their first payment is approved');
  });

  it('warns on the sign-up option only: "Easiest to abuse: one person can open many accounts."', async () => {
    await show();
    const warning = 'Easiest to abuse: one person can open many accounts.';
    expect(host!.textContent).toContain(warning);
    expect(host!.querySelector(`label[for="ref-trigger-register"]`)!.textContent).toContain(warning);
    expect(host!.querySelector(`label[for="ref-trigger-first_export"]`)!.textContent).not.toContain('abuse');
    expect(host!.querySelector(`label[for="ref-trigger-first_payment"]`)!.textContent).not.toContain('abuse');
  });

  it('saves the chosen trigger with the rest of the invite settings, and changes the note under the numbers', async () => {
    put.mockResolvedValue({ ...settings, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, trigger: 'first_payment' } } });
    await show();
    act(() => radios()[2]!.click());
    expect(radios().map((r) => r.checked)).toEqual([false, false, true]);
    expect(host!.textContent).toContain('on the day the first payment is approved');
    await act(async () => saveButton().click());
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toBe('engagement');
    expect((put.mock.calls[0]![1] as { referrals: unknown }).referrals).toEqual({ enabled: true, inviterCredits: 2, inviteeCredits: 0, monthlyCap: 10, trigger: 'first_payment', shareCredits: 1 });
  });

  it('shows the share reward field (1 by default) with its help, and saves the number the owner types (0 = off)', async () => {
    put.mockResolvedValue({ ...settings, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, shareCredits: 0 } } });
    await show();
    const field = host!.querySelector('#ref-sharer') as HTMLInputElement;
    expect(field.value).toBe('1');
    expect(host!.querySelector('label[for="ref-sharer"]')!.textContent).toContain('Free cases for the dentist who shared a case');
    expect(host!.textContent).toContain('only the invite pays');
    type(field, '0');
    await act(async () => saveButton().click());
    expect(put).toHaveBeenCalledTimes(1);
    expect((put.mock.calls[0]![1] as { referrals: { shareCredits: number } }).referrals.shareCredits).toBe(0);
  });

  it('saves the cap the owner types (0 = no limit) and leaves the trial group alone when its number did not change', async () => {
    put.mockResolvedValue({ ...settings, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, monthlyCap: 0 } } });
    await show();
    type(host!.querySelector('#ref-cap') as HTMLInputElement, '0');
    await act(async () => saveButton().click());
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toBe('engagement');
    expect((put.mock.calls[0]![1] as { referrals: unknown }).referrals).toEqual({ enabled: true, inviterCredits: 2, inviteeCredits: 0, monthlyCap: 0, trigger: 'first_export', shareCredits: 1 });
  });

  it('writes the trial size through the existing trial group (keeping its features), and Settings > Trial then shows the same number', async () => {
    const after = { ...settings, trial: { ...TRIAL, cases: 3 } } as SettingsResponse;
    put.mockResolvedValue(after);
    await show(true, settings, true);
    expect((host!.querySelector('#trial-cases') as HTMLInputElement).value).toBe('1');
    type(host!.querySelector('#gift-trial-cases') as HTMLInputElement, '3');
    await act(async () => saveButton().click());
    expect(put).toHaveBeenCalledTimes(1); // only the trial group changed
    expect(put.mock.calls[0]![0]).toBe('trial');
    expect(put.mock.calls[0]![1]).toEqual({ ...TRIAL, cases: 3 });
    // Both screens now show the server's latest answer.
    expect((host!.querySelector('#gift-trial-cases') as HTMLInputElement).value).toBe('3');
    expect((host!.querySelector('#trial-cases') as HTMLInputElement).value).toBe('3');
  });

  it('changing the trial size and the trigger together saves the trial group first, then the invite group', async () => {
    const afterTrial = { ...settings, trial: { ...TRIAL, cases: 2 } } as SettingsResponse;
    const afterBoth = { ...afterTrial, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, trigger: 'register' } } } as SettingsResponse;
    put.mockResolvedValueOnce(afterTrial).mockResolvedValueOnce(afterBoth);
    await show();
    type(host!.querySelector('#gift-trial-cases') as HTMLInputElement, '2');
    act(() => radios()[0]!.click());
    await act(async () => saveButton().click());
    expect(put.mock.calls.map((c) => c[0])).toEqual(['trial', 'engagement']);
    expect((put.mock.calls[1]![1] as { referrals: { trigger: string } }).referrals.trigger).toBe('register');
  });

  it('is read-only without permission', async () => {
    await show(false);
    expect((host!.querySelector('#ref-cap') as HTMLInputElement).disabled).toBe(true);
    expect((host!.querySelector('#gift-trial-cases') as HTMLInputElement).disabled).toBe(true);
    for (const r of radios()) expect(r.disabled).toBe(true);
  });

  it('reads in Arabic: field labels, the three options and the warning', async () => {
    await i18n.changeLanguage('ar');
    await show();
    expect(host!.querySelector('label[for="ref-cap"]')?.textContent).toBe('زملاء بمكافأة في الشهر لكل طبيب — دعوات وحالات مشاركة (0 = بلا حد)');
    expect(host!.querySelector('label[for="gift-trial-cases"]')?.textContent).toBe('حالات التجربة المجانية للحسابات الجديدة');
    expect(host!.textContent).toContain('عندما يسجل الطبيب المدعو');
    expect(host!.textContent).toContain('عندما يصدر أول حالة له');
    expect(host!.textContent).toContain('عندما تقبل أول دفعة له');
    expect(host!.textContent).toContain('الأسهل إساءة استخدامه: يستطيع شخص واحد فتح حسابات كثيرة.');
    await i18n.changeLanguage('en');
  });
});
