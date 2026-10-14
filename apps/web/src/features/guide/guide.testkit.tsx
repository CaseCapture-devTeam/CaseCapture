/** Small helpers for the guide's component tests. Never imported by app code. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach } from 'vitest';
import i18n from '@/i18n';
import { closeUserDb, openUserDb } from '@/storage/db';
import { setMotionSetting } from '@/features/motion/motion';
import { GuideButton, type GuideVariant } from './GuideButton';
import type { GuideId } from './guides';

let root: Root | null = null;
let host: HTMLElement | null = null;

export const REDUCE_QUERY = '(prefers-reduced-motion: reduce)';
const original = window.matchMedia;

/** Make the browser say whether the phone asks for less motion (this alone only gives the GENTLE mode, which still moves). */
export function setOsReducedMotion(reduce: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduce && query === REDUCE_QUERY,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

/** Motion set to Off (true) or back to Auto (false): the only way the app stands still. */
export function setReducedMotion(off: boolean) {
  setMotionSetting(off ? 'off' : 'auto', { fromAccount: true });
}

export function setupGuideTests(dbName: string) {
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    };
  });
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    document.documentElement.dir = 'ltr';
    setReducedMotion(false);
    await openUserDb(dbName);
  });
  afterEach(async () => {
    act(() => root?.unmount());
    host?.remove();
    root = host = null;
    const { db } = await import('@/storage/db');
    await db.kv.clear();
    closeUserDb();
    window.matchMedia = original;
    await i18n.changeLanguage('en');
    document.documentElement.dir = 'ltr';
  });
}

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{`${loc.pathname}${loc.search}`}</output>;
}

export async function mountGuide(id: GuideId, variant?: GuideVariant) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/cases/c1/diagnose']}>
        <div data-testid="row" className="flex items-center justify-between">
          <h2>Title</h2>
          <GuideButton id={id} variant={variant} />
        </div>
        <Where />
      </MemoryRouter>,
    ),
  );
  return host;
}

export const wait = (ms = 30) => act(async () => new Promise((r) => setTimeout(r, ms)));
export async function until(done: () => boolean, tries = 120) {
  for (let i = 0; i < tries && !done(); i++) await wait(25);
}
export const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
export const qa = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
export const guideButton = (id: string) => q<HTMLButtonElement>(`[data-guide-button="${id}"]`);
export const clickEl = (el: Element | null | undefined) => act(async () => void (el as HTMLElement | undefined)?.click());
export const pressEscape = () =>
  act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
