import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { getSpecialty, useEditor, useSpecialties } from '@/app/stores';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { setCycle } from '@/test/cycleSwitch';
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
  setCycle(false); // these are the earlier ten steps; the connected flow has its own tests (Editor.cycle.ui.test.tsx)
  await i18n.changeLanguage('en');
  await openUserDb('editor-order-test');
  await db.cases.clear();
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:ui');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  setCycle(null);
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  useSpecialties.setState({ custom: [] });
  vi.restoreAllMocks();
});

async function show(step: string, opts: { wide: boolean; clinical?: boolean }) {
  setWide(opts.wide);
  const f = fixtureCase('ortho');
  const c = { ...f.c };
  // The dentist's own template without any clinical tool: the case points at it, so the editor has no clinical step.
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
/** The Back and Next buttons of the desktop footer (not the step rail, which has a button of the same name). */
const footerButtons = () => [...host!.querySelectorAll('div.border-t.pt-5 button')] as HTMLElement[];
const footerNames = () => footerButtons().map((b) => b.textContent);
/** The page body cross-fades, so the footer of the new step appears a moment after the address changes. */
const footerBackIs = (name: string) => () => footerNames()[0] === name;
const altArrow = (key: 'ArrowRight' | 'ArrowLeft') =>
  act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key, altKey: true, bubbles: true })));
const onStep = (step: string) => here.endsWith(`/${step}`);

