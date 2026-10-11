import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { liveUrlCount, releaseAll, type DeliverEnv } from '@/features/export/deliver';
import type { GeneratedFile } from '@/features/export/generate';
import type { StoryFile } from '@/features/export/stories/makeStories';
const track = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));

import { makeCase } from '@/features/drive/fakeDrive';
import { ExportResults } from './ExportResults';
import { StoryResults } from './StoryResults';

vi.setConfig({ testTimeout: 20000 });

const UA = {
  iosSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  iosInstalled: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  desktopChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  desktopFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
};
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

interface Fake {
  ua: string;
  touch?: number;
  iosStandalone?: boolean;
  accepts?: (mime: string) => boolean;
  share?: (d: ShareData) => Promise<void>;
  picker?: () => Promise<unknown>;
  dirPicker?: boolean;
}
function fake(o: Fake): DeliverEnv & { open: ReturnType<typeof vi.fn> } {
  const nav: Record<string, unknown> = { userAgent: o.ua, maxTouchPoints: o.touch ?? 0 };
  if (o.iosStandalone) nav.standalone = true;
  if (o.accepts) {
    nav.canShare = (d: ShareData) => (d.files ?? []).every((f) => o.accepts!(f.type));
    nav.share = o.share ?? (async () => undefined);
  }
  const env: Record<string, unknown> = { navigator: nav, matchMedia: () => ({ matches: false }), document, open: vi.fn() };
  if (o.picker) env.showSaveFilePicker = o.picker;
  if (o.dirPicker) env.showDirectoryPicker = async () => ({});
  return env as never;
}

const gen = (format: 'pptx' | 'pdf' | 'html'): GeneratedFile => {
  const mime = { pptx: PPTX, pdf: 'application/pdf', html: 'text/html' }[format];
  return { format, name: `Ali_CaseCapture.${format}`, mime, data: new Blob([format === 'html' ? '<html><body>Hello page</body></html>' : 'x'.repeat(2000)], { type: mime }) };
};
const story = (id: string, hasPhotos: boolean): StoryFile => ({ id: id as StoryFile['id'], name: `Jane_story_${id}.png`, mime: 'image/png', data: new Blob(['png' + id], { type: 'image/png' }), width: 1080, height: 1920, hasPhotos });

