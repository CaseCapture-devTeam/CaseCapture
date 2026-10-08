import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { closeUserDb, db, openUserDb } from '@/storage/db';
import { fixtureCase } from '@/features/export/preview/fixtures';
import Editor from './Editor';

vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;

function setWide(wide: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: wide && query.includes('min-width: 1024px'),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  await openUserDb('editor-journey-test');
  await db.cases.clear();
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:ui');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  useAppConfig.setState({ config: null });
  vi.restoreAllMocks();
});

async function show(opts: { journey?: boolean; wide?: boolean } = {}) {
  setWide(opts.wide ?? true);
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, journey: opts.journey ?? true, cycle: false } } as never });
  const { c } = fixtureCase('ortho');
  useEditor.setState({ c: { ...c }, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/cases/${c.id}/steps`]}>
        <Routes>
          <Route path="/cases/:id/:step?" element={<Editor />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  for (let i = 0; i < 80 && !host.querySelector('h2'); i++) await act(async () => new Promise((r) => setTimeout(r, 25)));
}
const railLabel = () => [...host!.querySelectorAll('nav[aria-label="Steps"] ol li button')].map((b) => b.querySelector('span.flex-1')?.textContent).find((x) => /journey|steps/i.test(x ?? ''));
const addStageButton = () => [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Add stage');

describe('the Treatment steps step and the owner switch', () => {
  it('is the treatment journey by default: new name in the step list, stages, status rings and "Add stage"', async () => {
    await show();
    expect(railLabel()).toBe('Treatment journey');
    expect(host!.querySelector('h2')?.textContent).toBe('Treatment journey');
    expect(host!.querySelector('h1')?.textContent).toContain('Treatment journey');
    expect(addStageButton()).toBeDefined();
    expect(host!.querySelectorAll('[data-stage]').length).toBeGreaterThanOrEqual(3);
    expect(host!.querySelectorAll('[data-chip-status]').length).toBeGreaterThan(0);
  });

  it('with the journey switched off for everyone it is today\'s screen under its old name: phases and chips, no stages, no rings', async () => {
    await show({ journey: false });
    expect(railLabel()).toBe('Treatment steps');
    expect(host!.querySelector('h1')?.textContent).toContain('Treatment steps');
    expect(addStageButton()).toBeUndefined();
    expect(host!.querySelector('[data-stage]')).toBeNull();
    expect(host!.querySelector('[data-chip-status]')).toBeNull();
    expect(host!.textContent).toContain('Add each step per phase.');
    expect(host!.querySelectorAll('h3').length).toBeGreaterThanOrEqual(3);
  });

  it('shows the new name on a phone as well, and in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show({ wide: false });
    const pills = [...host!.querySelectorAll('nav[aria-label] > button')].map((b) => b.textContent);
    expect(pills).toContain('رحلة العلاج');
    expect(host!.textContent).toContain('إضافة مرحلة');
  });
});
