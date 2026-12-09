import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import type { DeliverFile } from '@/features/export/deliver';
import { LIGHTBOX_PROBE } from '@/features/share/visit';
import { HtmlViewer } from './HtmlViewer';

vi.setConfig({ testTimeout: 20000 });

const META = 'width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content';
const PAGE = '<!doctype html><html><body><h1>Case</h1></body></html>';
const FILE: DeliverFile = { name: 'case.html', mime: 'text/html', data: new Blob([PAGE], { type: 'text/html' }) };

let root: Root | null = null;
let host: HTMLElement | null = null;
let meta: HTMLMetaElement;

const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const frame = () => document.querySelector<HTMLIFrameElement>('iframe');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  meta = document.createElement('meta');
  meta.name = 'viewport';
  meta.content = META;
  document.head.appendChild(meta);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<HtmlViewer file={FILE} onClose={() => undefined} />));
  await settle();
});
afterEach(async () => {
  await act(async () => root!.unmount());
  host!.remove();
  root = host = null;
  meta.remove();
});

describe('the in-app preview of the web page', () => {
  it('shows the page in a sandbox with the picture notice added, so the app can tell when a photo is open', () => {
    const f = frame()!;
    expect(f).not.toBeNull();
    expect(f.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(f.getAttribute('srcdoc')).toBe(PAGE.replace('</body>', `<script>${LIGHTBOX_PROBE}</script></body>`));
  });

  it('keeps the app from zooming while a photo fills the screen, and lets it zoom again afterwards', async () => {
    const f = frame()!;
    const say = (data: unknown) => act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: f.contentWindow as MessageEventSource })));
    expect(meta.getAttribute('content')).toBe(META);
    await say({ t: 'cc-lb', on: true });
    expect(meta.getAttribute('content')).toBe(META + ',maximum-scale=1');
    expect(f.style.touchAction).toBe('none');
    await say({ t: 'cc-lb', on: false });
    expect(meta.getAttribute('content')).toBe(META);
    expect(f.style.touchAction).toBe('');
  });
});
