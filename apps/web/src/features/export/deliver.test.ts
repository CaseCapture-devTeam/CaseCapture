import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  STRATEGIES,
  copyText,
  detectPlatform,
  downloadFile,
  isDelivered,
  liveUrlCount,
  openFile,
  openMode,
  releaseAll,
  releaseFor,
  resolveStrategy,
  runAction,
  saveFile,
  shareFile,
  shareFiles,
  strategyKey,
  urlFor,
  zipFiles,
  type DeliverEnv,
  type DeliverFile,
  type InAppName,
} from './deliver';

/* ------------------------------ a fake device ------------------------------ */

const UA = {
  iosSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  iosInstalled: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1',
  ipadDesktopMode: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  desktopChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  desktopSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  desktopFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
  facebookIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0.0.0.0]',
  facebookAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/450.0.0.38.109;]',
  instagramAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 Instagram 320.0.0.0.0 Android (34/14; 420dpi)',
  tiktokAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 musical_ly_2023 BytedanceWebview/d8a21c6',
  lineAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 Line/14.0.0',
  wechatAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.47',
  snapchatIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Snapchat/12.0.0 (iPhone14,5)',
  androidWebView: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A.240305.019.A1; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36',
  iosWebView: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
} as const;

interface FakeOptions {
  ua: string;
  touch?: number;
  /** display-mode: standalone (Android / desktop installed) */
  standalone?: boolean;
  /** navigator.standalone (iOS home-screen app) */
  iosStandalone?: boolean;
  /** Which file types the share sheet accepts; undefined = the device has no share sheet. */
  accepts?: (mime: string) => boolean;
  share?: (data: ShareData) => Promise<void>;
  picker?: (o: object) => Promise<unknown>;
  dirPicker?: boolean;
}

function fake(o: FakeOptions): DeliverEnv {
  const nav: Record<string, unknown> = { userAgent: o.ua, maxTouchPoints: o.touch ?? 0, clipboard: undefined };
  if (o.iosStandalone) nav.standalone = true;
  if (o.accepts) {
    nav.canShare = (d: ShareData) => (d.files ?? []).every((f) => o.accepts!(f.type));
    nav.share = o.share ?? (async () => undefined);
  }
  const env: Record<string, unknown> = {
    navigator: nav,
    matchMedia: (q: string) => ({ matches: !!o.standalone && q.includes('standalone') }),
    document,
    open: vi.fn(),
  };
  if (o.picker) env.showSaveFilePicker = o.picker;
  if (o.dirPicker) env.showDirectoryPicker = async () => ({});
  return env as unknown as DeliverEnv;
}

const anyType = () => true;
const pdf = (): DeliverFile => ({ name: 'Case.pdf', mime: 'application/pdf', data: new Blob(['pdf'], { type: 'application/pdf' }) });
const pptx = (): DeliverFile => ({
  name: 'Case.pptx',
  mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  data: new Blob(['pptx'], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }),
});

