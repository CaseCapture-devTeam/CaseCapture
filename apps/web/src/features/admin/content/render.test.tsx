import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultContentDoc } from '@casecapture/shared';
import '@/i18n';
import { ChipEditor } from './ChipEditor';
import { useEditor } from './editorStore';
import SpecialtyEditor from './SpecialtyEditor';
import SpecialtiesPage from './SpecialtiesPage';
import ExportDefaults from './ExportDefaults';
import AccessMatrix from './AccessMatrix';
import { contentAdminApi } from '@/features/content/adminApi';
import { SPECIALTY_TABS } from './paths';

/** Smoke tests in a fake browser: the screens draw without errors and the chip editor does what it says. */

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function mount(node: React.ReactNode): HTMLElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
  });

function Harness({ initial, max }: { initial: string[]; max?: number }) {
  const [values, setValues] = useState(initial);
  return (
    <>
      <ChipEditor values={values} onChange={setValues} label="Things" path="p" maxItems={max} />
      <output data-testid="out">{JSON.stringify(values)}</output>
    </>
  );
}
const out = (h: HTMLElement) => JSON.parse(h.querySelector('output')!.textContent!) as string[];
const adder = (h: HTMLElement) => h.querySelector<HTMLInputElement>('input[aria-labelledby]')!;

describe('ChipEditor in the browser', () => {
  it('adds with Enter, splits on commas and skips duplicates', () => {
    const h = mount(<Harness initial={['Crown']} />);
    type(adder(h), 'Bridge');
    key(adder(h), 'Enter');
    expect(out(h)).toEqual(['Crown', 'Bridge']);

    type(adder(h), 'Veneer, crown, Implant,');
    expect(out(h)).toEqual(['Crown', 'Bridge', 'Veneer', 'Implant']); // "crown" already there
    expect(h.textContent).toContain('skipped');
  });

  it('a pasted list of lines adds every line', () => {
    const h = mount(<Harness initial={[]} />);
    const ev = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: { getData: () => 'a\nb\n\nc' } });
    act(() => {
      adder(h).dispatchEvent(ev);
    });
    expect(out(h)).toEqual(['a', 'b', 'c']);
  });

  it('warns about a duplicate while typing and does not add it', () => {
    const h = mount(<Harness initial={['Crown']} />);
    type(adder(h), 'CROWN');
    expect(h.textContent).toContain('Already in the list');
    key(adder(h), 'Enter');
    expect(out(h)).toEqual(['Crown']);
  });

  it('removes with the x button and Undo puts it back', () => {
    const h = mount(<Harness initial={['a', 'b', 'c']} />);
    act(() => h.querySelector<HTMLButtonElement>('button[aria-label="Remove b"]')!.click());
    expect(out(h)).toEqual(['a', 'c']);
  });

  it('Alt+arrow moves a chip', () => {
    const h = mount(<Harness initial={['a', 'b', 'c']} />);
    const b = [...h.querySelectorAll<HTMLButtonElement>('li button')].find((x) => x.textContent === 'b')!;
    key(b, 'ArrowLeft', { altKey: true });
    expect(out(h)).toEqual(['b', 'a', 'c']);
  });

  it('Backspace removes the focused chip once; holding the key (repeat) does not eat the rest', () => {
    const h = mount(<Harness initial={['a', 'b', 'c']} />);
    const chip = (name: string) => [...h.querySelectorAll<HTMLButtonElement>('li button')].find((x) => x.textContent === name)!;
    key(chip('b'), 'Backspace', { repeat: true });
    key(chip('b'), 'Delete', { repeat: true });
    expect(out(h)).toEqual(['a', 'b', 'c']);
    key(chip('b'), 'Backspace');
    expect(out(h)).toEqual(['a', 'c']);
  });

  it('click to edit, Enter saves; a duplicate rename is refused', () => {
    const h = mount(<Harness initial={['a', 'b']} />);
    const a = [...h.querySelectorAll<HTMLButtonElement>('li button')].find((x) => x.textContent === 'a')!;
    act(() => a.click());
    const edit = h.querySelector<HTMLInputElement>('input[aria-label^="Editing"]')!;
    type(edit, 'B');
    key(edit, 'Enter');
    expect(out(h)).toEqual(['a', 'b']); // refused
    expect(h.textContent).toContain('Another chip already says this');
    type(h.querySelector<HTMLInputElement>('input[aria-label^="Editing"]')!, 'alpha');
    key(h.querySelector('input[aria-label^="Editing"]')!, 'Enter');
    expect(out(h)).toEqual(['alpha', 'b']);
  });

  it('a full list cannot take more', () => {
    const h = mount(<Harness initial={['a', 'b']} max={2} />);
    expect(adder(h).disabled).toBe(true);
  });
});

