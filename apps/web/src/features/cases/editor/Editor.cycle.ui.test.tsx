import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { getSpecialty, useEditor, useSpecialties } from '@/app/stores';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { setCycle } from '../cycle/cycle.testkit';
import Editor from './Editor';

vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;
let here = '';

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

function Where() {
  here = useLocation().pathname;
  return null;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  setCycle(true);
  await i18n.changeLanguage('en');
  await openUserDb('editor-cycle-test');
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
  useSpecialties.setState({ custom: [] });
  setCycle(null);
  vi.restoreAllMocks();
});

async function show(step: string, opts: { wide: boolean; clinical?: boolean; cycle?: boolean }) {
  setCycle(opts.cycle ?? true);
  setWide(opts.wide);
  const f = fixtureCase('ortho');
  const c = { ...f.c };
  if (opts.clinical === false) {
    useSpecialties.setState({ custom: [{ ...getSpecialty('ortho'), id: 'own-no-tools', widgets: [], builtIn: false, baseId: 'ortho', updatedAt: 1 }] });
    c.specialty = 'own-no-tools';
  }
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/cases/${c.id}/${step}`]}>
        <Where />
        <Routes>
          <Route path="/cases/:id/:step?" element={<Editor />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  return c;
}

async function waitFor(check: () => boolean, ms = 4000) {
  for (let t = 0; t < ms && !check(); t += 25) await act(async () => new Promise((r) => setTimeout(r, 25)));
}

const railLabels = () => [...host!.querySelectorAll('nav[aria-label="Steps"] ol li button')].map((b) => b.querySelector('span.flex-1')?.textContent);
const pillLabels = () => [...host!.querySelectorAll('nav[aria-label="Steps"] > button')].map((b) => b.textContent);
const buttons = () => [...host!.querySelectorAll('button')];
const byText = (re: RegExp) => buttons().find((b) => re.test((b.getAttribute('aria-label') || b.textContent || '').trim()));
const click = (el: Element | undefined) => act(async () => void (el as HTMLElement | undefined)?.click());
const footerButtons = () => [...host!.querySelectorAll('div.border-t.pt-5 button')] as HTMLElement[];
const footerNames = () => footerButtons().map((b) => b.textContent);
const footerBackIs = (name: string) => () => footerNames()[0] === name;
const altArrow = (key: 'ArrowRight' | 'ArrowLeft') =>
  act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key, altKey: true, bubbles: true })));
const onStep = (step: string) => here.endsWith(`/${step}`);
const currentRail = () => host!.querySelector('nav[aria-label="Steps"] [aria-current="step"]')?.textContent ?? '';
const bar = () => host!.querySelector('[data-cycle-bar]');

describe('the editor with the connected flow on: seven steps', () => {
  it('lists Photos, Patient, Diagnose, Treatment plan, Track, Notes page and Review & export in the rail', async () => {
    await show('diagnose', { wide: true });
    expect(railLabels()).toEqual(['Photos', 'Patient', 'Diagnose', 'Treatment plan', 'Track', 'Notes page', 'Review & export']);
    expect(currentRail()).toContain('Diagnose');
  });

  it('shows the same seven as pills on a phone, with a counter of n/7', async () => {
    await show('patient', { wide: false });
    expect(pillLabels()).toEqual(['Photos', 'Patient', 'Diagnose', 'Treatment plan', 'Track', 'Notes page', 'Review & export']);
    expect(host!.textContent).toContain('2/7');
    await click(byText(/^Next$/));
    expect(onStep('diagnose')).toBe(true);
    expect(host!.textContent).toContain('3/7');
    await click(byText(/^Next$/));
    expect(onStep('plan')).toBe(true);
    expect(host!.textContent).toContain('4/7');
    await click(byText(/^Next$/));
    expect(onStep('track')).toBe(true);
    expect(host!.textContent).toContain('5/7');
  });

  it('names the neighbours in the desktop footer and moves along the same order', async () => {
    await show('diagnose', { wide: true });
    expect(footerNames()).toEqual(['Patient', 'Treatment plan']);
    await click(footerButtons()[1]);
    expect(onStep('plan')).toBe(true);
    await waitFor(footerBackIs('Diagnose'));
    expect(footerNames()).toEqual(['Diagnose', 'Track']);
    await click(footerButtons()[1]);
    expect(onStep('track')).toBe(true);
    await waitFor(footerBackIs('Treatment plan'));
    expect(footerNames()).toEqual(['Treatment plan', 'Notes page']);
  });

  it('the Alt arrows walk the seven steps', async () => {
    await show('patient', { wide: true });
    for (const next of ['diagnose', 'plan', 'track', 'notes', 'export']) {
      await altArrow('ArrowRight');
      expect(onStep(next), next).toBe(true);
    }
    await altArrow('ArrowLeft');
    expect(onStep('notes')).toBe(true);
  });

  it('counts six steps for the progress (notes are optional)', async () => {
    await show('photos', { wide: true });
    expect(host!.textContent).toContain('of 6 sections filled');
    act(() => root?.unmount());
    host?.remove();
    await show('photos', { wide: true, cycle: false });
    expect(host!.textContent).toContain('of 7 sections filled'); // the earlier ten steps count seven
  });

  it('has the same seven steps for a specialty without clinical tools (Diagnose still holds the key findings and the problem list)', async () => {
    await show('diagnose', { wide: true, clinical: false });
    expect(railLabels()).toEqual(['Photos', 'Patient', 'Diagnose', 'Treatment plan', 'Track', 'Notes page', 'Review & export']);
    expect(host!.textContent).toContain('Your diagnosis');
    expect(host!.querySelector('[data-diagnosis]')).not.toBeNull();
  });
});

describe('old addresses open the step that now holds that work', () => {
  it('clinical, findings and problem open Diagnose', async () => {
    for (const step of ['clinical', 'findings', 'problem']) {
      await show(step, { wide: true });
      expect(currentRail(), step).toContain('Diagnose');
      expect(host!.querySelector('[data-diagnosis]'), step).not.toBeNull();
      act(() => root?.unmount());
      host?.remove();
    }
  });

  it('justify opens the plan, and steps opens Track', async () => {
    await show('justify', { wide: true });
    expect(currentRail()).toContain('Treatment plan');
    act(() => root?.unmount());
    host?.remove();
    await show('steps', { wide: true });
    expect(currentRail()).toContain('Track');
    expect(bar()?.querySelector('[data-chapter="track"]')?.getAttribute('aria-current')).toBe('step');
  });

  it('an unknown step still falls back to the first one', async () => {
    await show('nonsense', { wide: true });
    expect(currentRail()).toContain('Photos');
  });
});

describe('the three chapters share one bar', () => {
  it('is on Diagnose, Plan and Track, with the chapter being worked on marked, and not on the other steps', async () => {
    for (const [step, chapter] of [['diagnose', 'diagnose'], ['plan', 'plan'], ['track', 'track']] as const) {
      await show(step, { wide: true });
      await waitFor(() => !!bar());
      const marked = [...bar()!.querySelectorAll('[aria-current="step"]')].map((a) => a.getAttribute('data-chapter'));
      expect(marked, step).toEqual([chapter]);
      act(() => root?.unmount());
      host?.remove();
    }
    await show('patient', { wide: true });
    expect(bar()).toBeNull();
  });

  it('a segment is a link to its chapter', async () => {
    await show('diagnose', { wide: true });
    await click(bar()!.querySelector('[data-chapter="track"]')!);
    expect(onStep('track')).toBe(true);
    await waitFor(() => !!bar()?.querySelector('[data-chapter="track"][aria-current="step"]'));
    await click(bar()!.querySelector('[data-chapter="plan"]')!);
    expect(onStep('plan')).toBe(true);
  });
});

describe('the earlier ten steps when the owner switches the flow off', () => {
  it('lists the ten steps and has no bar', async () => {
    await show('diagnose', { wide: true, cycle: false });
    expect(railLabels()).toEqual(['Photos', 'Patient', 'Clinical records', 'Key findings', 'Problem list', 'Treatment plan', 'Justification', 'Treatment journey', 'Notes page', 'Review & export']);
    // an address of the new flow opens the matching earlier step: Diagnose is the clinical records
    expect(currentRail()).toContain('Clinical records');
    expect(bar()).toBeNull();
    expect(host!.textContent).not.toContain('Your diagnosis');
  });

  it('/track opens the treatment steps, and /diagnose the key findings when the specialty has no clinical records', async () => {
    await show('track', { wide: true, cycle: false });
    expect(currentRail()).toContain('Treatment journey');
    act(() => root?.unmount());
    host?.remove();
    await show('diagnose', { wide: true, cycle: false, clinical: false });
    expect(currentRail()).toContain('Key findings');
  });
});

describe('in Arabic', () => {
  afterEach(() => applyDir('en'));

  it('names the chapters in Arabic and flips the Alt arrows', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await show('diagnose', { wide: true });
    const rail = [...host!.querySelectorAll('nav ol li button')].map((b) => b.querySelector('span.flex-1')?.textContent); // the rail's name is in Arabic too
    expect(rail).toEqual(['الصور', 'المريض', 'التشخيص', 'خطة العلاج', 'المتابعة', 'صفحة الملاحظات', 'المراجعة والتصدير']);
    expect(bar()?.textContent).toContain('التشخيص');
    expect(bar()?.textContent).toContain('المتابعة');
    await altArrow('ArrowLeft'); // mirrored: forward
    expect(onStep('plan')).toBe(true);
  });
});
