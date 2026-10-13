import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { publicOrigin } from '@/app/publicAddress';
import { matrixRows, qrMatrix, qrPathData } from '@/features/qr/qr';
import type { ShareLocal } from './store';

const mocks = vi.hoisted(() => ({ track: vi.fn(async () => undefined), matrix: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: mocks.track }));
vi.mock('@/features/qr/qr', async (orig) => {
  const real = await orig<typeof import('@/features/qr/qr')>();
  mocks.matrix.mockImplementation(real.qrMatrix);
  return { ...real, qrMatrix: (text: string) => mocks.matrix(text) };
});

import { ShareLinkCard } from './ShareLinkCard';
import { shareUrl } from './store';

vi.setConfig({ testTimeout: 30000 });

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const SHARE: ShareLocal = { shareId: 'AbCdEfGhIjKlMnOp', caseId: 'case-1', key: KEY, hidePatient: true, scope: 'full', createdAt: 1, diesAt: 2 };
const FULL = shareUrl(publicOrigin(), SHARE.shareId, SHARE.key);
const TITLE = 'Mona Hassan root canal';

let root: Root | null = null;
let host: HTMLElement | null = null;

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<ShareLinkCard share={SHARE} dto={null} lang="en" title={TITLE} onRemove={() => undefined} />));
}
const settle = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const showBtn = () => host!.querySelector<HTMLButtonElement>('[data-testid="share-show-qr"]')!;
const sheet = () => document.querySelector<HTMLElement>('[data-qr-sheet]');
const click = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  mocks.track.mockClear();
  mocks.matrix.mockClear();
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
});

describe('Show QR in the Share a link dialog', () => {
  it('is a button beside Copy and WhatsApp, with its own icon and a touch-sized hit area', async () => {
    await render();
    const labels = [...host!.querySelectorAll('button, a')].map((el) => el.textContent?.trim());
    expect(labels.indexOf('Show QR')).toBeGreaterThan(labels.indexOf('WhatsApp'));
    expect(showBtn().querySelector('svg')).not.toBeNull();
    expect(showBtn().className).toContain('pointer-coarse:h-11');
    expect(sheet()).toBeNull(); // nothing is drawn until it is asked for
    expect(mocks.matrix).not.toHaveBeenCalled();
  });

  it('opens a full-screen sheet with the code, one line about scanning and the plain truth about how long the link lives; the case title is not on it', async () => {
    await render();
    await click(showBtn());
    await settle();
    const s = sheet()!;
    expect(s).not.toBeNull();
    expect(s.className).toContain('fixed inset-0');
    expect(s.querySelector('[data-qr-scan]')!.textContent).toBe('Scan to open the case');
    expect(s.querySelector('[data-qr-truth]')!.textContent).toBe('Works for 24 hours after it is first opened, 7 days if nobody opens it.');
    expect(s.querySelector('[data-qr-card]')!.className).toContain('bg-paper'); // white, also in the dark look
    expect(s.textContent).not.toContain(TITLE);
    expect(s.textContent).not.toContain('Mona');
    expect(s.textContent).not.toContain('—');
    const svg = s.querySelector('svg[data-qr-image]')!;
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('QR code that opens the case');
  });

  it('draws the WHOLE link with its key (checked square by square against the code of the full address), on this device only', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await render();
    await click(showBtn());
    await settle();
    expect(mocks.matrix).toHaveBeenCalledWith(FULL);
    expect(FULL).toContain(`#${KEY}`);
    const d = sheet()!.querySelector('svg[data-qr-image] path')!.getAttribute('d');
    const expected = await qrMatrix(FULL);
    expect(d).toBe(qrPathData(expected));
    expect(matrixRows(expected)).toHaveLength(expected.size);
    expect(fetchSpy).not.toHaveBeenCalled(); // the code is drawn here; nothing is sent anywhere
    vi.unstubAllGlobals();
  });

  it('holds the box square and the same size before, while and after the code is drawn', async () => {
    let release: (() => void) | undefined;
    mocks.matrix.mockImplementationOnce(
      (text: string) =>
        new Promise((resolve) => {
          release = () => void import('@/features/qr/qr').then((m) => m.qrMatrix(text)).then(resolve);
        }),
    );
    await render();
    await click(showBtn());
    await settle(20);
    const box = sheet()!.querySelector('[data-qr-box]')!;
    expect(box.className).toContain('aspect-square');
    expect(sheet()!.querySelector('[role="status"]')!.textContent).toContain('Loading');
    expect(sheet()!.querySelector('svg[data-qr-image]')).toBeNull();
    await act(async () => release!());
    await settle();
    expect(sheet()!.querySelector('[data-qr-box]')).toBe(box); // the same box: nothing moved
    expect(sheet()!.querySelector('svg[data-qr-image]')).not.toBeNull();
  });

  it('says plainly when the code cannot be drawn, and draws it on a second try', async () => {
    mocks.matrix.mockRejectedValueOnce(new Error('chunk failed'));
    await render();
    await click(showBtn());
    await settle();
    const alert = sheet()!.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('The code could not be drawn');
    expect(sheet()!.querySelector('svg[data-qr-image]')).toBeNull();
    await click([...alert.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!);
    await settle();
    expect(sheet()!.querySelector('svg[data-qr-image]')).not.toBeNull();
    expect(sheet()!.querySelector('[role="alert"]')).toBeNull();
  });

  it('closes with the button and with Escape, and focus goes back to Show QR', async () => {
    await render();
    showBtn().focus();
    await click(showBtn());
    await settle();
    expect(sheet()!.contains(document.activeElement)).toBe(true); // focus is inside the sheet
    await click(sheet()!.querySelector('button[aria-label="Close"]')!);
    await settle(400);
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(showBtn());
    await click(showBtn());
    await settle();
    await act(async () => void sheet()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle(400);
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(showBtn());
  });

  it('is in Arabic: the button, the line and the truth line, with the code unchanged', async () => {
    await i18n.changeLanguage('ar');
    await render();
    expect(showBtn().textContent).toBe('عرض رمز QR');
    await click(showBtn());
    await settle();
    expect(sheet()!.querySelector('[data-qr-scan]')!.textContent).toBe('امسح لفتح الحالة');
    expect(sheet()!.querySelector('[data-qr-truth]')!.textContent).toBe('يعمل الرابط 24 ساعة بعد أول فتح له، أو 7 أيام إن لم يفتحه أحد.');
    expect(sheet()!.querySelector('svg[data-qr-image] path')!.getAttribute('d')).toBe(qrPathData(await qrMatrix(FULL)));
  });
});