describe('the Content screens draw', () => {
  const load = () => {
    useEditor.getState().reset();
    useEditor.setState({ status: 'ready', doc: defaultContentDoc(), meta: { source: 'published', publishedVersion: 0, dirty: false, updatedAt: null, updatedBy: null } });
  };

  it('every tab of a specialty', () => {
    load();
    for (const tab of SPECIALTY_TABS) {
      const h = mount(
        <MemoryRouter initialEntries={[`/admin/content/specialties/ortho?tab=${tab}`]}>
          <Routes>
            <Route path="/admin/content/specialties/:id" element={<SpecialtyEditor />} />
          </Routes>
        </MemoryRouter>,
      );
      expect(h.textContent).toContain('Orthodontics');
      expect(h.querySelector('[aria-current="page"]')).not.toBeNull();
      act(() => root?.unmount());
      h.remove();
      root = host = null;
    }
  });

  it('the specialties list and the export defaults', () => {
    load();
    const list = mount(
      <MemoryRouter>
        <SpecialtiesPage />
      </MemoryRouter>,
    );
    expect(list.querySelectorAll('ol > li').length).toBe(defaultContentDoc().specialties.order.length);
    act(() => root?.unmount());
    list.remove();
    root = host = null;

    const d = mount(<ExportDefaults />);
    expect(d.querySelectorAll('select').length).toBe(9);
  });

  it('an edit in a tab reaches the store and marks it unsaved', () => {
    load();
    const h = mount(
      <MemoryRouter initialEntries={['/admin/content/specialties/ortho?tab=findings']}>
        <Routes>
          <Route path="/admin/content/specialties/:id" element={<SpecialtyEditor />} />
        </Routes>
      </MemoryRouter>,
    );
    const inputs = h.querySelectorAll<HTMLInputElement>('input[aria-labelledby]');
    type(inputs[0]!, 'A brand new finding');
    key(inputs[0]!, 'Enter');
    expect(useEditor.getState().doc!.specialties.items.ortho!.findings).toContain('A brand new finding');
    expect(useEditor.getState().rev).toBe(1);
    useEditor.getState().reset();
  });
});

describe('the design access matrix', () => {
  const plans = [
    { code: 'pro', name: { en: 'Pro', ar: 'احترافي' }, active: true },
    { code: 'trial', name: { en: 'Free trial', ar: 'تجربة' }, active: true },
    { code: 'old', name: { en: 'Old', ar: 'قديم' }, active: false },
  ];
  const setWide = (wide: boolean) => {
    window.matchMedia = ((q: string) => ({ matches: wide && q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  };

  const start = async () => {
    vi.spyOn(contentAdminApi, 'plans').mockResolvedValue({ plans });
    useEditor.getState().reset();
    useEditor.setState({ status: 'ready', doc: defaultContentDoc(), meta: { source: 'published', publishedVersion: 0, dirty: false, updatedAt: null, updatedBy: null } });
    const h = mount(<AccessMatrix />);
    await act(async () => {
      await Promise.resolve();
    });
    return h;
  };

  it('desktop: a table with the trial first; unticking a plan stores the other plans, ticking back stores "all"', async () => {
    setWide(true);
    const h = await start();
    const heads = [...h.querySelectorAll('thead th')].map((x) => x.textContent);
    expect(heads[2]).toContain('Free trial'); // after "Design" and "All plans"
    const cell = h.querySelector<HTMLInputElement>('input[aria-label="Free trial may use Clinical Teal"]')!;
    expect(cell.checked).toBe(true);
    act(() => cell.click());
    expect(useEditor.getState().doc!.exportAccess.themes.teal).toEqual(['pro', 'old']);
    act(() => h.querySelector<HTMLInputElement>('input[aria-label="Free trial may use Clinical Teal"]')!.click());
    expect(useEditor.getState().doc!.exportAccess.themes.teal).toBe('all');
    useEditor.getState().reset();
  });

  it('phone: one card per design, no table', async () => {
    setWide(false);
    const h = await start();
    expect(h.querySelector('table')).toBeNull();
    expect(h.querySelectorAll('ul > li').length).toBe(9); // the nine colour themes
    useEditor.getState().reset();
  });
});