let root: Root | null = null;
let host: HTMLElement | null = null;
let clicked: string[] = [];
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  track.mockClear();
  await i18n.changeLanguage('en');
  clicked = [];
  n = 0;
  URL.createObjectURL = vi.fn(() => `blob:ui-${++n}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push(this.download);
  });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  releaseAll();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

async function show(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
}
const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const row = (format: string) => host!.querySelector<HTMLElement>(`[data-file="${format}"]`)!;
const primary = (format: string) => row(format).querySelector<HTMLButtonElement>('button[data-primary-action]')!;
const statusOf = (format: string) => row(format).querySelector('p[role="status"]')!.textContent;
const click = async (el: Element | null | undefined) => {
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
async function openMenu(format: string) {
  const trigger = row(format).querySelector('button[aria-label^="More ways"]')!;
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
  await settle();
}
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const menuItem = (re: RegExp) => menuItems().find((m) => re.test(m.textContent ?? ''));

describe('the main button is chosen for the device', () => {
  const cases: [string, Fake, string, string][] = [
    ['iPhone in Safari', { ua: UA.iosSafari, touch: 5, accepts: () => true }, 'share', 'Share / Save to Files'],
    ['the installed iPhone app', { ua: UA.iosInstalled, touch: 5, iosStandalone: true, accepts: () => true }, 'share', 'Share / Save to Files'],
    ['Android Chrome', { ua: UA.android, touch: 5, accepts: () => true }, 'download', 'Download'],
    ['desktop Chrome', { ua: UA.desktopChrome, picker: async () => ({}), dirPicker: true }, 'save', 'Save'],
    ['desktop Firefox', { ua: UA.desktopFirefox }, 'download', 'Download'],
  ];
  it.each(cases)('%s', async (_name, device, action, label) => {
    await show(<ExportResults files={[gen('pptx'), gen('pdf')]} env={fake(device)} />);
    for (const f of ['pptx', 'pdf']) {
      expect(primary(f).dataset.primaryAction).toBe(action);
      expect(primary(f).textContent).toBe(label);
      expect(primary(f).getAttribute('aria-label')).toContain(`Ali_CaseCapture.${f}`);
    }
    expect(row('pptx').textContent).toContain('2 KB');
  });

  it('every button is at least 44px tall on a touch screen (the design system sizes)', async () => {
    await show(<ExportResults files={[gen('pdf')]} env={fake({ ua: UA.android, touch: 5, accepts: () => true })} />);
    expect(primary('pdf').className).toContain('pointer-coarse:h-11');
    expect(row('pdf').querySelector('button[aria-label^="More ways"]')!.className).toContain('pointer-coarse:size-11');
  });

  it('in Arabic the words are Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show(<ExportResults files={[gen('pdf')]} env={fake({ ua: UA.iosSafari, touch: 5, accepts: () => true })} />);
    expect(primary('pdf').textContent).toBe('مشاركة / حفظ في الملفات');
    await click(primary('pdf'));
    expect(statusOf('pdf')).toBe('تمت المشاركة.');
  });
});

describe('what happened is said under the file, and "shared" only counts when it was', () => {
  it('shared: a status line, and the checklist is told once', async () => {
    const onDelivered = vi.fn();
    const share = vi.fn(async () => undefined);
    await show(<ExportResults files={[gen('pdf')]} env={fake({ ua: UA.iosSafari, touch: 5, accepts: () => true, share })} onDelivered={onDelivered} />);
    expect(statusOf('pdf')).toBe('');
    await click(primary('pdf'));
    expect(share).toHaveBeenCalledTimes(1);
    expect(statusOf('pdf')).toBe('Shared.');
    expect(row('pdf').querySelector('p[role="status"]')!.getAttribute('aria-live')).toBe('polite');
    expect(onDelivered).toHaveBeenCalledTimes(1);
  });

  it('cancelled: says so and does NOT count as shared', async () => {
    const onDelivered = vi.fn();
    const share = vi.fn(async () => {
      throw Object.assign(new Error('closed'), { name: 'AbortError' });
    });
    await show(<ExportResults files={[gen('pdf')]} env={fake({ ua: UA.iosSafari, touch: 5, accepts: () => true, share })} onDelivered={onDelivered} />);
    await click(primary('pdf'));
    expect(statusOf('pdf')).toBe('Cancelled. Nothing was saved.');
    expect(onDelivered).not.toHaveBeenCalled();
    expect(clicked).toEqual([]);
  });

  it('a Save window that is closed does not count either; saving does', async () => {
    const onDelivered = vi.fn();
    let abort = true;
    const picker = vi.fn(async () => {
      if (abort) throw Object.assign(new Error('x'), { name: 'AbortError' });
      return { createWritable: async () => ({ write: async () => undefined, close: async () => undefined }) };
    });
    await show(<ExportResults files={[gen('pptx')]} env={fake({ ua: UA.desktopChrome, picker })} onDelivered={onDelivered} />);
    await click(primary('pptx'));
    expect(onDelivered).not.toHaveBeenCalled();
    abort = false;
    await click(primary('pptx'));
    expect(statusOf('pptx')).toBe('Saved.');
    expect(onDelivered).toHaveBeenCalledTimes(1);
  });

  it('a download says where to look', async () => {
    const onDelivered = vi.fn();
    await show(<ExportResults files={[gen('pdf')]} env={fake({ ua: UA.desktopFirefox })} onDelivered={onDelivered} />);
    await click(primary('pdf'));
    expect(clicked).toEqual(['Ali_CaseCapture.pdf']);
    expect(statusOf('pdf')).toBe('Downloaded. Look in your Downloads.');
    expect(onDelivered).toHaveBeenCalledTimes(1);
  });

  it('Android: Share of a file type the browser refuses becomes a download, with a visible note', async () => {
    const share = vi.fn(async () => undefined);
    await show(<ExportResults files={[gen('pptx')]} env={fake({ ua: UA.android, touch: 5, accepts: (m) => m === 'application/pdf', share })} />);
    await openMenu('pptx');
    expect(menuItems().map((m) => m.textContent)).toEqual(['Share']);
    await click(menuItem(/Share/));
    expect(share).not.toHaveBeenCalled();
    expect(clicked).toEqual(['Ali_CaseCapture.pptx']);
    expect(statusOf('pptx')).toBe('This device cannot share this kind of file, so it was downloaded. Look in your Downloads.');
  });

  it('the files\' addresses live while the results are shown and are revoked when the step is left', async () => {
    await show(<ExportResults files={[gen('pdf'), gen('pptx')]} env={fake({ ua: UA.desktopFirefox })} />);
    await click(primary('pdf'));
    await click(primary('pptx'));
    expect(liveUrlCount()).toBe(2);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    await act(async () => root!.unmount());
    root = null;
    expect(liveUrlCount()).toBe(0);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it('shows "made before your last changes" and the memory-only note when told', async () => {
    await show(<ExportResults files={[gen('pdf')]} env={fake({ ua: UA.desktopFirefox })} stale memoryOnly />);
    expect(host!.querySelector('[data-testid="results-stale"]')!.textContent).toContain('before your last changes');
    expect(host!.textContent).toContain('only kept while this page stays open');
  });
});

describe('Open web page', () => {
  it('on a phone it opens the in-app viewer with a Close button, not a new tab', async () => {
    const env = fake({ ua: UA.android, touch: 5, accepts: () => true });
    const onDelivered = vi.fn();
    await show(<ExportResults files={[gen('html')]} env={env} onDelivered={onDelivered} />);
    await openMenu('html');
    expect(menuItems().map((m) => m.textContent)).toEqual(['Open web page', 'Share']);
    await click(menuItem(/Open web page/));
    await settle(60);
    const viewer = document.querySelector<HTMLElement>('[data-html-viewer]')!;
    expect(viewer).toBeTruthy();
    const frame = viewer.querySelector('iframe')!;
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-popups allow-popups-to-escape-sandbox'); // links in the page open in a new tab
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(frame.getAttribute('srcdoc')).toContain('Hello page');
    expect(env.open).not.toHaveBeenCalled();
    expect(statusOf('html')).toBe('Opened.');
    expect(onDelivered).toHaveBeenCalledTimes(1);
    const close = [...viewer.querySelectorAll('button')].find((b) => b.textContent === 'Close')!;
    await click(close);
    await settle(300);
    expect(document.querySelector('[data-html-viewer]')).toBeNull();
  });

  it('on a desktop browser it opens a new tab', async () => {
    const env = fake({ ua: UA.desktopFirefox });
    await show(<ExportResults files={[gen('html')]} env={env} />);
    await openMenu('html');
    await click(menuItem(/Open web page/));
    expect(env.open).toHaveBeenCalledWith('blob:ui-1', '_blank', 'noopener');
    expect(document.querySelector('[data-html-viewer]')).toBeNull();
  });
});

describe('story pictures', () => {
  const stories = [story('cover', true), story('whatWeDid', false), story('clinic', false)];
  const consent = () => document.querySelector('[role="dialog"]');
  const btn = (label: string) => [...host!.querySelectorAll('button')].find((b) => b.textContent === label);

  it('a device that cannot share many files gets ONE zip, never a burst of downloads', async () => {
    const onShared = vi.fn();
    await show(<StoryResults stories={stories} onShared={onShared} env={fake({ ua: UA.desktopFirefox })} />);
    expect(btn('Share all')).toBeUndefined();
    await click(btn('Download all'));
    // the consent reminder first (one picture shows the patient)
    expect(consent()!.textContent).toContain('Make sure your patient agreed');
    expect(clicked).toEqual([]);
    await act(async () => void [...consent()!.querySelectorAll('button')].find((b) => b.textContent === 'My patient agreed')!.click());
    await settle(300);
    expect(clicked).toEqual(['Jane_stories.zip']);
    expect(host!.querySelector('[data-testid="story-results"] p[role="status"]')!.textContent).toContain('Downloaded');
    expect(onShared).toHaveBeenCalledTimes(1);
  });

  it('a device that can share them all offers Share all in one sheet', async () => {
    const share = vi.fn(async (_d: ShareData) => undefined);
    const onShared = vi.fn();
    await show(<StoryResults stories={[story('whatWeDid', false), story('clinic', false)]} onShared={onShared} env={fake({ ua: UA.iosSafari, touch: 5, accepts: () => true, share })} />);
    await click(btn('Share all'));
    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0]![0].files).toHaveLength(2);
    expect(consent()).toBeNull(); // no picture shows the patient: no reminder
    expect(host!.querySelector('[data-testid="story-results"] p[role="status"]')!.textContent).toBe('Shared.');
    expect(onShared).toHaveBeenCalledTimes(1);
  });

  it('cancelling the share sheet does not count as shared', async () => {
    const share = vi.fn(async () => {
      throw Object.assign(new Error('x'), { name: 'AbortError' });
    });
    const onShared = vi.fn();
    await show(<StoryResults stories={[story('clinic', false)]} onShared={onShared} env={fake({ ua: UA.iosSafari, touch: 5, accepts: () => true, share })} />);
    await click(btn('Share all'));
    expect(host!.querySelector('[data-testid="story-results"] p[role="status"]')!.textContent).toBe('Cancelled. Nothing was saved.');
    expect(onShared).not.toHaveBeenCalled();
  });
});

describe('the invite line is only for a real export', () => {
  it('is not drawn unless asked for (the export check page uses these results too), even with invites on', async () => {
    const { useReferral } = await import('@/features/referral/store');
    useReferral.setState({ load: vi.fn(async () => undefined), state: 'ready', data: { enabled: true, code: 'ACDEF34', link: 'http://x', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 } });
    try {
      await show(<ExportResults files={[gen('pptx')]} env={fake({ ua: UA.desktopFirefox })} />);
      expect(host!.querySelector('[data-testid="export-invite"]')).toBeNull();
      expect(host!.textContent).not.toContain('Happy with it');
    } finally {
      useReferral.getState().reset();
    }
  });
});

describe('anonymous count: the phone share sheet took an export', () => {
  const c = makeCase('case-1', 5000, { exportedAt: 4000 });

  it('counts export_share_sheet once (with the specialty) when the sheet took the file', async () => {
    const share = vi.fn(async () => undefined);
    await show(<ExportResults files={[gen('pdf')]} c={c} env={fake({ ua: UA.iosSafari, touch: 5, accepts: () => true, share })} />);
    await click(primary('pdf'));
    expect(track.mock.calls.filter((a) => (a as unknown[])[0] === 'export_share_sheet')).toEqual([['export_share_sheet', c.specialty]]);
  });

  it('counts nothing when the sheet was closed, when the file was downloaded instead, or on a plain download', async () => {
    const share = vi.fn(async () => {
      throw Object.assign(new Error('closed'), { name: 'AbortError' });
    });
    await show(<ExportResults files={[gen('pdf')]} c={c} env={fake({ ua: UA.iosSafari, touch: 5, accepts: () => true, share })} />);
    await click(primary('pdf'));
    await act(async () => root!.unmount());
    host!.remove();
    await show(<ExportResults files={[gen('pdf')]} c={c} env={fake({ ua: UA.desktopFirefox })} />);
    await click(primary('pdf'));
    expect(track).not.toHaveBeenCalled();
  });

  it('counts nothing on the export check page (no case)', async () => {
    await show(<ExportResults files={[gen('pdf')]} env={fake({ ua: UA.iosSafari, touch: 5, accepts: () => true, share: async () => undefined })} />);
    await click(primary('pdf'));
    expect(track).not.toHaveBeenCalled();
  });

  it('counts the story pictures shared in one sheet, once', async () => {
    await show(<StoryResults stories={[story('whatWeDid', false), story('clinic', false)]} onShared={vi.fn()} env={fake({ ua: UA.iosSafari, touch: 5, accepts: () => true, share: async () => undefined })} />);
    await click([...host!.querySelectorAll('button')].find((b) => b.textContent === 'Share all'));
    expect(track.mock.calls.filter((a) => (a as unknown[])[0] === 'export_share_sheet')).toHaveLength(1);
  });
});

