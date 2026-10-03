import { isIos, isStandalone } from '@/features/install/store';

/**
 * Getting a finished file out of the app and onto the dentist's device. Phones, tablets, desktops and the browsers inside other apps
 * all behave differently, so this module (1) works out what the device can do, (2) picks the main action for it from a plain table
 * that is easy to tune after trying real devices, and (3) runs the actions and ALWAYS says what happened (`DeliverResult`), so the
 * screen never leaves the dentist wondering whether a file arrived.
 *
 * Nothing here touches the charge or the build: it only works on files that already exist.
 */

/** Anything that can be delivered: an export file or a story picture. */
export interface DeliverFile {
  name: string;
  mime: string;
  data: Blob;
}

export type OsName = 'ios' | 'android' | 'desktop';
export type InAppName = 'facebook' | 'instagram' | 'tiktok' | 'line' | 'wechat' | 'snapchat' | 'webview';
export type BrowserKind = 'chromium' | 'safari' | 'firefox' | 'other';

export interface Platform {
  os: OsName;
  browser: BrowserKind;
  /** Running as the installed app (home-screen icon / desktop app window). */
  standalone: boolean;
  /** The browser inside another app (Facebook, Instagram...), or null in a normal browser. */
  inApp: InAppName | null;
  /** This device's share sheet accepts a file of this type. */
  canShareFile: (mime: string, name: string) => boolean;
  /** Several files at once. */
  canShareFiles: (files: readonly Pick<DeliverFile, 'mime' | 'name'>[]) => boolean;
  /** "Save as..." dialog available (desktop Chromium). */
  canSavePicker: boolean;
  /** "Pick a folder" dialog available (desktop Chromium). */
  canPickFolder: boolean;
}

/** The parts of `window` this module reads: a plain object stands in for it in tests. */
export interface DeliverEnv {
  navigator: Navigator;
  matchMedia: Window['matchMedia'];
  document?: Document;
  open?: Window['open'];
  showSaveFilePicker?: (options?: object) => Promise<FileSystemFileHandle>;
  showDirectoryPicker?: (options?: object) => Promise<FileSystemDirectoryHandle>;
}

const defaultEnv = (): DeliverEnv => window as unknown as DeliverEnv;

/** The words that give away "this page is inside another app". Data, so a new app is one more line. */
export const IN_APP_TOKENS: readonly { name: InAppName; test: RegExp }[] = [
  { name: 'instagram', test: /Instagram/i },
  { name: 'facebook', test: /FBAN|FBAV|FB_IAB|FBIOS|FB4A/ },
  { name: 'tiktok', test: /musical_ly|BytedanceWebview|TikTok|trill_/i },
  { name: 'line', test: /\bLine\// },
  { name: 'wechat', test: /MicroMessenger/ },
  { name: 'snapchat', test: /Snapchat/i },
  { name: 'webview', test: /WhatsApp|Telegram|\bGSA\/|; wv\)/ },
];

export function detectInApp(ua: string, os: OsName, standalone: boolean): InAppName | null {
  for (const t of IN_APP_TOKENS) if (t.test.test(ua)) return t.name;
  // An Android WebView says "Version/4.0" next to Chrome; a normal Chrome never does.
  if (os === 'android' && /Version\/\d+\.\d+/.test(ua) && /Chrome\/\d+/.test(ua)) return 'webview';
  // An iPhone page with no "Safari" in its name and no other browser's name is a web view (the installed app is exempt: it has no Safari token either).
  if (os === 'ios' && !standalone && /AppleWebKit/.test(ua) && !/Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua)) return 'webview';
  return null;
}

function browserOf(ua: string): BrowserKind {
  if (/Firefox|FxiOS/.test(ua)) return 'firefox';
  if (/Chrome|Chromium|CriOS|Edg|OPR|SamsungBrowser/.test(ua)) return 'chromium';
  if (/Safari/.test(ua)) return 'safari';
  return 'other';
}

/** What this device is and what it can do. Safe to call anywhere; reads nothing but the browser's own description of itself. */
export function detectPlatform(win: DeliverEnv = defaultEnv()): Platform {
  const nav = win.navigator;
  const ua = nav.userAgent ?? '';
  const os: OsName = isIos(ua, nav.maxTouchPoints ?? 0) ? 'ios' : /Android/.test(ua) ? 'android' : 'desktop';
  const standalone = isStandalone(win);
  const inApp = detectInApp(ua, os, standalone);
  const canShareList = (files: { mime: string; name: string }[]): boolean => {
    if (typeof nav.canShare !== 'function' || typeof nav.share !== 'function') return false;
    try {
      return nav.canShare({ files: files.map((f) => new File([''], f.name, { type: f.mime })) });
    } catch {
      return false;
    }
  };
  return {
    os,
    browser: browserOf(ua),
    standalone,
    inApp,
    canShareFile: (mime, name) => canShareList([{ mime, name }]),
    canShareFiles: (files) => files.length > 0 && canShareList(files.map((f) => ({ mime: f.mime, name: f.name }))),
    canSavePicker: !inApp && typeof win.showSaveFilePicker === 'function',
    canPickFolder: !inApp && typeof win.showDirectoryPicker === 'function',
  };
}

