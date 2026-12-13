import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type SettingsResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const put = vi.fn();
vi.mock('../../api', () => ({ adminApi: { settings: { put: (...args: unknown[]) => put(...args) } } }));

import { FeaturesGroup } from './groups';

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

const settings = (features = DEFAULT_GLOBAL_FEATURES) => ({ features }) as unknown as SettingsResponse;

async function show(initial: SettingsResponse = settings(), canEdit = true) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<FeaturesGroup settings={initial} onSaved={() => undefined} canEdit={canEdit} />));
}
const sw = (k: string) => host!.querySelector(`#gf-${k}`) as HTMLElement;
const saveButton = () => [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Save') as HTMLButtonElement;

describe('Owner Console: feature switches', () => {
  it('lists the treatment journey, the patient page and team cases with their stored state', async () => {
    await show();
    expect(host!.textContent).toContain('Treatment journey');
    expect(host!.textContent).toContain('Patient page');
    expect(host!.textContent).toContain('Team cases');
    expect(sw('journey').getAttribute('aria-checked')).toBe('true');
    expect(sw('patientPage').getAttribute('aria-checked')).toBe('true');
    expect(sw('teams').getAttribute('aria-checked')).toBe('false');
  });

  it('has a row for the connected case flow, on by default, with the wording agreed; turning it off warns and saves', async () => {
    put.mockResolvedValue(settings({ ...DEFAULT_GLOBAL_FEATURES, cycle: false }));
    await show();
    expect(host!.textContent).toContain('Connected case flow (Diagnose, Plan, Track)');
    expect(host!.textContent).toContain('Off = the earlier ten separate steps.');
    expect(sw('cycle').getAttribute('aria-checked')).toBe('true');
    await act(async () => sw('cycle').click());
    expect(host!.textContent).toContain('Switched off for everyone: Connected case flow (Diagnose, Plan, Track).');
    await act(async () => saveButton().click());
    expect(put).toHaveBeenCalledWith('features', { ...DEFAULT_GLOBAL_FEATURES, cycle: false });
  });

  it('team cases being off (the default) does not raise the "switched off for everyone" warning', async () => {
    await show();
    expect(host!.textContent).not.toContain('Switched off for everyone');
  });

  it('turning the journey off warns, and saves all nine keys', async () => {
    put.mockResolvedValue(settings({ ...DEFAULT_GLOBAL_FEATURES, journey: false }));
    await show();
    await act(async () => sw('journey').click());
    expect(host!.textContent).toContain('Switched off for everyone: Treatment journey.');
    await act(async () => saveButton().click());
    expect(put).toHaveBeenCalledWith('features', { ...DEFAULT_GLOBAL_FEATURES, journey: false });
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await show();
    expect(host!.textContent).toContain('رحلة العلاج');
    expect(host!.textContent).toContain('صفحة المريض');
    expect(host!.textContent).toContain('حالات الفريق');
    expect(host!.textContent).toContain('التشخيص');
  });
});
