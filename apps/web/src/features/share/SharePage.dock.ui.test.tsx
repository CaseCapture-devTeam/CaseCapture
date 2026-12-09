import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), visit: vi.fn(), beacon: vi.fn(), importKey: vi.fn(), decrypt: vi.fn(), askKey: vi.fn(), ask: vi.fn(), pdf: vi.fn() }));
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  fetchPublicShare: mocks.fetch,
  postShareVisit: mocks.visit,
  sendShareBeacon: mocks.beacon,
  fetchShareAskKey: mocks.askKey,
  postShareAsk: mocks.ask,
  fetchPublicSharePdf: mocks.pdf,
}));
vi.mock('./crypto', async (orig) => ({ ...(await orig<typeof import('./crypto')>()), hasWebCrypto: () => true, importKey: mocks.importKey, decryptHtml: mocks.decrypt }));

import SharePage, { DOCK_AFTER_MS, DOCK_AT_PCT, NUDGE_AFTER_MS, NUDGE_SHOWN_MS } from './SharePage';
import { clinicMetas, doctorMeta } from './visit';

vi.setConfig({ testTimeout: 20000 });

/**
 * THE ONE BOTTOM BAR (ActionDock.tsx and the "overlay governor" in SharePage.tsx): away on the first screen, in after a little reading, never together with the invitation, out of the way of a picture or a form,
 * and absent when there is nothing to offer.
 */
const ID = 'AbCdEfGhIjKlMnOp';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const page = (head = '') => `<!doctype html><html><head><meta charset="utf-8">${head}</head><body><h1>Case</h1></body></html>`;
const PRO = page(doctorMeta('Sara Hassan') + clinicMetas({ name: 'Noor Dental', specialty: 'Orthodontics', city: 'Cairo', pro: true, ask: true }));

let root: Root | null = null;
let host: HTMLElement | null = null;

