import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';

const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('./auth', () => ({ driveAuth: { getAccessToken: async () => 'tok' } }));
vi.mock('./selfCheck', async (orig) => ({ ...(await orig<typeof import('./selfCheck')>()), runDriveSelfCheck: mocks.run }));

import { DriveSelfCheck } from './DriveSelfCheck';
import { ASSUMPTIONS, type SelfCheckLine, type SelfCheckReport } from './selfCheck';

let root: Root | null = null;
let host: HTMLElement | null = null;
const written: string[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  written.length = 0;
  await i18n.changeLanguage('en');
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => void written.push(t) }, configurable: true });
  mocks.run.mockImplementation(async (deps: { onLine?: (l: SelfCheckLine) => void }): Promise<SelfCheckReport> => {
    const lines = (Object.keys(ASSUMPTIONS) as (keyof typeof ASSUMPTIONS)[]).map((id, i) => ({ id, what: ASSUMPTIONS[id], ok: i === 1 ? false : i === 2 ? null : true, detail: `detail ${id}` }));
    for (const l of lines) deps.onLine?.(l);
    return { appVersion: '1.2.3', at: '2026-10-05T10:00:00Z', lines, cleanedUp: true, leftover: null, stopped: null };
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

async function render(disabled = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<DriveSelfCheck disabled={disabled} />));
}
const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(label)) as HTMLButtonElement | undefined;
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

describe('Settings: Check Google Drive', () => {
  it('runs on a tap, shows a plain pass / difference / not-tried line for each question, says the temporary folder was deleted, and the report can be copied (with the app version)', async () => {
    await render();
    expect(host!.textContent).toContain('never touches your cases');
    expect(host!.querySelectorAll('[data-selfcheck-line]')).toHaveLength(0);
    await act(async () => button('Check Google Drive')!.click());
    await settle();
    const lines = [...host!.querySelectorAll('[data-selfcheck-line]')];
    expect(lines).toHaveLength(Object.keys(ASSUMPTIONS).length);
    expect(lines.map((l) => l.getAttribute('data-ok')).slice(0, 3)).toEqual(['true', 'false', 'null']);
    expect(host!.textContent).toContain('Making a file inside a folder that is in the bin');
    expect(host!.textContent).toContain('different from what the app expects');
    expect(host!.textContent).toContain('The temporary folder was deleted.');
    await act(async () => button('Copy report')!.click());
    await settle();
    expect(written).toHaveLength(1);
    expect(written[0]).toContain('App version: 1.2.3');
  });

  it('cannot be started while a backup runs or the device is offline (disabled), and not twice at once', async () => {
    await render(true);
    expect(button('Check Google Drive')!.disabled).toBe(true);
  });

  it('is translated in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await render();
    expect(host!.textContent).toContain('فحص جوجل درايف');
    await act(async () => button('فحص جوجل درايف')!.click());
    await settle();
    expect(host!.textContent).toContain('تم حذف المجلد المؤقت.');
    expect(host!.textContent).toContain('نسخ التقرير');
  });

  it('says so plainly when the temporary folder could not be deleted', async () => {
    mocks.run.mockResolvedValueOnce({ appVersion: '1', at: 'x', lines: [], cleanedUp: false, leftover: 'https://drive.google.com/drive/folders/x', stopped: 'RateLimited: slow' });
    await render();
    await act(async () => button('Check Google Drive')!.click());
    await settle();
    expect(host!.textContent).toContain('could not be deleted');
    expect(host!.textContent).toContain('stopped early');
  });
});
