import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Browser, TestInfo } from '@playwright/test';
import { downloadFile, runCheck } from './check';
import { mockApi } from './mockApi';
import { signIn } from './test';
import { ED25519_SHIM } from './ed25519Shim';

/**
 * The web-page files the HTML specs open. Each one is made by the REAL export in this very browser engine (the export check page with a
 * look in the address), taken out with the Download button and kept on disk for the rest of the run. Several workers share the work:
 * each claims a file with a lock folder, makes it, and waits for the ones the others are making.
 */

export interface PackEntry {
  /** Short name used in test titles. */
  key: string;
  lang: 'en' | 'ar';
  /** The look, as the check page's address takes it. */
  query: string;
}

export const MOTIONS = ['flow', 'slides', 'cinematic', 'kinetic', 'parallax', 'reveal', 'rise', 'tilt'] as const;
export type Motion = (typeof MOTIONS)[number];

/** The pages of the pack: every web-page mode in English, the three main modes in Arabic, and a light web style. */
export function packEntries(): PackEntry[] {
  const entries: PackEntry[] = [];
  for (const m of MOTIONS) entries.push({ key: `en-${m}`, lang: 'en', query: `motion=${m}&ba=1` });
  for (const m of ['flow', 'slides', 'cinematic'] as const) entries.push({ key: `ar-${m}`, lang: 'ar', query: `motion=${m}&ba=1` });
  // a light web style (the default is dark)
  entries.push({ key: 'en-flow-ivory', lang: 'en', query: 'motion=flow&istyle=ivory&ba=1' });
  entries.push({ key: 'ar-flow-ivory', lang: 'ar', query: 'motion=flow&istyle=ivory&ba=1' });
  return entries;
}

const packDir = (testInfo: TestInfo) => join(testInfo.project.outputDir, 'html-pack', testInfo.project.name.replace(/[^a-z0-9]+/gi, '-'));
export const packPath = (testInfo: TestInfo, key: string): string => join(packDir(testInfo), `${key}.html`);
export const fileUrl = (path: string): string => pathToFileURL(path).href;

const VIEW = ['viewport', 'userAgent', 'deviceScaleFactor', 'isMobile', 'hasTouch', 'locale'] as const;
const LOCK_STALE_MS = 5 * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Claim a file to make: true when this worker now owns it (a lock folder older than a few minutes belongs to a worker that died). */
function claim(lock: string): boolean {
  try {
    mkdirSync(lock);
    return true;
  } catch {
    try {
      if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) {
        rmSync(lock, { recursive: true, force: true });
        mkdirSync(lock);
        return true;
      }
    } catch {
      /* somebody else got there first */
    }
    return false;
  }
}

/** Make every wanted file of the pack that is not on disk yet (sharing the work with the other workers). Call from a `beforeAll`. */
export async function ensurePack(browser: Browser, testInfo: TestInfo, entries: PackEntry[]): Promise<void> {
  mkdirSync(packDir(testInfo), { recursive: true });
  const missing = () => entries.filter((e) => !existsSync(packPath(testInfo, e.key)));
  let context: Awaited<ReturnType<Browser['newContext']>> | null = null;
  let page: import('@playwright/test').Page | null = null;
  const deadline = Date.now() + 12 * 60_000;
  try {
    while (missing().length > 0 && Date.now() < deadline) {
      const mine = missing().find((e) => claim(`${packPath(testInfo, e.key)}.lock`));
      if (!mine) {
        await sleep(1_000);
        continue;
      }
      const lock = `${packPath(testInfo, mine.key)}.lock`;
      try {
        if (!page) {
          const use = testInfo.project.use as Record<string, unknown>;
          const options: Record<string, unknown> = { baseURL: use.baseURL, acceptDownloads: true, serviceWorkers: 'block', javaScriptEnabled: true };
          for (const k of VIEW) if (use[k] !== undefined) options[k] = use[k];
          context = await browser.newContext(options);
          await context.addInitScript(ED25519_SHIM);
          await mockApi(context);
          page = await context.newPage();
          await signIn(page);
        }
        await runCheck(page, { lang: mine.lang, query: mine.query });
        const tmp = `${packPath(testInfo, mine.key)}.part`;
        await downloadFile(page, 'html', tmp);
        renameSync(tmp, packPath(testInfo, mine.key));
      } finally {
        rmSync(lock, { recursive: true, force: true });
      }
    }
    const left = missing();
    if (left.length > 0) throw new Error(`the web pages ${left.map((e) => e.key).join(', ')} could not be made`);
  } finally {
    await context?.close();
  }
}