async function render(path = `/s/${ID}#${KEY}`) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/s/:id" element={<SharePage />} />
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () => void (await Promise.resolve()));
}
const tick = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
const frameWindow = () => host!.querySelector('iframe')!.contentWindow!;
const message = (data: unknown) => act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: frameWindow() as MessageEventSource })));
const dock = () => host!.querySelector('[data-share-dock]') as HTMLElement | null;
const bottom = () => host!.querySelector('[data-share-bottom]') as HTMLElement | null;
const shown = () => dock()?.getAttribute('data-state') === 'shown';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.fetch.mockImplementation(async () => new Uint8Array([1, 2, 3]));
  mocks.importKey.mockImplementation(async () => ({}) as CryptoKey);
  mocks.decrypt.mockImplementation(async () => PRO);
  mocks.visit.mockResolvedValue(undefined);
  mocks.askKey.mockResolvedValue('K'.repeat(400));
  useSession.setState({ status: 'signedOut', licence: null });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('the dock: Discuss, Follow, Save PDF in ONE bar at the bottom', () => {
  it('is away on the first screen and comes in after DOCK_AFTER_MS of reading', async () => {
    await render();
    expect(bottom()).not.toBeNull();
    expect(shown()).toBe(false);
    expect(dock()!.hasAttribute('inert')).toBe(true); // out of the tab order while away
    await tick(DOCK_AFTER_MS - 500);
    expect(shown()).toBe(false);
    await tick(1_000);
    expect(shown()).toBe(true);
    expect(dock()!.hasAttribute('inert')).toBe(false);
    expect(bottom()!.getAttribute('data-mode')).toBe('dock');
  });

  it('comes in as soon as DOCK_AT_PCT of the case was read, and not for less', async () => {
    await render();
    message({ t: 'cc-scroll', pct: DOCK_AT_PCT - 1 });
    expect(shown()).toBe(false);
    message({ t: 'cc-scroll', pct: DOCK_AT_PCT });
    expect(shown()).toBe(true);
  });

  it('holds Discuss (the dentist can take questions), Save PDF (the link has one) and Follow: three short buttons, none repeats the dentist\'s name', async () => {
    mocks.fetch.mockImplementation(async (_ref: unknown, _p: unknown, onInfo?: (i: unknown) => void) => {
      onInfo?.({ id: ID, pwBox: null, hasPdf: true, rev: 1 });
      return new Uint8Array([1, 2, 3]);
    });
    await render();
    await tick(DOCK_AFTER_MS + 100);
    const buttons = [...dock()!.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toEqual(['Discuss', 'Save PDF', 'Follow']);
    expect(dock()!.textContent).not.toContain('Sara');
    expect(dock()!.textContent).not.toContain('Noor');
    for (const b of dock()!.querySelectorAll('button')) expect(b.className).toContain('h-11'); // 44 px
    expect(dock()!.getAttribute('role')).toBe('group');
    expect(dock()!.getAttribute('aria-label')).toBe('Actions for this case');
  });

  it('the short words are English even when this browser once chose Arabic (the shared case has no Arabic switch)', async () => {
    localStorage.setItem('cc.linkLang', 'ar'); // an old saved choice: it no longer applies to the shared case
    await render();
    await tick(DOCK_AFTER_MS + 100);
    expect([...dock()!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Discuss', 'Follow']);
    expect(dock()!.getAttribute('aria-label')).toBe('Actions for this case');
  });

  it('an old page built only in Arabic keeps its own words', async () => {
    mocks.decrypt.mockImplementation(async () => PRO.replace('<html', '<html lang="ar" dir="rtl"'));
    await render();
    await tick(DOCK_AFTER_MS + 100);
    expect([...dock()!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['ناقش', 'تابع']);
    expect(dock()!.getAttribute('aria-label')).toBe('إجراءات هذه الحالة');
  });

  it('steps away while a picture of the case is open, and comes back', async () => {
    await render();
    await tick(DOCK_AFTER_MS + 100);
    expect(shown()).toBe(true);
    message({ t: 'cc-lb', on: true });
    expect(shown()).toBe(false);
    message({ t: 'cc-lb', on: false });
    expect(shown()).toBe(true);
  });

  it('steps away while the question form is open (the form stays), and comes back when it closes', async () => {
    await render();
    await tick(DOCK_AFTER_MS + 100);
    await act(async () => void (host!.querySelector('[data-share-ask]') as HTMLElement).click());
    expect(document.querySelector('[data-share-ask-form]')).not.toBeNull();
    expect(shown()).toBe(false);
    const cancel = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!;
    await act(async () => void cancel.click());
    await tick(500);
    expect(shown()).toBe(true);
  });

  it('is not there at all when there is nothing to offer (a page kept for a refresh, no key, no questions, no PDF)', async () => {
    sessionStorage.setItem(`share.view.${ID}`, JSON.stringify({ t: Date.now(), html: page(), sid: ID }));
    await render(`/s/${ID}`);
    await tick(DOCK_AFTER_MS + NUDGE_AFTER_MS);
    expect(bottom()).toBeNull();
    // and the case does not leave room for it
    expect(host!.querySelector('iframe')!.getAttribute('srcdoc')).not.toContain('.scrollcue{bottom:');
  });

  it('the case leaves room for the dock for good: the room is in the frame from the start', async () => {
    await render();
    expect(host!.querySelector('iframe')!.getAttribute('srcdoc')).toContain('.scrollcue{bottom:');
  });
});

describe('the overlay governor: exactly one bottom element at a time', () => {
  it('the invitation takes the dock\'s place (the buttons are not on screen), and the dock is back after NUDGE_SHOWN_MS', async () => {
    await render();
    message({ t: 'cc-scroll', pct: 60 });
    await tick(NUDGE_AFTER_MS);
    expect(host!.querySelector('[data-share-nudge]')).not.toBeNull();
    expect(host!.querySelectorAll('[data-share-bottom]')).toHaveLength(1);
    expect(bottom()!.getAttribute('data-mode')).toBe('nudge');
    const group = dock()!.querySelector('[data-share-dock-buttons]')!.parentElement as HTMLElement;
    expect(group.hasAttribute('hidden')).toBe(true); // the dock's buttons are out of sight and reach while the invitation shows
    expect(dock()!.getAttribute('aria-label')).toBe('Try CaseCapture');
    await tick(NUDGE_SHOWN_MS + 200);
    expect(host!.querySelector('[data-share-nudge]')).toBeNull();
    expect(bottom()!.getAttribute('data-mode')).toBe('dock');
    expect(group.hasAttribute('hidden')).toBe(false);
  });

  it('a picture open at the moment the invitation is due keeps both away: nothing is on the bottom', async () => {
    await render();
    message({ t: 'cc-scroll', pct: 60 });
    message({ t: 'cc-lb', on: true });
    await tick(NUDGE_AFTER_MS);
    expect(host!.querySelector('[data-share-nudge]')).toBeNull();
    expect(bottom()!.getAttribute('data-mode')).toBe('off');
    message({ t: 'cc-lb', on: false });
    expect(host!.querySelector('[data-share-nudge]')).not.toBeNull();
    expect(host!.querySelectorAll('[data-share-bottom]')).toHaveLength(1);
  });
});