describe('the case editor follows the step order', () => {
  it('lists the steps in the rail with Clinical records right after Patient and before Key findings', async () => {
    await show('clinical', { wide: true });
    expect(railLabels()).toEqual(['Photos', 'Patient', 'Clinical records', 'Key findings', 'Problem list', 'Treatment plan', 'Justification', 'Treatment journey', 'Notes page', 'Review & export']);
    expect(getSpecialty('ortho').widgets.length).toBeGreaterThan(0);
  });

  it('shows the same order as pills on a phone or tablet, and Next goes from the patient to the clinical step to the findings', async () => {
    await show('patient', { wide: false });
    expect(pillLabels()).toEqual(['Photos', 'Patient', 'Clinical records', 'Key findings', 'Problem list', 'Treatment plan', 'Justification', 'Treatment journey', 'Notes page', 'Review & export']);
    expect(host!.textContent).toContain('2/10');
    await click(byText(/^Next$/));
    expect(onStep('clinical')).toBe(true);
    expect(host!.textContent).toContain('3/10');
    await click(byText(/^Next$/));
    expect(onStep('findings')).toBe(true);
    expect(host!.textContent).toContain('4/10');
  });

  it('has Back and Next (desktop footer) named after the neighbouring steps, and pressing them moves along the same order', async () => {
    await show('clinical', { wide: true });
    expect(onStep('clinical')).toBe(true);
    expect(footerNames()).toEqual(['Patient', 'Key findings']);
    // the footer's own Next button (index 1), not the rail button of the same name
    await click(footerButtons()[1]);
    expect(onStep('findings')).toBe(true);
    await waitFor(footerBackIs('Clinical records'));
    expect(footerNames()).toEqual(['Clinical records', 'Problem list']);
    // and the footer's Back button returns to the clinical step
    await click(footerButtons()[0]);
    expect(onStep('clinical')).toBe(true);
    await waitFor(footerBackIs('Patient'));
    expect(footerNames()).toEqual(['Patient', 'Key findings']);
  });

  it('Alt+Right and Alt+Left move along the same order (patient, clinical records, findings, problem list)', async () => {
    await show('clinical', { wide: true });
    await altArrow('ArrowRight');
    expect(onStep('findings')).toBe(true);
    await altArrow('ArrowRight');
    expect(onStep('problem')).toBe(true);
    await altArrow('ArrowLeft');
    expect(onStep('findings')).toBe(true);
    await altArrow('ArrowLeft');
    expect(onStep('clinical')).toBe(true);
    await altArrow('ArrowLeft');
    expect(onStep('patient')).toBe(true);
  });

  describe('in a right-to-left language', () => {
    afterEach(() => applyDir('en'));

    it('the Alt arrows are mirrored: Alt+Left goes forward and Alt+Right goes back', async () => {
      applyDir('ar');
      await show('clinical', { wide: true });
      await altArrow('ArrowLeft');
      expect(onStep('findings')).toBe(true);
      await altArrow('ArrowLeft');
      expect(onStep('problem')).toBe(true);
      await altArrow('ArrowRight');
      expect(onStep('findings')).toBe(true);
      await altArrow('ArrowRight');
      expect(onStep('clinical')).toBe(true);
      await altArrow('ArrowRight');
      expect(onStep('patient')).toBe(true);
    });
  });

  it('the scrolling area of a step is its own positioned box, so nothing inside it can make the whole page scroll', async () => {
    // jsdom cannot measure layout, so the class is pinned. Without `relative`, an absolutely positioned child of the step (the
    // screen-reader-only live regions, which the photo grids and chip lists render) is placed against the PAGE, escapes this
    // scroller and made the document thousands of px tall on a phone (the page slid up, with an empty band under the bottom bar).
    // `overscroll-y-contain` stops a finger that reaches the end of the step from dragging the page along.
    await show('patient', { wide: false });
    const scroller = host!.querySelector('h1.sr-only')!.parentElement!;
    expect(scroller.className).toContain('overflow-y-auto');
    expect(scroller.className).toMatch(/(^|\s)relative(\s|$)/);
    expect(scroller.className).toContain('overscroll-y-contain');
  });

  it('keeps a link to /cases/<id>/problem on the problem list (steps are found by id, not by position)', async () => {
    await show('problem', { wide: true });
    expect(host!.querySelector('nav[aria-label="Steps"] [aria-current="step"]')?.textContent).toContain('Problem list');
  });

  it('has no clinical step for a specialty without clinical tools, and Next and Back go straight between the patient, the findings and the problem list', async () => {
    await show('patient', { wide: true, clinical: false });
    expect(railLabels()).toEqual(['Photos', 'Patient', 'Key findings', 'Problem list', 'Treatment plan', 'Justification', 'Treatment journey', 'Notes page', 'Review & export']);
    expect(footerNames()).toEqual(['Photos', 'Key findings']);
    // the footer's Next button: from the patient it lands on the findings, not on a clinical step
    await click(footerButtons()[1]);
    expect(onStep('findings')).toBe(true);
    // the footer's Back button on the findings is named after the patient (the clinical step is skipped, not just hidden)
    await waitFor(footerBackIs('Patient'));
    expect(footerNames()).toEqual(['Patient', 'Problem list']);
    await click(footerButtons()[1]);
    expect(onStep('problem')).toBe(true);
    await waitFor(footerBackIs('Key findings'));
    expect(footerNames()).toEqual(['Key findings', 'Treatment plan']);
    await click(footerButtons()[0]);
    expect(onStep('findings')).toBe(true);
    await waitFor(footerBackIs('Patient'));
    expect(footerNames()).toEqual(['Patient', 'Problem list']);
  });

  it('skips the missing clinical step with the keyboard too', async () => {
    await show('patient', { wide: true, clinical: false });
    await altArrow('ArrowRight');
    expect(onStep('findings')).toBe(true);
    await altArrow('ArrowRight');
    expect(onStep('problem')).toBe(true);
    await altArrow('ArrowLeft');
    expect(onStep('findings')).toBe(true);
    await altArrow('ArrowLeft');
    expect(onStep('patient')).toBe(true);
  });

  it('skips the missing clinical step with the phone Next and Back buttons', async () => {
    await show('patient', { wide: false, clinical: false });
    expect(host!.textContent).toContain('2/9');
    await click(byText(/^Next$/));
    expect(onStep('findings')).toBe(true);
    expect(host!.textContent).toContain('3/9');
    await click(byText(/^Next$/));
    expect(onStep('problem')).toBe(true);
    expect(host!.textContent).toContain('4/9');
    await click(byText(/^Back$/));
    expect(onStep('findings')).toBe(true);
    await click(byText(/^Back$/));
    expect(onStep('patient')).toBe(true);
  });

  it('sends an old link to the clinical step of a specialty without clinical tools to the first step', async () => {
    await show('clinical', { wide: true, clinical: false });
    expect(host!.querySelector('nav[aria-label="Steps"] [aria-current="step"]')?.textContent).toContain('Photos');
  });
});