let clicked: string[] = [];
let n = 0;
beforeEach(() => {
  clicked = [];
  n = 0;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push(this.download);
  });
  URL.createObjectURL = vi.fn(() => `blob:test-${++n}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  releaseAll();
  vi.restoreAllMocks();
});

/* ------------------------------ what device is this ------------------------------ */

describe('detectPlatform: the user-agent and capability matrix', () => {
  it('iPhone Safari tab', () => {
    const p = detectPlatform(fake({ ua: UA.iosSafari, touch: 5, accepts: anyType }));
    expect(p).toMatchObject({ os: 'ios', browser: 'safari', standalone: false, inApp: null, canSavePicker: false });
    expect(p.canShareFile('application/pdf', 'a.pdf')).toBe(true);
    expect(strategyKey(p)).toBe('ios-browser');
  });

  it('iPhone installed app (no "Safari" in its name, home-screen flag on)', () => {
    const p = detectPlatform(fake({ ua: UA.iosInstalled, touch: 5, iosStandalone: true, accepts: anyType }));
    expect(p).toMatchObject({ os: 'ios', standalone: true, inApp: null });
    expect(strategyKey(p)).toBe('ios-installed');
  });

  it('iPadOS that calls itself a Mac is an iPad', () => {
    expect(detectPlatform(fake({ ua: UA.ipadDesktopMode, touch: 5 })).os).toBe('ios');
    expect(detectPlatform(fake({ ua: UA.desktopSafari, touch: 0 })).os).toBe('desktop');
  });

  it('Chrome on an iPhone is an iPhone browser, not a web view', () => {
    const p = detectPlatform(fake({ ua: UA.iosChrome, touch: 5 }));
    expect(p).toMatchObject({ os: 'ios', browser: 'chromium', inApp: null });
  });

  it('Android Chrome, in a tab and installed', () => {
    const tab = detectPlatform(fake({ ua: UA.androidChrome, touch: 5, accepts: anyType }));
    expect(tab).toMatchObject({ os: 'android', browser: 'chromium', standalone: false, inApp: null });
    expect(strategyKey(tab)).toBe('android');
    const installed = detectPlatform(fake({ ua: UA.androidChrome, touch: 5, standalone: true, accepts: anyType }));
    expect(installed).toMatchObject({ os: 'android', standalone: true, inApp: null });
    expect(strategyKey(installed)).toBe('android');
  });

  it.each<[string, string, InAppName]>([
    ['Facebook on iPhone', UA.facebookIos, 'facebook'],
    ['Facebook on Android', UA.facebookAndroid, 'facebook'],
    ['Instagram', UA.instagramAndroid, 'instagram'],
    ['TikTok', UA.tiktokAndroid, 'tiktok'],
    ['Line', UA.lineAndroid, 'line'],
    ['WeChat', UA.wechatAndroid, 'wechat'],
    ['Snapchat', UA.snapchatIos, 'snapchat'],
    ['an Android WebView', UA.androidWebView, 'webview'],
    ['an iPhone web view', UA.iosWebView, 'webview'],
  ])('%s is an in-app browser (%s)', (_name, ua, app) => {
    const p = detectPlatform(fake({ ua, touch: 5, accepts: anyType, picker: async () => ({}) }));
    expect(p.inApp).toBe(app);
    expect(strategyKey(p)).toBe('in-app');
    // a "Save as" window never counts inside another app
    expect(p.canSavePicker).toBe(false);
  });

  it('desktop Chrome with a Save-as window, desktop Safari and Firefox without', () => {
    const chrome = detectPlatform(fake({ ua: UA.desktopChrome, picker: async () => ({}), dirPicker: true }));
    expect(chrome).toMatchObject({ os: 'desktop', browser: 'chromium', canSavePicker: true, canPickFolder: true });
    expect(strategyKey(chrome)).toBe('desktop-save');
    const safari = detectPlatform(fake({ ua: UA.desktopSafari }));
    expect(safari).toMatchObject({ os: 'desktop', browser: 'safari', canSavePicker: false, canPickFolder: false });
    expect(strategyKey(safari)).toBe('desktop-download');
    const ff = detectPlatform(fake({ ua: UA.desktopFirefox }));
    expect(ff).toMatchObject({ os: 'desktop', browser: 'firefox' });
    expect(strategyKey(ff)).toBe('desktop-download');
  });

  it('a share sheet that is missing, or throws, means "cannot share"', () => {
    expect(detectPlatform(fake({ ua: UA.desktopFirefox })).canShareFile('application/pdf', 'a.pdf')).toBe(false);
    const env = fake({ ua: UA.androidChrome, accepts: anyType });
    (env.navigator as unknown as { canShare: () => boolean }).canShare = () => {
      throw new Error('nope');
    };
    expect(detectPlatform(env).canShareFile('application/pdf', 'a.pdf')).toBe(false);
  });
});

/* ------------------------------ the table ------------------------------ */

describe('the strategy table', () => {
  const only = (types: string[]) => (m: string) => types.includes(m);

  it('has one row per kind of device, each with a primary action', () => {
    expect(Object.keys(STRATEGIES).sort()).toEqual(['android', 'desktop-download', 'desktop-save', 'in-app', 'ios-browser', 'ios-installed']);
  });

  it('desktop Chromium: Save first, Download (and Share when possible) in More', () => {
    const p = detectPlatform(fake({ ua: UA.desktopChrome, picker: async () => ({}), accepts: anyType }));
    expect(resolveStrategy(p, pdf())).toEqual({ key: 'desktop-save', primary: 'save', more: ['download', 'share'] });
    const noShare = detectPlatform(fake({ ua: UA.desktopChrome, picker: async () => ({}) }));
    expect(resolveStrategy(noShare, pdf()).more).toEqual(['download']);
  });

  it('desktop Safari and Firefox: Download, nothing else unless the device can share', () => {
    expect(resolveStrategy(detectPlatform(fake({ ua: UA.desktopFirefox })), pdf())).toEqual({ key: 'desktop-download', primary: 'download', more: [] });
  });

  it('Android: Download first with Share beside it, even when the browser may refuse the file type', () => {
    const p = detectPlatform(fake({ ua: UA.androidChrome, accepts: only(['application/pdf']) }));
    expect(resolveStrategy(p, pdf())).toMatchObject({ primary: 'download', more: ['share'] });
    expect(resolveStrategy(p, pptx())).toMatchObject({ primary: 'download', more: ['share'] });
  });

  it('iPhone Safari tab: Share first, Download in More; the installed app the same', () => {
    const tab = detectPlatform(fake({ ua: UA.iosSafari, touch: 5, accepts: anyType }));
    expect(resolveStrategy(tab, pdf())).toEqual({ key: 'ios-browser', primary: 'share', more: ['download'] });
    const app = detectPlatform(fake({ ua: UA.iosInstalled, touch: 5, iosStandalone: true, accepts: anyType }));
    expect(resolveStrategy(app, pdf())).toEqual({ key: 'ios-installed', primary: 'share', more: ['download'] });
  });

  it('a share sheet that cannot take the file at all makes Download the main button', () => {
    const p = detectPlatform(fake({ ua: UA.iosSafari, touch: 5, accepts: () => false }));
    expect(resolveStrategy(p, pdf())).toEqual({ key: 'ios-browser', primary: 'download', more: [] });
  });

  it('in an in-app browser: Share when the device can, else Download', () => {
    expect(resolveStrategy(detectPlatform(fake({ ua: UA.facebookIos, touch: 5, accepts: anyType })), pdf())).toMatchObject({ key: 'in-app', primary: 'share', more: ['download'] });
    expect(resolveStrategy(detectPlatform(fake({ ua: UA.facebookIos, touch: 5 })), pdf())).toMatchObject({ key: 'in-app', primary: 'download', more: [] });
  });

  it('web pages open in a tab on a desktop browser and in the in-app viewer everywhere else', () => {
    expect(openMode(detectPlatform(fake({ ua: UA.desktopChrome })))).toBe('tab');
    expect(openMode(detectPlatform(fake({ ua: UA.desktopChrome, standalone: true })))).toBe('viewer');
    expect(openMode(detectPlatform(fake({ ua: UA.androidChrome, touch: 5 })))).toBe('viewer');
    expect(openMode(detectPlatform(fake({ ua: UA.iosSafari, touch: 5 })))).toBe('viewer');
    expect(openMode(detectPlatform(fake({ ua: UA.facebookAndroid, touch: 5 })))).toBe('viewer');
  });
});

/* ------------------------------ the actions ------------------------------ */

describe('shareFile', () => {
  it('shares through the sheet', async () => {
    const share = vi.fn(async () => undefined);
    const r = await shareFile(pdf(), fake({ ua: UA.iosSafari, touch: 5, accepts: anyType, share }));
    expect(r).toEqual({ how: 'shared' });
    expect(share).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual([]);
  });

  it('a file type the device refuses is downloaded instead, and the answer says so', async () => {
    const share = vi.fn(async () => undefined);
    const env = fake({ ua: UA.androidChrome, touch: 5, accepts: (m) => m === 'application/pdf', share });
    const r = await shareFile(pptx(), env);
    expect(r).toEqual({ how: 'downloaded', hint: 'exportDelivery.hint.shareFallback' });
    expect(share).not.toHaveBeenCalled();
    expect(clicked).toEqual(['Case.pptx']);
  });

  it('a device with no share sheet downloads and says so', async () => {
    const r = await shareFile(pdf(), fake({ ua: UA.desktopFirefox }));
    expect(r).toEqual({ how: 'downloaded', hint: 'exportDelivery.hint.shareFallback' });
  });

  it('closing the sheet is "cancelled" and downloads nothing', async () => {
    const share = vi.fn(async () => {
      throw Object.assign(new Error('closed'), { name: 'AbortError' });
    });
    const r = await shareFile(pdf(), fake({ ua: UA.iosSafari, touch: 5, accepts: anyType, share }));
    expect(r).toEqual({ how: 'cancelled' });
    expect(clicked).toEqual([]);
    expect(isDelivered(r)).toBe(false);
  });

  it('any other sharing error falls back to a download', async () => {
    const share = vi.fn(async () => {
      throw Object.assign(new Error('blocked'), { name: 'NotAllowedError' });
    });
    const r = await shareFile(pdf(), fake({ ua: UA.androidChrome, touch: 5, accepts: anyType, share }));
    expect(r).toMatchObject({ how: 'downloaded', hint: 'exportDelivery.hint.shareFallback' });
    expect(clicked).toEqual(['Case.pdf']);
  });
});

describe('shareFiles', () => {
  const files = [pdf(), { ...pdf(), name: 'B.pdf' }];
  it('shares them all in one sheet', async () => {
    const share = vi.fn(async (_d: ShareData) => undefined);
    expect(await shareFiles(files, fake({ ua: UA.iosSafari, touch: 5, accepts: anyType, share }))).toEqual({ how: 'shared' });
    expect(share.mock.calls[0]![0].files).toHaveLength(2);
  });
  it('never downloads by itself: it reports that it could not', async () => {
    expect(await shareFiles(files, fake({ ua: UA.desktopFirefox }))).toEqual({ how: 'failed', hint: 'exportDelivery.hint.shareManyFailed' });
    expect(clicked).toEqual([]);
  });
  it('cancel is cancel', async () => {
    const share = async () => {
      throw Object.assign(new Error('x'), { name: 'AbortError' });
    };
    expect(await shareFiles(files, fake({ ua: UA.iosSafari, touch: 5, accepts: anyType, share }))).toEqual({ how: 'cancelled' });
  });
});

describe('saveFile', () => {
  it('writes the file where the dentist chose, with the right type in the dialog', async () => {
    const write = vi.fn(async () => undefined);
    const close = vi.fn(async () => undefined);
    const picker = vi.fn(async (_o: object) => ({ createWritable: async () => ({ write, close }) }));
    const r = await saveFile(pptx(), fake({ ua: UA.desktopChrome, picker }));
    expect(r).toEqual({ how: 'saved' });
    expect(picker.mock.calls[0]![0]).toMatchObject({ suggestedName: 'Case.pptx', types: [{ accept: { [pptx().mime]: ['.pptx'] } }] });
    expect(write).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual([]);
  });

  it('closing the Save window is "cancelled", not a download', async () => {
    const picker = vi.fn(async () => {
      throw Object.assign(new Error('x'), { name: 'AbortError' });
    });
    expect(await saveFile(pdf(), fake({ ua: UA.desktopChrome, picker }))).toEqual({ how: 'cancelled' });
    expect(clicked).toEqual([]);
  });

  it('a window the browser refuses falls back to a download', async () => {
    const picker = vi.fn(async () => {
      throw Object.assign(new Error('x'), { name: 'SecurityError' });
    });
    expect(await saveFile(pdf(), fake({ ua: UA.desktopChrome, picker }))).toEqual({ how: 'downloaded' });
    expect(clicked).toEqual(['Case.pdf']);
  });

  it('without a Save window it downloads', async () => {
    expect(await saveFile(pdf(), fake({ ua: UA.desktopSafari }))).toEqual({ how: 'downloaded' });
  });
});

describe('downloadFile hints', () => {
  it('says plainly where to look on iPhone, and warns where downloads are often ignored', () => {
    expect(downloadFile(pdf(), fake({ ua: UA.iosSafari, touch: 5 }))).toEqual({ how: 'downloaded', hint: 'exportDelivery.hint.downloadedIos' });
    expect(downloadFile(pdf(), fake({ ua: UA.iosInstalled, touch: 5, iosStandalone: true }))).toEqual({ how: 'downloaded', hint: 'exportDelivery.hint.downloadMaybe' });
    expect(downloadFile(pdf(), fake({ ua: UA.facebookAndroid, touch: 5 }))).toEqual({ how: 'downloaded', hint: 'exportDelivery.hint.downloadMaybe' });
    expect(downloadFile(pdf(), fake({ ua: UA.desktopChrome }))).toEqual({ how: 'downloaded' });
  });

  it('keeps the address alive after the click (no timer race)', () => {
    vi.useFakeTimers();
    downloadFile(pdf(), fake({ ua: UA.desktopChrome }));
    vi.advanceTimersByTime(60_000);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    expect(liveUrlCount()).toBe(1);
    vi.useRealTimers();
  });
});

describe('openFile and runAction', () => {
  it('opens a new tab without giving the page a handle on the app', () => {
    const env = fake({ ua: UA.desktopChrome });
    expect(openFile(pdf(), env)).toEqual({ how: 'opened' });
    expect(env.open).toHaveBeenCalledWith('blob:test-1', '_blank', 'noopener');
  });

  it('runAction never throws: a crash is a "failed" answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const env = fake({ ua: UA.desktopChrome });
    (env as unknown as { open: () => void }).open = () => {
      throw new Error('boom');
    };
    expect(await runAction('open', pdf(), env)).toEqual({ how: 'failed' });
  });
});

describe('the address registry', () => {
  it('gives one address per file, keeps it, and revokes it on release', () => {
    const a = pdf();
    const b = pptx();
    const ua = urlFor(a);
    expect(urlFor(a)).toBe(ua);
    const ub = urlFor(b);
    expect(ub).not.toBe(ua);
    expect(liveUrlCount()).toBe(2);
    releaseFor([a]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(ua);
    expect(liveUrlCount()).toBe(1);
    expect(urlFor(a)).not.toBe(ua); // asked again after release: a fresh address
    releaseAll();
    expect(liveUrlCount()).toBe(0);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3);
  });
});

describe('zipFiles and copyText', () => {
  it('makes one zip with every picture inside', async () => {
    const zip = await zipFiles([{ name: 'a.png', mime: 'image/png', data: new Blob(['aaa']) }, { name: 'b.png', mime: 'image/png', data: new Blob(['bbbb']) }], 'Jane_stories.zip');
    expect(zip).toMatchObject({ name: 'Jane_stories.zip', mime: 'application/zip' });
    const { default: JSZip } = await import('jszip');
    const buf = await new Promise<ArrayBuffer>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result as ArrayBuffer);
      r.onerror = () => rej(r.error);
      r.readAsArrayBuffer(zip.data);
    });
    const loaded = await JSZip.loadAsync(buf);
    expect(Object.keys(loaded.files).sort()).toEqual(['a.png', 'b.png']);
  });

  it('copies with the clipboard, or the old way when it is missing', async () => {
    const writeText = vi.fn(async () => undefined);
    const env = fake({ ua: UA.desktopChrome });
    (env.navigator as unknown as { clipboard: unknown }).clipboard = { writeText };
    expect(await copyText('hello', env)).toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
    const old = fake({ ua: UA.desktopChrome });
    (document as unknown as { execCommand: () => boolean }).execCommand = () => true;
    expect(await copyText('hello', old)).toBe(true);
    (document as unknown as { execCommand: () => boolean }).execCommand = () => false;
    expect(await copyText('hello', old)).toBe(false);
  });
});
