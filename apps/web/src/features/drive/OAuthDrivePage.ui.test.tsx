import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import type { ConnectOutcome } from './auth';

const completeConnect = vi.fn<(search: string) => Promise<ConnectOutcome>>();
const disconnectAuth = vi.fn(async () => undefined);
const connectAgain = vi.fn(async (..._a: unknown[]) => undefined);
const afterDriveConnected = vi.fn(async (_email: string | null, _opts?: { restore?: boolean }) => undefined);
vi.mock('./auth', () => ({ driveAuth: { completeConnect: (s: string) => completeConnect(s), disconnect: () => disconnectAuth() } }));
vi.mock('./lifecycle', () => ({ afterDriveConnected: (e: string | null, o?: { restore?: boolean }) => afterDriveConnected(e, o) }));
const toast = vi.hoisted(() => vi.fn());
vi.mock('@/ui/overlays', () => ({ toast }));
const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: track }));

import { useSession } from '@/features/auth/session';
import { useDrive } from './store';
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
  disconnectAuth.mockClear();
  connectAgain.mockClear();
  useDrive.setState({ connect: connectAgain as never });
  useSession.setState({ user: { id: 'u1', driveConnectedAt: null, driveAccountHint: null } as never });
  toast.mockClear();
  track.mockClear();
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
    expect(afterDriveConnected).toHaveBeenCalledWith('dr@example.com', { restore: false });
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

describe('/oauth/drive: the Google account of the cases', () => {
  const text = () => host!.textContent ?? '';
  const button = (label: string) => [...host!.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(label))!;
  const accountWithHint = (hint = 'cases@example.com') => useSession.setState({ user: { id: 'u1', driveConnectedAt: '2026-10-01T00:00:00.000Z', driveAccountHint: hint } as never });

  it('connecting from "Your cases are in your Google Drive" brings the cases in WITHOUT asking (a confirmed restore)', async () => {
    accountWithHint();
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/', email: 'cases@example.com', intent: 'mirror' });
    await render();
    expect(afterDriveConnected).toHaveBeenCalledWith('cases@example.com', { restore: true });
    expect(host!.querySelector('[data-where]')!.textContent).toBe('/');
  });

  it('an ordinary connect keeps the usual behaviour (no confirmed restore)', async () => {
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/settings/data', email: 'dr@example.com', intent: null });
    await render();
    expect(afterDriveConnected).toHaveBeenCalledWith('dr@example.com', { restore: false });
  });

  it('the same Google account (any letter case) goes straight through', async () => {
    accountWithHint('Cases@Example.com');
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/', email: 'cases@example.COM', intent: 'mirror' });
    await render();
    expect(afterDriveConnected).toHaveBeenCalledTimes(1);
    expect(text()).not.toContain('different Google account');
  });

  it('a DIFFERENT Google account asks first, and nothing is connected or backed up until the dentist chooses', async () => {
    accountWithHint();
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/cases', email: 'other@gmail.com', intent: 'mirror' });
    await render();
    expect(host!.querySelector('h1')!.textContent).toBe('Different Google account');
    expect(text()).toContain('This is a different Google account from the one your cases are in.');
    expect(button('Use cases@example.com')).toBeDefined();
    expect(button('Keep other@gmail.com')).toBeDefined();
    expect(afterDriveConnected).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it('"Use {{hint}}" forgets this connection and goes to Google again with the same purpose', async () => {
    accountWithHint();
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/cases', email: 'other@gmail.com', intent: 'mirror' });
    await render();
    await act(async () => button('Use cases@example.com').click());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(disconnectAuth).toHaveBeenCalledTimes(1);
    expect(connectAgain).toHaveBeenCalledWith('/cases', { intent: 'mirror' });
    expect(afterDriveConnected).not.toHaveBeenCalled();
  });

  it('"Keep {{email}}" connects that account (a plain connect: the usual question about cases found), and goes back', async () => {
    accountWithHint();
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/cases', email: 'other@gmail.com', intent: 'mirror' });
    await render();
    await act(async () => button('Keep other@gmail.com').click());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(afterDriveConnected).toHaveBeenCalledWith('other@gmail.com', { restore: false });
    expect(disconnectAuth).not.toHaveBeenCalled();
    expect(host!.querySelector('[data-where]')!.textContent).toBe('/cases');
  });

  it('asks in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    accountWithHint();
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/', email: 'other@gmail.com', intent: null });
    await render();
    expect(host!.querySelector('h1')!.textContent).toBe('حساب جوجل مختلف');
    expect(text()).toContain('هذا حساب جوجل مختلف عن الحساب الذي توجد فيه حالاتك.');
    expect(button('استخدم')).toBeDefined();
    expect(button('أبقِ')).toBeDefined();
  });

  it('with no e-mail from Google there is nothing to compare: it connects', async () => {
    accountWithHint();
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/', email: null, intent: null });
    await render();
    expect(afterDriveConnected).toHaveBeenCalledTimes(1);
  });
  it('coming back from "Connect Google Drive" on a new device says the cases are on their way, not that they are being backed up', async () => {
    accountWithHint();
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/', email: 'cases@example.com', intent: 'mirror' });
    await render();
    expect(afterDriveConnected).toHaveBeenCalledWith('cases@example.com', { restore: true });
    expect(toast).toHaveBeenCalledWith('Google Drive is connected. Bringing your cases…', { tone: 'ok' });
    expect(toast).not.toHaveBeenCalledWith('Google Drive is connected. Your cases are being backed up.', expect.anything());
  });

  it('says that in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    accountWithHint();
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/', email: 'cases@example.com', intent: 'mirror' });
    await render();
    expect(toast).toHaveBeenCalledWith('تم ربط جوجل درايف. جارٍ جلب حالاتك…', { tone: 'ok' });
  });

  it('keeping a different Google account (nothing is restored) keeps the ordinary wording', async () => {
    accountWithHint();
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/', email: 'other@gmail.com', intent: 'mirror' });
    await render();
    await act(async () => button('Keep other@gmail.com').click());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(toast).toHaveBeenCalledWith('Google Drive is connected. Your cases are being backed up.', { tone: 'ok' });
  });

  it('counts drive_connect once when an ordinary connection finishes (and not drive_mirror_join)', async () => {
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/settings/data', email: 'dr@example.com', intent: null });
    await render();
    expect(track.mock.calls).toEqual([['drive_connect']]);
  });

  it('counts drive_connect AND drive_mirror_join once each when the connection came from "Your cases are in your Google Drive"', async () => {
    accountWithHint();
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/', email: 'cases@example.com', intent: 'mirror' });
    await render();
    expect(track.mock.calls).toEqual([['drive_connect'], ['drive_mirror_join']]);
  });

  it('counts nothing for a connection that did not finish, or while the different-account question is open', async () => {
    completeConnect.mockResolvedValue({ kind: 'denied' });
    await render();
    expect(track).not.toHaveBeenCalled();
    await act(async () => root!.unmount());
    host!.remove();
    accountWithHint();
    completeConnect.mockResolvedValue({ kind: 'ok', returnTo: '/cases', email: 'other@gmail.com', intent: 'mirror' });
    window.history.replaceState(null, '', '/oauth/drive?code=SECRET-CODE&state=abc');
    await render();
    expect(track).not.toHaveBeenCalled();
    await act(async () => button('Keep other@gmail.com').click());
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(track.mock.calls).toEqual([['drive_connect'], ['drive_mirror_join']]);
  });
});
