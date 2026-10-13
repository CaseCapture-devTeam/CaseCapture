import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, openUserDb } from '@/storage/db';
import { chartOf, current, findingTexts, openCase, problemTexts, resetFolds, setCycle, writeTool } from '../cycle/cycle.testkit';
import { problemPlacement } from '../cycle/problemColumn';
import { slotOfText } from '../cycle/problemList';
import { setKeyFinding } from '../cycle/sync';
import { DiagnoseStep } from './DiagnoseStep';

/** The Diagnose chapter's ONE list of problems: its order, the star, the box, the suggestions, the menu and the folded grouping, over the same two stores as ever. */
vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  setCycle(true);
  resetFolds();
  await i18n.changeLanguage('en');
  await openUserDb('problem-list-test');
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
  document.body.innerHTML = '';
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  setCycle(null);
  applyDir('en');
  vi.restoreAllMocks();
});

async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <DiagnoseStep clinical={null} />
      </MemoryRouter>,
    ),
  );
}
const $ = <T extends Element = HTMLElement>(sel: string) => host!.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string) => [...host!.querySelectorAll<T>(sel)];
const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '').replace(/\s+/g, ' ').trim();
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement | undefined)?.click());
const settle = (ms = 30) => act(async () => new Promise((r) => setTimeout(r, ms)));
const names = () => $$('[data-problem-name] bdi').map((n) => clean(n.textContent));
const rowOf = (name: string) => $$('[data-problem-point]').find((li) => clean(li.querySelector('[data-problem-name] bdi')?.textContent) === name)!;
const starOf = (name: string) => rowOf(name).querySelector<HTMLButtonElement>('[data-key-star]')!;
const type = (value: string) =>
  act(async () => {
    const input = $<HTMLInputElement>('[data-problem-add]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = () => click($('form button[type="submit"]'));
const openMenu = (name: string) => act(async () => void rowOf(name).querySelector('[data-problem-menu]')!.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true })));
const menuItem = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === label);
const foundOnTheBar = () => clean($('[data-chapter="diagnose"]')?.textContent);

/** A prostho case: three tooth items. */
function seed() {
  openCase('prostho');
  writeTool('teeth', chartOf({ '36': ['missing'], '16': ['caries.initial'], '21': ['pulp.necrosis'] }));
}
/** …and a typed problem in a column and a typed key finding no column says. */
function typedToo() {
  useEditor.getState().update((d) => {
    d.problem['1'] = [...(d.problem['1'] ?? []), { text: 'Bruxism', hl: false }];
    d.findings = [...d.findings, { text: 'Generalised tooth wear', flag: false }];
  });
}

describe('the list', () => {
  beforeEach(seed);

  it('is ONE list in the order recorded: the tooth chart, then what he typed (a typed key finding last), one line each', async () => {
    typedToo();
    await mount();
    expect(names()).toEqual(['Missing', 'Caries · initial', 'Pulp necrosis', 'Bruxism', 'Generalised tooth wear']);
    // the teeth in a badge, only for what is about teeth
    expect(rowOf('Missing').querySelector('[data-problem-teeth]')?.textContent).toContain('36');
    expect(rowOf('Bruxism').querySelector('[data-problem-teeth]')).toBeNull();
    // one camera, one star, one menu per line, all 44 px
    for (const li of $$('[data-problem-point]')) {
      expect(li.querySelectorAll('[data-point-camera]')).toHaveLength(1);
      expect(li.querySelectorAll('[data-key-star]')).toHaveLength(1);
      expect(li.querySelectorAll('[data-problem-menu]')).toHaveLength(1);
      expect(li.querySelector('[data-key-star]')!.className).toContain('size-11');
      expect(li.querySelector('[data-problem-menu]')!.className).toContain('size-11');
    }
    // what the bar counts is what the list shows
    expect(foundOnTheBar()).toContain(`${names().length} found`);
  });

  it('keeps a line where it is when it is starred (a typed problem never hops between the typed ones)', async () => {
    typedToo();
    await mount();
    const before = names();
    await click(starOf('Bruxism'));
    expect(names()).toEqual(before);
    // a typed key finding no column says: taking the star off keeps it as a problem, in the same place
    await click(starOf('Generalised tooth wear'));
    expect(names()).toEqual(before);
    expect(findingTexts(current())).not.toContain('Generalised tooth wear');
    expect(Object.values(current().problem).flat().map((x) => x.text)).toContain('Generalised tooth wear');
  });

  it('shows no Key findings block, no column headings and no hint line', async () => {
    await mount();
    expect($('#key-findings-title')).toBeNull();
    expect($('#problem-list-title')).toBeNull();
    expect(clean(host!.textContent)).not.toContain('Tap a finding to flag it');
    expect(clean(host!.textContent)).not.toContain('Key findings');
  });

  it('an older case that was never written lists only what he typed, until he writes it from his records', async () => {
    useEditor.setState((s) => ({ c: { ...s.c!, widgets: { teeth: chartOf({ '36': ['missing'] }) }, problem: {}, findings: [] }, past: [], future: [] }));
    useEditor.getState().update((d) => void (d.problem['1'] = [{ text: 'Bruxism', hl: false }]));
    await mount();
    expect(names()).toEqual(['Bruxism']);
    await click($('[data-write-from-records]'));
    expect(names()).toEqual(['Missing', 'Bruxism']);
  });
});