/* ------------------------------ what each device does ------------------------------ */

export type Action = 'save' | 'share' | 'download' | 'open';
export type StrategyKey = 'desktop-save' | 'desktop-download' | 'android' | 'ios-browser' | 'ios-installed' | 'in-app';

interface Strategy {
  /** The one big button. */
  primary: Action;
  /** Used instead of the primary when the device's share sheet cannot take the file at all. */
  primaryFallback?: Action;
  /** Everything else, in the "More" menu. `supported`: only when the device can do it; `always`: shown even if the device may refuse (the answer then says so). */
  more: readonly { action: Action; when: 'always' | 'supported' }[];
}

/**
 * THE TABLE. Change a row here to change what a kind of device offers; nothing else needs to move.
 *  - desktop-save: desktop Chromium (Chrome, Edge): a real "Save as" window.
 *  - desktop-download: desktop Safari and Firefox: a normal download.
 *  - android: browser or installed app: download first; Share is there too (Chrome refuses some file types, then it downloads and says so).
 *  - ios-browser / ios-installed: iPhone and iPad: Share first ("Save to Files" is in the sheet); an installed iPhone app often ignores downloads.
 *  - in-app: the browser inside another app: nothing is reliable there; Share when the device can, else download.
 */
export const STRATEGIES: Readonly<Record<StrategyKey, Strategy>> = {
  'desktop-save': { primary: 'save', more: [{ action: 'download', when: 'always' }, { action: 'share', when: 'supported' }] },
  'desktop-download': { primary: 'download', more: [{ action: 'share', when: 'supported' }] },
  android: { primary: 'download', more: [{ action: 'share', when: 'always' }] },
  'ios-browser': { primary: 'share', primaryFallback: 'download', more: [{ action: 'download', when: 'always' }] },
  'ios-installed': { primary: 'share', primaryFallback: 'download', more: [{ action: 'download', when: 'always' }] },
  'in-app': { primary: 'share', primaryFallback: 'download', more: [{ action: 'download', when: 'always' }] },
};

export function strategyKey(p: Platform): StrategyKey {
  if (p.inApp) return 'in-app';
  if (p.os === 'ios') return p.standalone ? 'ios-installed' : 'ios-browser';
  if (p.os === 'android') return 'android';
  return p.canSavePicker ? 'desktop-save' : 'desktop-download';
}

export interface ResolvedStrategy {
  key: StrategyKey;
  primary: Action;
  /** The "More" menu (never repeats the primary; "open" is added by the screen for web pages). */
  more: Action[];
}

/** The table, applied to one file on one device. */
export function resolveStrategy(p: Platform, file: Pick<DeliverFile, 'mime' | 'name'>): ResolvedStrategy {
  const key = strategyKey(p);
  const row = STRATEGIES[key];
  let primary = row.primary;
  if (primary === 'share' && !p.canShareFile(file.mime, file.name) && row.primaryFallback) primary = row.primaryFallback;
  const more: Action[] = [];
  for (const m of row.more) {
    if (m.action === primary) continue;
    if (m.action === 'share' && m.when === 'supported' && !p.canShareFile(file.mime, file.name)) continue;
    more.push(m.action);
  }
  return { key, primary, more };
}

/** Where a web page opens: a new tab on a desktop browser, an in-app full-screen viewer everywhere else (phones, tablets, the installed app). */
export function openMode(p: Platform): 'tab' | 'viewer' {
  return p.os === 'desktop' && !p.standalone && !p.inApp ? 'tab' : 'viewer';
}

/* ------------------------------ results ------------------------------ */

export type DeliverHow = 'saved' | 'shared' | 'downloaded' | 'opened' | 'cancelled' | 'failed';
export interface DeliverResult {
  how: DeliverHow;
  /** An extra sentence for the screen, as an i18n key (`exportDelivery.hint.*`). */
  hint?: string;
}

/** The dentist really took the file (or at least the device accepted it): the point where the checklist step "shared" counts. */
export const isDelivered = (r: DeliverResult): boolean => r.how === 'saved' || r.how === 'shared' || r.how === 'downloaded' || r.how === 'opened';

const isAbort = (e: unknown): boolean => (e as { name?: string } | null)?.name === 'AbortError';
const toFile = (f: DeliverFile): File => new File([f.data], f.name, { type: f.mime || f.data.type });

/* ------------------------------ web addresses of the files ------------------------------ */

const urls = new Map<Blob, string>();

/** The temporary address of a file. It stays valid until `releaseFor` / `releaseAll`, so a download or a viewer never races a timer. */
export function urlFor(file: Pick<DeliverFile, 'data'> | Blob): string {
  const blob = file instanceof Blob ? file : file.data;
  let url = urls.get(blob);
  if (!url) {
    url = URL.createObjectURL(blob);
    urls.set(blob, url);
  }
  return url;
}

