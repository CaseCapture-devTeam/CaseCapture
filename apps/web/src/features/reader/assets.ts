/**
 * Where the text reader's own files live, and the quiet "get ready for offline" download.
 *
 * The engine (worker script, core, language data) is served by the app itself under /ocr/ (copied from node_modules at build time
 * by vite.ocrAssets.ts), so nothing is fetched from a third-party host. These files are NOT part of the app's offline package
 * (the service worker's precache is all-or-nothing, and about 7 MB on a weak connection must not decide whether the whole app can
 * work offline): they are cached the first time they are used, and `prepareReaderOffline` fetches them quietly when the device is idle.
 */

/** Folder the engine files are served from. */
export const OCR_BASE = '/ocr/';
export const OCR_WORKER_FILE = 'worker.min.js';
/** The core with SIMD (fast; every current phone and desktop browser) and the plain one for old devices. Both include the engine's wasm. */
export const OCR_CORE_SIMD = 'tesseract-core-simd-lstm.wasm.js';
export const OCR_CORE_PLAIN = 'tesseract-core-lstm.wasm.js';
export const ocrLangFile = (lang: string) => `${lang}.traineddata.gz`;

let simdCache: Promise<boolean> | null = null;

/** Whether this browser runs WebAssembly SIMD. */
export function supportsSimd(): Promise<boolean> {
  simdCache ??= import('wasm-feature-detect').then((m) => m.simd()).catch(() => false);
  return simdCache;
}

/** The exact core file to load on this device (so the engine never asks for a build we do not ship). */
export async function ocrCoreFile(): Promise<string> {
  return (await supportsSimd()) ? OCR_CORE_SIMD : OCR_CORE_PLAIN;
}

interface NetworkInformationLike {
  saveData?: boolean;
}

export interface PrepareOptions {
  /** Replace `fetch` (tests). */
  fetchFn?: typeof fetch;
  /** Replace the wait for an idle moment (tests). */
  whenIdle?: () => Promise<void>;
  /** Language data to fetch. Default: English only (Arabic is fetched when it is first needed). */
  langs?: string[];
}

function idle(): Promise<void> {
  return new Promise((resolve) => {
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof ric === 'function') ric(() => resolve(), { timeout: 15_000 });
    else setTimeout(resolve, 4_000);
  });
}

let prepared = false;

/**
 * Quietly fetch the reader's files once the device is idle, so the service worker caches them and the reader also works with no
 * connection. Skipped when the dentist asked their browser to save data or the device is offline. Never throws, never repeats in one
 * session, and stops at the first failed download. Resolves with the files that were fetched.
 */
export async function prepareReaderOffline(opts: PrepareOptions = {}): Promise<string[]> {
  const fetched: string[] = [];
  try {
    if (prepared) return fetched;
    const nav = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { connection?: NetworkInformationLike });
    if (nav?.connection?.saveData || nav?.onLine === false) return fetched;
    const doFetch = opts.fetchFn ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
    if (!doFetch) return fetched;
    prepared = true;
    await (opts.whenIdle ?? idle)();
    const files = [OCR_WORKER_FILE, await ocrCoreFile(), ...(opts.langs ?? ['eng']).map(ocrLangFile)];
    for (const file of files) {
      const res = await doFetch(OCR_BASE + file);
      if (!res.ok) break;
      await res.arrayBuffer(); // read it through so the service worker finishes caching it
      fetched.push(file);
    }
  } catch {
    // quiet by design: the reader downloads what it needs when it is first used
  }
  return fetched;
}

/** Test hook: forget that the download already ran. */
export function resetPrepareForTests(): void {
  prepared = false;
  simdCache = null;
}