describe('the star', () => {
  beforeEach(seed);

  it('is lit for a key finding, and a tap adds or takes out the finding (one undo step) while the problem stays', async () => {
    await mount();
    expect(starOf('Pulp necrosis').getAttribute('aria-pressed')).toBe('true');
    expect(starOf('Caries · initial').getAttribute('aria-pressed')).toBe('false');
    expect(starOf('Caries · initial').getAttribute('aria-label')).toBe('Key point: Caries · initial: 16');
    useEditor.setState({ past: [], future: [] });
    await click(starOf('Caries · initial'));
    expect(findingTexts(current())).toContain('Caries · initial: 16');
    expect(starOf('Caries · initial').getAttribute('aria-pressed')).toBe('true');
    expect(useEditor.getState().past).toHaveLength(1);
    await click(starOf('Caries · initial'));
    expect(findingTexts(current())).not.toContain('Caries · initial: 16');
    expect(problemTexts(current())['2']).toContain('Caries · initial: 16');
  });

  it('writes exactly what the old star wrote: the same case gives the same key findings and problem list', async () => {
    typedToo();
    await mount();
    await click(starOf('Caries · initial'));
    await click(starOf('Bruxism'));
    await click(starOf('Pulp necrosis')); // off
    const viaTheList = { findings: structuredClone(current().findings), problem: structuredClone(current().problem), widgets: structuredClone(current().widgets) };
    // the same case, the same three taps through the old call
    act(() => root?.unmount());
    host?.remove();
    root = host = null;
    seed();
    typedToo();
    const sp = getSpecialty(current().specialty);
    act(() => {
      setKeyFinding(slotOfText(current(), sp, 'Caries · initial: 16'), 'Caries · initial: 16', true);
      setKeyFinding(slotOfText(current(), sp, 'Bruxism'), 'Bruxism', true);
      setKeyFinding(slotOfText(current(), sp, 'Pulp necrosis: 21'), 'Pulp necrosis: 21', false);
    });
    expect(current().findings).toEqual(viaTheList.findings);
    expect(current().problem).toEqual(viaTheList.problem);
    expect(current().widgets).toEqual(viaTheList.widgets);
  });

  it('a menu line marks a key problem urgent (red in the files) and back', async () => {
    await mount();
    await openMenu('Pulp necrosis');
    await click(menuItem('Mark urgent'));
    await settle();
    expect(current().findings.find((f) => f.text === 'Pulp necrosis: 21')?.flag).toBe(true);
    expect(starOf('Pulp necrosis').getAttribute('data-urgent')).toBe('true');
    // a problem that is not a key finding offers no such line
    await openMenu('Caries · initial');
    expect(menuItem('Mark urgent')).toBeUndefined();
    expect(menuItem('Remove')).toBeDefined();
  });
});

describe('adding a problem', () => {
  beforeEach(seed);

  it('one box: Add goes to the column the specialty hints choose, without showing columns, and is not a key finding', async () => {
    await mount();
    const want = problemPlacement(current(), getSpecialty('prostho'), '', 'Bruxism')!;
    await type('Bruxism');
    await submit();
    expect(problemTexts(current())[want.slot]).toContain('Bruxism');
    expect(findingTexts(current())).not.toContain('Bruxism');
    expect(names()).toEqual(['Missing', 'Caries · initial', 'Pulp necrosis', 'Bruxism']);
    expect($<HTMLInputElement>('[data-problem-add]')!.value).toBe('');
    expect(foundOnTheBar()).toContain('4 found');
    // a second time with the same words adds nothing
    await type('bruxism');
    await submit();
    expect(Object.values(current().problem).flat().filter((x) => x.text.toLowerCase() === 'bruxism')).toHaveLength(1);
  });

  it('commas add several, and the box says what it is for', async () => {
    await mount();
    expect($<HTMLInputElement>('[data-problem-add]')!.placeholder).toBe('Add a point');
    await type('Bruxism, Clenching');
    await submit();
    expect(names().slice(-2)).toEqual(['Bruxism', 'Clenching']);
  });

  it("the specialty's usual findings are suggestions under the box, and each adds a STARRED problem", async () => {
    await mount();
    const first = $$<HTMLButtonElement>('[data-suggestion]').find((b) => !b.disabled)!;
    const words = first.getAttribute('data-suggestion')!;
    expect($('[data-suggestions]')!.textContent).toContain('Suggestions');
    await click(first);
    expect(findingTexts(current())).toContain(words);
    expect(Object.values(current().problem).flat().map((x) => x.text)).toContain(words);
    expect(names()).toContain(words);
    expect(starOf(words).getAttribute('aria-pressed')).toBe('true');
    // it keeps its place, ticked, and cannot be added twice
    const again = $$<HTMLButtonElement>('[data-suggestion]').find((b) => b.getAttribute('data-suggestion') === words)!;
    expect(again.disabled).toBe(true);
  });
});

