import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { ensurePack, fileUrl, packEntries, packPath, MOTIONS, type PackEntry } from './htmlPack';
import { currentDot, scrollSignature, settle, watchErrors } from './htmlProbe';

/** Shared by the web-page specs (export-html.*.spec.ts): the pack of files, opening one, and moving through it with the keyboard. */

export const ENTRIES = packEntries();
export const entry = (key: string): PackEntry => ENTRIES.find((e) => e.key === key)!;
export const isFlowLike = (e: PackEntry): boolean => !e.key.includes('slides') && !e.key.includes('cinematic');
export const modeOf = (e: PackEntry): string => MOTIONS.find((m) => e.key.includes(`-${m}`)) ?? 'flow';

/**
 * The phone projects (Pixel 7, iPhone 14) run the same engines as the desktop Chromium and WebKit projects, so for the web-page files
 * they only repeat the main modes in both languages (the rest is the same code in the same engine).
 */
export const CORE = ['en-flow', 'en-slides', 'en-cinematic', 'ar-flow', 'ar-slides', 'ar-cinematic'];
const PHONE_PROJECTS = ['Pixel 7', 'iPhone 14'];
export const onPhoneProject = (testInfo: TestInfo): boolean => PHONE_PROJECTS.includes(testInfo.project.name);
/** Skip a page that a phone project does not repeat. Call first thing in a test. */
export function skipUnlessCore(testInfo: TestInfo, key: string): void {
  test.skip(onPhoneProject(testInfo) && !CORE.includes(key), 'the desktop project of the same engine covers this page');
}

/** Make sure the files of these pages exist before the tests of the file start (a `beforeAll`). */
export function preparePack(keys: readonly string[]): void {
  const wanted = ENTRIES.filter((e) => keys.includes(e.key));
  test.beforeAll(async ({ browser }, testInfo) => {
    test.setTimeout(900_000);
    await ensurePack(browser, testInfo, onPhoneProject(testInfo) ? wanted.filter((e) => CORE.includes(e.key)) : wanted);
  });
}

/** Open a page of the pack as a file and watch for errors from then on. */
export async function open(page: Page, e: PackEntry, testInfo: TestInfo): Promise<string[]> {
  const errors = watchErrors(page);
  await page.goto(fileUrl(packPath(testInfo, e.key)));
  await expect(page.locator('.sec').first()).toBeVisible();
  return errors;
}

/** Press a key until the lit dot moves on from `from` (a tall section scrolls first). Returns the dot afterwards. */
export async function step(page: Page, key: string, from: number): Promise<number> {
  for (let i = 0; i < 14; i++) {
    const before = await scrollSignature(page);
    await page.keyboard.press(key);
    await settle(page);
    if ((await currentDot(page)) !== from) break;
    // nothing moved at all (the end of the page): pressing more will not help
    if ((await scrollSignature(page)) === before) break;
  }
  return currentDot(page);
}
export const next = async (page: Page, rtl: boolean): Promise<number> => step(page, rtl ? 'ArrowLeft' : 'ArrowRight', await currentDot(page));
export const back = async (page: Page, rtl: boolean): Promise<number> => step(page, rtl ? 'ArrowRight' : 'ArrowLeft', await currentDot(page));

/**
 * Bring section i into view the way this mode does it: the scroll bar in the scrolling modes; in slides and cinematic the navigation dot
 * of that section (what a tap on the dots does; the keyboard path has its own tests, which step one section at a time).
 */
export async function visit(page: Page, e: PackEntry, i: number): Promise<void> {
  if (isFlowLike(e)) {
    await page.evaluate((idx) => document.querySelectorAll('.sec')[idx]!.scrollIntoView({ block: 'start' }), i);
    return;
  }
  await page.evaluate((idx) => (document.querySelectorAll('.dot')[idx] as HTMLElement).click(), i);
  await settle(page);
  expect(await currentDot(page), `section ${i} reached`).toBe(i);
}
