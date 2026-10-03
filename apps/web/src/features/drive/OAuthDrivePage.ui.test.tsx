import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import type { ConnectOutcome } from './auth';

const completeConnect = vi.fn<(search: string) => Promise<ConnectOutcome>>();
const afterDriveConnected = vi.fn(async (_email: string | null) => undefined);
vi.mock('./auth', () => ({ driveAuth: { completeConnect: (s: string) => completeConnect(s) } }));
vi.mock('./lifecycle', () => ({ afterDriveConnected: (e: string | null) => afterDriveConnected(e) }));
const toast = vi.hoisted(() => vi.fn());
vi.mock('@/ui/overlays', () => ({ toast }));

import OAuthDrivePage from './OAuthDrivePage';

let root: Root | null = null;
let host: HTMLElement | null = null;

function Where() {
  const l = useLocation();
  return <div data-where>{l.pathname + l.search}</div>;
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/oauth/drive']}>
        <Routes>
          <Route path="/oauth/drive" element={<OAuthDrivePage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 20)));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  completeConnect.mockReset();
  afterDriveConnected.mockClear();
  toast.mockClear();
  window.history.replaceState(null, '', '/oauth/drive?code=SECRET-CODE&state=abc');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  window.history.replaceState(null, '', '/');
});

describe('/oauth/drive', () => {
  it('finishes the connection once, removes the code from the address bar, and goes back to where the dentist was', async () => {
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/cases/abc/photos', email: 'dr@example.com' });
    await render();
    expect(completeConnect).toHaveBeenCalledTimes(1);
    expect(completeConnect).toHaveBeenCalledWith('?code=SECRET-CODE&state=abc');
    expect(window.location.search).toBe('');
    expect(window.location.href).not.toContain('SECRET-CODE');
    expect(afterDriveConnected).toHaveBeenCalledWith('dr@example.com');
    expect(host!.querySelector('[data-where]')!.textContent).toBe('/cases/abc/photos');
  });

  it('says clearly that it worked and that the backup has started, whichever offer the dentist came from', async () => {
    for (const where of ['/', '/cases/c1/export', '/settings/data']) {
      toast.mockClear();
      window.history.replaceState(null, '', '/oauth/drive?code=SECRET-CODE&state=abc');
      completeConnect.mockResolvedValue({ kind: 'ok', returnTo: where, email: 'dr@example.com' });
      await render();
      expect(toast).toHaveBeenCalledWith('Google Drive is connected. Your cases are being backed up.', { tone: 'ok' });
      // Back where they were: the Home card, the export results, or Settings.
      expect(host!.querySelector('[data-where]')!.textContent).toBe(where);
      await act(async () => root!.unmount());
      host!.remove();
    }
  });

  it('says it in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/', email: null });
    await render();
    expect(toast).toHaveBeenCalledWith('تم ربط جوجل درايف. حالاتك قيد النسخ الاحتياطي.', { tone: 'ok' });
  });

  for (const [outcome, titleKey] of [
    [{ kind: 'denied' }, 'drive.oauth.deniedTitle'],
    [{ kind: 'state_mismatch' }, 'drive.oauth.expiredTitle'],
    [{ kind: 'no_refresh' }, 'drive.oauth.noRefreshTitle'],
    [{ kind: 'scope_missing' }, 'drive.oauth.scopeTitle'],
    [{ kind: 'offline' }, 'drive.oauth.offlineTitle'],
    [{ kind: 'error', code: 'x' }, 'drive.oauth.errorTitle'],
  ] as [ConnectOutcome, string][]) {
    it(`${outcome.kind}: a friendly explanation with a way back, nothing connected`, async () => {
      completeConnect.mockResolvedValue(outcome);
      await render();
      expect(host!.querySelector('h1')!.textContent).toBe(i18n.t(titleKey));
      expect(afterDriveConnected).not.toHaveBeenCalled();
      expect([...host!.querySelectorAll('button')].map((b) => b.textContent)).toEqual([i18n.t('drive.oauth.back'), i18n.t('drive.oauth.tryAgain')]);
      expect(window.location.search).toBe('');
    });
  }

  it('an unexpected failure ends on the error screen instead of hanging', async () => {
    completeConnect.mockRejectedValue(new Error('boom'));
    await render();
    expect(host!.querySelector('h1')!.textContent).toBe(i18n.t('drive.oauth.errorTitle'));
  });

  it('shows "connecting" while it works', async () => {
    completeConnect.mockReturnValue(new Promise(() => undefined));
    await render();
    expect(host!.querySelector('h1')!.textContent).toBe('Connecting to Google Drive…');
  });
});