describe('the menu', () => {
  beforeEach(seed);

  it('Remove takes the problem out of the list, the columns and the key findings, and it is not written again', async () => {
    await mount();
    await openMenu('Pulp necrosis');
    expect(menuItem('Rename')).toBeUndefined(); // the records wrote it: only a typed problem is renamed
    await click(menuItem('Remove'));
    await settle();
    expect(names()).toEqual(['Missing', 'Caries · initial']);
    expect(findingTexts(current())).not.toContain('Pulp necrosis: 21');
    expect(Object.values(current().problem).flat().map((x) => x.text)).not.toContain('Pulp necrosis: 21');
    expect(foundOnTheBar()).toContain('2 found');
    // another record changes: the removed one stays removed
    await act(async () => writeTool('teeth', chartOf({ '36': ['missing'], '16': ['caries.initial'], '21': ['pulp.necrosis'], '46': ['implant.failing'] })));
    expect(names()).not.toContain('Pulp necrosis');
    expect(names()).toContain('Implant · failing / loose');
    // Undo brings it back
    await act(async () => useEditor.getState().undo());
    await act(async () => useEditor.getState().undo());
    expect(names()).toContain('Pulp necrosis');
  });

  it('Rename is for what he typed; a name that is already in the list is refused', async () => {
    useEditor.getState().update((d) => void (d.problem['1'] = [{ text: 'Bruxism', hl: false }, { text: 'Clenching', hl: false }]));
    await mount();
    await openMenu('Bruxism');
    await click(menuItem('Rename'));
    await settle();
    const input = () => $<HTMLInputElement>('input[aria-label="Name of Bruxism"]')!;
    const write = (v: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), v);
        input().dispatchEvent(new Event('input', { bubbles: true }));
      });
    const enter = () => act(async () => void input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await write('clenching');
    await enter();
    expect($('[role="alert"]')?.textContent).toBe('Already in the list');
    await write('Night bruxism');
    await enter();
    expect(names()).toContain('Night bruxism');
    expect(problemTexts(current())['1']).toEqual(['Night bruxism', 'Clenching']);
  });
});

describe('the grouping for the files', () => {
  beforeEach(seed);

  it('is ONE folded line with the count per area; it opens the columns, and a chip moved there is in the list', async () => {
    await mount();
    const fold = $('[data-grouping]')!;
    expect(fold.getAttribute('data-open')).toBe('false');
    expect(clean(fold.textContent)).toContain('Grouping for the files');
    expect(clean($('[data-grouping-summary]')!.textContent)).toBe('Missing / failing teeth 1 · Findings 2');
    expect($('#grouping-body')!.hasAttribute('hidden')).toBe(true); // empty and hidden while closed (the shared fold keeps the body so aria-controls points somewhere)
    expect($('#grouping-body')!.childElementCount).toBe(0);
    await click($('[data-grouping-toggle]'));
    expect(fold.getAttribute('data-open')).toBe('true');
    const body = $('#grouping-body')!;
    // today's per-column editor: one box per area of the specialty, with its chips
    expect(body.querySelectorAll('input[role="combobox"]').length).toBe(getSpecialty('prostho').problem.filter((c) => c.label.trim()).length);
    expect(clean(body.textContent)).toContain('Missing / failing teeth');
    expect(clean(body.textContent)).toContain('Missing: 36');
    // no second set of stars
    expect(body.querySelectorAll('[data-key-star]')).toHaveLength(0);
  });
});

describe('in Arabic', () => {
  beforeEach(async () => {
    seed();
    typedToo();
    await i18n.changeLanguage('ar');
    applyDir('ar');
  });

  it('reads right to left with the same list, the star, the box, the suggestions and the fold', async () => {
    await mount();
    expect($('#diagnosis-title')?.textContent).toBe('التشخيص');
    expect($$('[data-problem-point]')).toHaveLength(5);
    expect($$('[data-key-star]')[0]!.getAttribute('aria-label')).toContain('نقطة أساسية');
    expect($<HTMLInputElement>('[data-problem-add]')!.placeholder).toBe('أضف نقطة');
    expect($('[data-suggestions]')?.textContent).toContain('اقتراحات');
    expect(clean($('[data-grouping]')!.textContent)).toContain('التجميع للملفات');
    // the words the app wrote are shown in Arabic (the saved words stay), what he typed stays as typed
    expect(names()).not.toContain('Missing');
    expect(names()).toContain('Bruxism');
    expect(current().findings.map((f) => f.text)).toContain('Pulp necrosis: 21');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('adds a problem typed in Arabic to the column the hints choose', async () => {
    await mount();
    await type('صرير الأسنان');
    await submit();
    expect(Object.values(current().problem).flat().map((x) => x.text)).toContain('صرير الأسنان');
    expect(names()).toContain('صرير الأسنان');
  });
});