/** Forget the addresses of these files (the results were replaced, or the step was left). */
export function releaseFor(files: readonly (Pick<DeliverFile, 'data'> | Blob)[]): void {
  for (const f of files) {
    const blob = f instanceof Blob ? f : f.data;
    const url = urls.get(blob);
    if (url) {
      URL.revokeObjectURL(url);
      urls.delete(blob);
    }
  }
}

export function releaseAll(): void {
  for (const url of urls.values()) URL.revokeObjectURL(url);
  urls.clear();
}

/** How many addresses are alive (tests). */
export const liveUrlCount = (): number => urls.size;

/* ------------------------------ actions ------------------------------ */

/** A plain download. Nothing tells us whether it worked, so on devices known to swallow downloads the answer carries a hint. */
export function downloadFile(file: DeliverFile, env: DeliverEnv = defaultEnv()): DeliverResult {
  const doc = env.document ?? document;
  const a = doc.createElement('a');
  a.href = urlFor(file);
  a.download = file.name;
  a.rel = 'noopener';
  a.style.display = 'none';
  doc.body.appendChild(a);
  a.click();
  a.remove();
  const p = detectPlatform(env);
  if (p.inApp || (p.os === 'ios' && p.standalone)) return { how: 'downloaded', hint: 'exportDelivery.hint.downloadMaybe' };
  if (p.os === 'ios') return { how: 'downloaded', hint: 'exportDelivery.hint.downloadedIos' };
  return { how: 'downloaded' };
}

/** "Save as..." on desktop Chromium; any other browser (or a refusal that is not a cancel) downloads instead. */
export async function saveFile(file: DeliverFile, env: DeliverEnv = defaultEnv()): Promise<DeliverResult> {
  const picker = env.showSaveFilePicker;
  if (typeof picker !== 'function') return downloadFile(file, env);
  try {
    const dot = file.name.lastIndexOf('.');
    const ext = dot > 0 ? file.name.slice(dot) : '';
    const handle = await picker.call(env, {
      suggestedName: file.name,
      types: file.mime && ext ? [{ description: file.name, accept: { [file.mime]: [ext] } }] : undefined,
    });
    const w = await handle.createWritable();
    await w.write(file.data);
    await w.close();
    return { how: 'saved' };
  } catch (e) {
    if (isAbort(e)) return { how: 'cancelled' };
    return downloadFile(file, env);
  }
}

/** The phone's share sheet. A device that cannot share this kind of file downloads it, and the answer says so. */
export async function shareFile(file: DeliverFile, env: DeliverEnv = defaultEnv()): Promise<DeliverResult> {
  const nav = env.navigator;
  try {
    const f = toFile(file);
    if (typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [f] })) {
      await nav.share({ files: [f], title: file.name });
      return { how: 'shared' };
    }
  } catch (e) {
    if (isAbort(e)) return { how: 'cancelled' };
  }
  const res = downloadFile(file, env);
  return { how: res.how, hint: 'exportDelivery.hint.shareFallback' };
}

/** Several files in one share sheet. Never downloads by itself: a caller that wants a fallback checks `Platform.canShareFiles` first. */
export async function shareFiles(files: readonly DeliverFile[], env: DeliverEnv = defaultEnv()): Promise<DeliverResult> {
  const nav = env.navigator;
  try {
    const list = files.map(toFile);
    if (list.length && typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: list })) {
      await nav.share({ files: list });
      return { how: 'shared' };
    }
  } catch (e) {
    if (isAbort(e)) return { how: 'cancelled' };
  }
  return { how: 'failed', hint: 'exportDelivery.hint.shareManyFailed' };
}

/** Open a web page in a new tab (desktop). Phones and the installed app use the in-app viewer instead (see `openMode`). */
export function openFile(file: DeliverFile, env: DeliverEnv = defaultEnv()): DeliverResult {
  const open = env.open ?? window.open.bind(window);
  open(urlFor(file), '_blank', 'noopener');
  return { how: 'opened' };
}

/** Run one action of the table. Never throws: a failure is a `failed` answer. */
export async function runAction(action: Action, file: DeliverFile, env: DeliverEnv = defaultEnv()): Promise<DeliverResult> {
  try {
    switch (action) {
      case 'save':
        return await saveFile(file, env);
      case 'share':
        return await shareFile(file, env);
      case 'download':
        return downloadFile(file, env);
      case 'open':
        return openFile(file, env);
    }
  } catch (e) {
    console.error(e);
    return { how: 'failed' };
  }
}

/** Several files as ONE zip (instead of a burst of downloads): used for the story pictures. PNG pictures are already compressed, so the zip only stores them. */
export async function zipFiles(files: readonly DeliverFile[], zipName: string): Promise<DeliverFile> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  for (const f of files) zip.file(f.name, f.data);
  const data = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  return { name: zipName, mime: 'application/zip', data };
}

/** Put text on the clipboard (the in-app guard's "Copy link", the check report). True when it worked. */
export async function copyText(text: string, env: DeliverEnv = defaultEnv()): Promise<boolean> {
  try {
    if (env.navigator.clipboard?.writeText) {
      await env.navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the old way */
  }
  try {
    const doc = env.document ?? document;
    const ta = doc.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    doc.body.appendChild(ta);
    ta.select();
    const ok = doc.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
