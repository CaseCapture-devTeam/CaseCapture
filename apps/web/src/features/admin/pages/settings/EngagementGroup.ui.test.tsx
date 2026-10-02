import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, type SettingsResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const put = vi.fn();
vi.mock('../../api', () => ({ adminApi: { settings: { put: (...args: unknown[]) => put(...args) } } }));

import { EngagementGroup } from './groups';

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

const settings = { engagement: DEFAULT_ENGAGEMENT_SETTINGS } as unknown as SettingsResponse;

async function show(canEdit = true) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<EngagementGroup settings={settings} onSaved={() => undefined} canEdit={canEdit} />));
}

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Owner Console: Engagement settings, invite a colleague', () => {
  it('has a labelled, 44px "rewarded invites per month" field with the default of 10 and a helper that mentions the first export', async () => {
    await show();
    const cap = host!.querySelector('#ref-cap') as HTMLInputElement;
    expect(cap).not.toBeNull();
    expect(cap.value).toBe('10');
    expect(cap.className).toContain('h-11');
    expect(cap.min).toBe('0');
    expect(cap.max).toBe('1000');
    const label = host!.querySelector('label[for="ref-cap"]');
    expect(label?.textContent).toBe('Rewarded invites per month, per dentist (0 = no limit)');
    expect(host!.textContent).toContain('When the invited dentist exports their first case, both get free cases.');
    expect(host!.textContent).not.toContain('first payment');
  });

  it('saves the cap the owner types (0 = no limit)', async () => {
    put.mockResolvedValue({ engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, monthlyCap: 0 } } });
    await show();
    type(host!.querySelector('#ref-cap') as HTMLInputElement, '0');
    const save = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Save') as HTMLButtonElement;
    await act(async () => save.click());
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toBe('engagement');
    expect((put.mock.calls[0]![1] as { referrals: unknown }).referrals).toEqual({ enabled: true, inviterCredits: 2, inviteeCredits: 1, monthlyCap: 0 });
  });

  it('is read-only without permission, and reads in Arabic', async () => {
    await show(false);
    expect((host!.querySelector('#ref-cap') as HTMLInputElement).disabled).toBe(true);
    act(() => root?.unmount());
    host?.remove();
    await i18n.changeLanguage('ar');
    await show();
    expect(host!.querySelector('label[for="ref-cap"]')?.textContent).toBe('دعوات بمكافأة في الشهر لكل طبيب (٠ = بلا حد)');
    expect(host!.textContent).toContain('عندما يصدّر الطبيب المدعو أول حالة له');
    await i18n.changeLanguage('en');
  });
});
