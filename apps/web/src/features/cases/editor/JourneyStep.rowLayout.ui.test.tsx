import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '../repo';
import { JourneyStep, type JourneyMode } from './JourneyStep';

/**
 * A step's name is never squeezed into a sliver beside its teeth badge and buttons. jsdom draws nothing, so this checks the contract the layout is built on, the way the page is read by the
 * browser: along the chain from the name up to the row, every box either wraps or asks for room (a flex-basis of at least 7.5 rem = 120 px of a 16 px root), the badge may shrink, the buttons
 * never do, and words only break at a real overflow (`break-words`, never `break-all`). The widths themselves are measured in a real browser (see the notes of the branch).
 */
vi.setConfig({ testTimeout: 20000 });
vi.mock('@/features/specialist/api', () => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const LONG = 'Scaling and root planing: full mouth, with irrigation and a review after two weeks';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  userId = `journey-row-layout-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  applyDir('en');
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('innerWidth', 360);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

const sp = getSpecialty('ortho');
async function show(mode: JourneyMode) {
  const c: CaseRecord = blankCase(sp);
  c.steps = { '0': [{ text: LONG, hl: false }] };
  c.journey = { v: 1, marks: {}, photos: {}, teeth: { [`p:0|${LONG.toLowerCase()}`]: ['11', '12', '13', '14'] } };
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  host.style.width = '360px';
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <JourneyStep mode={mode} />
      </MemoryRouter>,
    ),
  );
}
const has = (el: Element, cls: string) => el.className.split(/\s+/).includes(cls);
/** The smallest width (px) a box asks for through its flex-basis class: `basis-[7.5rem]` = 120, `basis-[min(9rem,100%)]` = 144 (or all of its parent), none = 0. */
function basisPx(el: Element): number {
  const c = el.className.split(/\s+/).find((x) => x.startsWith('basis-'));
  if (!c) return 0;
  const rem = /^basis-\[(?:min\()?([\d.]+)rem/.exec(c);
  return rem ? Number(rem[1]) * 16 : 0;
}

describe.each<JourneyMode>(['plan', 'track'])('a step row in %s on a 360 px phone', (mode) => {
  it('gives the name at least 120 px, wraps its badge above it, and never breaks inside a word', async () => {
    await show(mode);
    const name = host!.querySelector<HTMLElement>('[data-chip-name]')!;
    expect(name.textContent).toContain('Scaling and root planing');
    const row = name.closest('li')!.querySelector<HTMLElement>(':scope > span')!;
    const main = name.closest<HTMLElement>('[data-chip-main]')!;
    // no box that holds the name is narrower than 120 px: the name and the box around it both ask for at least that much
    expect(basisPx(name)).toBeGreaterThanOrEqual(120);
    expect(basisPx(main)).toBeGreaterThanOrEqual(120);
    // both wrap, so the badge drops above the name (and the buttons under it) before the name is squeezed
    expect(has(main, 'flex-wrap')).toBe(true);
    expect(has(row, 'flex-wrap')).toBe(true);
    expect(has(name, 'break-words')).toBe(true);
    for (const el of [name, main, row]) expect(el.className).not.toContain('break-all');
    // the teeth badge may shrink; the buttons never do
    const badge = row.querySelector<HTMLElement>('[data-step-badge]')!;
    expect(badge).not.toBeNull();
    expect(has(badge, 'shrink-0')).toBe(false);
    expect(has(badge, 'max-w-full')).toBe(true);
    const buttons = [...row.querySelectorAll<HTMLElement>('[data-chip-action]')];
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) expect(has(b, 'shrink-0')).toBe(true);
  });
});
