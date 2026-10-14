import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { FoldToggle, InfoToggle, SectionFold, SectionFoldGroup, StepFold, StepList, keepHeaderDelta, type StepFoldProps, type StepListProps } from './fold';
import { chooseMotion } from '@/features/motion/testkit';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage('en');
  applyDir('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

/** jsdom cannot scroll: put a recorder where the browser has the method, and take it away afterwards. */
function scrollSpy(fn: (this: Element, arg?: boolean | ScrollIntoViewOptions) => void) {
  (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = fn;
}

function mount(node: ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}
const remount = (node: ReactNode) => {
  act(() => root?.unmount());
  host?.remove();
  mount(node);
};
const $ = <T extends Element = HTMLElement>(sel: string) => host!.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string) => [...host!.querySelectorAll<T>(sel)];
const click = (el: Element | null) => act(() => void (el as HTMLElement).click());
const btn = (id: string) => $<HTMLButtonElement>(`[data-step-fold="${id}"] button[aria-expanded]`)!;
const isOpen = (id: string) => btn(id).getAttribute('aria-expanded') === 'true';

type Step = Partial<StepFoldProps> & { id: string };
const step = (s: Step) => (
  <StepFold key={s.id} title={s.id.toUpperCase()} state="todo" summary={`about ${s.id}`} {...s}>
    <p data-body={s.id}>body of {s.id}</p>
  </StepFold>
);
const list = (steps: Step[], props: Partial<StepListProps> = {}) => <StepList label="Parts" {...props}>{steps.map(step)}</StepList>;

describe('StepFold: the header', () => {
  it('is a real button inside a heading, with aria-expanded and aria-controls pointing at the body, at least 44 px tall', () => {
    mount(list([{ id: 'a' }, { id: 'b' }]));
    const heading = $('[data-step-fold="a"] h3')!;
    expect(heading.querySelector('button')).toBe(btn('a'));
    expect(btn('a').getAttribute('type')).toBe('button');
    expect(btn('a').className).toContain('min-h-14');
    const body = document.getElementById(btn('b').getAttribute('aria-controls')!)!;
    expect(body.hasAttribute('hidden')).toBe(true);
    expect(btn('b').getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(btn('a').getAttribute('aria-controls')!)!.hasAttribute('hidden')).toBe(false);
  });

  it('the heading level is the caller\'s', () => {
    mount(list([{ id: 'a', level: 4 }]));
    expect($('[data-step-fold="a"] h4 button')).not.toBeNull();
  });

  it('puts the same size of chevron at the end of every header, turned round while open, and still under reduced motion', () => {
    mount(list([{ id: 'a' }, { id: 'b' }]));
    const chevron = (id: string) => btn(id).querySelector('svg[data-fold-chevron]')!;
    for (const id of ['a', 'b']) {
      expect(chevron(id).getAttribute('class')).toContain('size-5');
      expect(chevron(id).getAttribute('class')).toContain('motion-reduce:transition-none');
      expect(btn(id).lastElementChild).toBe(chevron(id));
    }
    expect(chevron('a').getAttribute('class')).toContain('rotate-180');
    expect(chevron('b').getAttribute('class')).not.toContain('rotate-180');
  });

  it('shows the number, the title, the live summary line and the state word, and tells a screen reader where the step stands', () => {
    mount(list([{ id: 'a', stateWord: 'Not started' }]));
    expect($('[data-step-mark]')!.textContent).toBe('1');
    expect(btn('a').textContent).toContain('A');
    expect(btn('a').textContent).toContain('about a');
    expect($('[data-step-word]')!.textContent).toBe('Not started');
    expect($('.sr-only')!.textContent).toBe('Step 1 of 1, Not started.');
  });
});

describe('StepList: numbering, states and what is open', () => {
  it('numbers the steps in order and swaps the number for a tick once a step is done; a started step keeps its number', () => {
    mount(list([{ id: 'a', state: 'done' }, { id: 'b', state: 'partly' }, { id: 'c' }]));
    expect($$('[data-step-mark]').map((m) => m.textContent)).toEqual(['', '2', '3']);
    expect($('[data-step-fold="a"] [data-step-mark] svg')).not.toBeNull();
    expect($$('[data-step-mark]').map((m) => m.getAttribute('data-state'))).toEqual(['done', 'partly', 'todo']);
    expect($$('.sr-only').map((x) => x.textContent)).toEqual(['Step 1 of 3, Done.', 'Step 2 of 3, In progress.', 'Step 3 of 3, Not started.']);
  });

  it('lets a screen own the words of the state (data-state and the sentence)', () => {
    mount(list([{ id: 'a', state: 'partly', stateAttr: 'derived', srStatus: 'filled in from other records' }]));
    expect($('[data-step-mark]')!.getAttribute('data-state')).toBe('derived');
    expect($('.sr-only')!.textContent).toBe('filled in from other records');
  });

  it('opens the first step that is not done by itself, skipping done steps', () => {
    mount(list([{ id: 'a', state: 'done' }, { id: 'b', state: 'done' }, { id: 'c' }, { id: 'd' }]));
    expect(['a', 'b', 'c', 'd'].map(isOpen)).toEqual([false, false, true, false]);
  });

  it('never opens an optional step by itself, and opens nothing when only optional steps are left', () => {
    mount(list([{ id: 'a', state: 'done' }, { id: 'b', optional: true }]));
    expect(['a', 'b'].map(isOpen)).toEqual([false, false]);
  });

  it('opens the only step of a list, even when it is done', () => {
    mount(list([{ id: 'a', state: 'done' }]));
    expect(isOpen('a')).toBe(true);
  });

  it('marks the first step that is not done as the current one, and no optional step', () => {
    mount(list([{ id: 'a', state: 'done' }, { id: 'b', state: 'partly' }, { id: 'c', optional: true }]));
    expect($$('[data-step-fold]').map((li) => li.getAttribute('data-current'))).toEqual(['false', 'true', 'false']);
  });

  it('draws a thin progress line "2 of 3 done" that does not count optional steps', () => {
    mount(list([{ id: 'a', state: 'done' }, { id: 'b', state: 'done' }, { id: 'c' }, { id: 'd', optional: true }], { progress: true }));
    expect($('[data-fold-progress] p')!.textContent).toBe('2 of 3 done');
    const bar = $('[data-fold-progress] [role="progressbar"]')!;
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['2', '3']);
  });

  it('opens a step that asks to be open at the start (besides the first unfinished one), and every step has the same chevron whatever its state', () => {
    mount(list([{ id: 'a', state: 'done', defaultOpen: true, level: 4 }, { id: 'b', state: 'partly' }, { id: 'c', state: 'todo', optional: true }, { id: 'd', state: 'done' }]));
    expect($('[data-step-fold="a"] h4 button[aria-expanded]')).not.toBeNull();
    expect(['a', 'b', 'c', 'd'].map(isOpen)).toEqual([true, true, false, false]);
    const chevrons = ['a', 'b', 'c', 'd'].map((id) => btn(id).querySelector('svg[data-fold-chevron]')!);
    for (const c of chevrons) expect(c.getAttribute('class')).toContain('size-5');
    // the chevron is the last thing on every header line: it never moves with the state of the step
    for (const id of ['a', 'b', 'c', 'd']) expect(btn(id).lastElementChild).toBe(btn(id).querySelector('svg[data-fold-chevron]'));
  });

  it('puts the state word on the line under the title, so a long title never shares its line with it', () => {
    mount(list([{ id: 'a', stateWord: 'Not started', summary: 'the line' }]));
    const title = btn('a').querySelector('.block')!;
    expect(title.textContent).toBe('A');
    const word = $('[data-step-word]')!;
    expect(title.contains(word)).toBe(false);
    expect(word.parentElement!.textContent).toBe('Not startedthe line');
  });
});

describe('StepList: opening and closing', () => {
  it('opens and closes a step on a tap, and opening one never closes another', () => {
    mount(list([{ id: 'a' }, { id: 'b' }, { id: 'c' }]));
    expect(['a', 'b', 'c'].map(isOpen)).toEqual([true, false, false]);
    click(btn('c'));
    expect(['a', 'b', 'c'].map(isOpen)).toEqual([true, false, true]);
    click(btn('a'));
    expect(['a', 'b', 'c'].map(isOpen)).toEqual([false, false, true]);
  });

  it('opening a step does not move its own header: nothing above it changes and its header is the same element', () => {
    mount(list([{ id: 'a' }, { id: 'b' }, { id: 'c' }]));
    const header = btn('c');
    const above = [...$$('[data-step-fold="a"], [data-step-fold="b"]')].map((li) => li.outerHTML);
    click(header);
    expect(btn('c')).toBe(header); // not rebuilt
    expect(isOpen('c')).toBe(true);
    expect([...$$('[data-step-fold="a"], [data-step-fold="b"]')].map((li) => li.outerHTML)).toEqual(above);
    // nothing above the header gets taller: the heading holds only the button
    expect($('[data-step-fold="c"] h3')!.children).toHaveLength(1);
  });

  it('builds a body when it is first opened and only hides it afterwards (lazy), at once and hides it (always), or takes it out when it closes (false)', () => {
    mount(
      list([
        { id: 'a', state: 'done', keepMounted: 'lazy' },
        { id: 'b', state: 'done', keepMounted: 'always' },
        { id: 'c', state: 'done', keepMounted: false },
      ]),
    );
    expect([$('[data-body="a"]'), $('[data-body="b"]'), $('[data-body="c"]')].map((x) => x !== null)).toEqual([false, true, false]);
    click(btn('a'));
    click(btn('c'));
    expect([$('[data-body="a"]'), $('[data-body="c"]')].map((x) => x !== null)).toEqual([true, true]);
    click(btn('a'));
    click(btn('c'));
    expect(isOpen('a')).toBe(false);
    expect($('[data-body="a"]')).not.toBeNull(); // kept, hidden
    expect($('[data-body="a"]')!.closest('[hidden]')).not.toBeNull();
    expect($('[data-body="c"]')).toBeNull(); // taken out
  });

  it('keeps what was typed in a kept body when the step is closed and opened again', () => {
    function Typing() {
      const [v, setV] = useState('');
      return <input data-typed value={v} onChange={(e) => setV(e.target.value)} />;
    }
    mount(
      <StepList>
        <StepFold id="a" title="A" state="todo" keepMounted="lazy">
          <Typing />
        </StepFold>
      </StepList>,
    );
    const input = $<HTMLInputElement>('[data-typed]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'abc');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click(btn('a'));
    click(btn('a'));
    expect($<HTMLInputElement>('[data-typed]')!.value).toBe('abc');
  });
});

describe('StepList: the Next button', () => {
  it('says "Next: <the next step>" at the foot of an open step, and is not on a closed one or on the last one', () => {
    mount(list([{ id: 'a' }, { id: 'b' }]));
    expect($('[data-step-fold="a"] [data-step-next]')!.textContent).toBe('Next: B');
    expect($('[data-step-fold="b"] [data-step-next]')).toBeNull(); // closed
    click(btn('b'));
    expect($('[data-step-fold="b"] [data-step-next]')).toBeNull(); // last, with nowhere to go
  });

  it('closes the step, opens the next one, scrolls its header into view and moves the focus to it', () => {
    const scrolled: Element[] = [];
    scrollSpy(function (this: Element) {
      scrolled.push(this);
    });
    mount(list([{ id: 'a' }, { id: 'b' }, { id: 'c' }]));
    click($('[data-step-fold="a"] [data-step-next]'));
    expect(['a', 'b', 'c'].map(isOpen)).toEqual([false, true, false]);
    expect(scrolled).toEqual([$('[data-step-fold="b"] h3')]);
    expect(document.activeElement).toBe(btn('b'));
  });

  it('a phone that asks for less motion (gentle) still glides to the next step', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const seen: unknown[] = [];
    scrollSpy((arg?: boolean | ScrollIntoViewOptions) => void seen.push(arg));
    mount(list([{ id: 'a' }, { id: 'b' }]));
    click($('[data-step-fold="a"] [data-step-next]'));
    expect(seen).toEqual([{ block: 'start', behavior: 'smooth' }]);
  });

  it('scrolls without animation only when Motion is set to Off', () => {
    chooseMotion('off');
    const seen: unknown[] = [];
    scrollSpy((arg?: boolean | ScrollIntoViewOptions) => void seen.push(arg));
    mount(list([{ id: 'a' }, { id: 'b' }]));
    click($('[data-step-fold="a"] [data-step-next]'));
    chooseMotion('auto');
    expect(seen).toEqual([{ block: 'start', behavior: 'auto' }]);
  });

  it('closes any step on Next, the first one too, and keeps its body in the page when it asks to', () => {
    mount(list([{ id: 'a', defaultOpen: true, keepMounted: 'always' }, { id: 'b' }, { id: 'c' }]));
    click($('[data-step-fold="a"] [data-step-next]'));
    expect(['a', 'b'].map(isOpen)).toEqual([false, true]);
    expect($('[data-body="a"]')!.closest('[hidden]')).not.toBeNull();
  });

  it('says a short name on the button when the next step has one, else its whole name', () => {
    mount(list([{ id: 'a' }, { id: 'b', title: 'Case complexity (based on the ABO Discrepancy Index)', short: 'Case complexity' }, { id: 'c', title: 'Plain name' }]));
    expect($('[data-step-fold="a"] [data-step-next]')!.textContent).toBe('Next: Case complexity');
    click(btn('b'));
    expect($('[data-step-fold="b"] [data-step-next]')!.textContent).toBe('Next: Plain name');
  });

  it('after the last step, offers a way on of its own, closes the step and takes it', () => {
    const run = vi.fn();
    mount(list([{ id: 'a' }, { id: 'b' }], { onLast: { label: 'Next: Diagnosis', run } }));
    click(btn('b'));
    const next = $('[data-step-fold="b"] [data-step-next]')!;
    expect(next.textContent).toBe('Next: Diagnosis');
    click(next);
    expect(run).toHaveBeenCalledTimes(1);
    expect(isOpen('b')).toBe(false);
  });

  it('can carry its own words and attributes, and a step can do without one', () => {
    mount(
      <StepList nextLabel={(name) => `Go to ${name}`} nextData={{ 'data-mine': 'yes' }}>
        {step({ id: 'a' })}
        {step({ id: 'b', hideNext: true })}
        {step({ id: 'c' })}
      </StepList>,
    );
    click(btn('b'));
    expect($('[data-step-fold="a"] [data-step-next]')!.textContent).toBe('Go to B');
    expect($('[data-step-fold="a"] [data-step-next]')!.getAttribute('data-mine')).toBe('yes');
    expect($('[data-step-fold="b"] [data-step-next]')).toBeNull();
  });

  it('turns its arrow round for right-to-left and speaks Arabic', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    mount(list([{ id: 'a', state: 'done' }, { id: 'b', stateWord: i18n.t('fold.state.todo') }, { id: 'c' }], { progress: true }));
    expect($('[data-fold-progress] p')!.textContent).toBe('اكتمل 1 من 3');
    expect($('[data-step-fold="b"] [data-step-next]')!.textContent).toBe('التالي: C');
    expect($('[data-step-fold="b"] [data-step-next] svg')!.getAttribute('class')).toContain('rtl:rotate-180');
    expect($('.sr-only')!.textContent).toBe('الخطوة 1 من 3، تمّت.');
  });
});

describe('StepList: a list that is only an order, and steps with buttons of their own', () => {
  it('shows plain numbers: no current step, no tick, no progress, no Next, nothing open at the start', () => {
    mount(list([{ id: 'a', state: 'done' }, { id: 'b' }], { plain: true, progress: true, onLast: { label: 'Next: x', run: () => undefined } }));
    expect($$('[data-step-mark]').map((m) => m.textContent)).toEqual(['1', '2']);
    expect($('[data-step-mark] svg')).toBeNull();
    expect($$('[data-step-fold]').map((li) => li.getAttribute('data-current'))).toEqual(['false', 'false']);
    expect($('[data-fold-progress]')).toBeNull();
    expect(['a', 'b'].map(isOpen)).toEqual([false, false]);
    click(btn('a'));
    expect($('[data-step-next]')).toBeNull();
  });

  it('keeps the own buttons of a step beside its header, never inside the header button', () => {
    mount(
      <StepList plain>
        <StepFold id="a" title="A" state="todo" actions={<button data-act>Up</button>}>
          <p>x</p>
        </StepFold>
      </StepList>,
    );
    expect($('[data-act]')).not.toBeNull();
    expect(btn('a').contains($('[data-act]'))).toBe(false);
    expect($('[data-step-fold="a"] h3')!.contains($('[data-act]'))).toBe(false);
  });
});

describe('StepList: a link into a step, and remembering', () => {
  it('opens the step a request names and brings it into view, without the focus', () => {
    const scrolled: Element[] = [];
    scrollSpy(function (this: Element) {
      scrolled.push(this);
    });
    mount(list([{ id: 'a' }, { id: 'b' }, { id: 'c' }], { request: { id: 'c', n: 1 } }));
    expect(isOpen('c')).toBe(true);
    expect(isOpen('a')).toBe(true); // the others are as they were
    expect(scrolled).toContain($('[data-step-fold="c"] h3'));
    expect(document.activeElement).not.toBe(btn('c'));
    expect(localStorage.length).toBe(0);
  });

  it('asks again with a new request number', () => {
    const view = (n: number) => list([{ id: 'a' }, { id: 'b' }], { request: { id: 'b', n } });
    mount(view(1));
    click(btn('b'));
    expect(isOpen('b')).toBe(false);
    act(() => root!.render(view(2)));
    expect(isOpen('b')).toBe(true);
  });

  it('remembers what the dentist leaves open under a key, and starts from the rule when there is nothing remembered', () => {
    const view = () => list([{ id: 'a' }, { id: 'b' }, { id: 'c' }], { rememberKey: 'cc.test.steps' });
    mount(view());
    expect(localStorage.getItem('cc.test.steps')).toBeNull(); // nothing is written until he chooses
    click(btn('c'));
    expect(JSON.parse(localStorage.getItem('cc.test.steps')!)).toEqual({ a: true, c: true });
    remount(view());
    expect(['a', 'b', 'c'].map(isOpen)).toEqual([true, false, true]);
    click(btn('a'));
    click(btn('c'));
    expect(JSON.parse(localStorage.getItem('cc.test.steps')!)).toEqual({});
    remount(view());
    expect(['a', 'b', 'c'].map(isOpen)).toEqual([false, false, false]);
  });

  it('ignores a remembered value that cannot be read', () => {
    localStorage.setItem('cc.test.steps', '{not json');
    mount(list([{ id: 'a' }, { id: 'b' }], { rememberKey: 'cc.test.steps' }));
    expect(['a', 'b'].map(isOpen)).toEqual([true, false]);
  });
});

describe('StepList: the rail', () => {
  const pieces = (id: string) => $$(`[data-step-fold="${id}"] [data-step-head] [data-rail]`);
  const below = (id: string) => pieces(id).find((r) => r.className.includes('top-7'))!;
  const above = (id: string) => pieces(id).find((r) => r.className.includes('h-7'))!;
  const fillOn = (el: Element) => el.querySelector('[data-fold-fill]')!.getAttribute('data-on');

  it('R2: runs 2 px green through finished steps, accent from the last finished one to the current one, dashed grey after it; no line above the first mark nor below the last', () => {
    mount(list([{ id: 'a', state: 'done' }, { id: 'b', state: 'done' }, { id: 'c' }, { id: 'd' }, { id: 'e' }]));
    expect(['a', 'b', 'c', 'd', 'e'].map((id) => pieces(id).length)).toEqual([1, 2, 2, 2, 1]);
    expect(['a', 'b', 'c', 'd'].map((id) => below(id).getAttribute('data-seg'))).toEqual(['green', 'accent', 'dashed', 'dashed']);
    expect(['b', 'c', 'd', 'e'].map((id) => above(id).getAttribute('data-seg'))).toEqual(['green', 'accent', 'dashed', 'dashed']);
    expect(below('a').className).toContain('w-0.5');
    expect(fillOn(below('a'))).toBe('true'); // the green layer is on only on a green segment
    expect(fillOn(below('b'))).toBe('false');
    expect(below('c').className).toContain('repeating-linear-gradient');
    expect(below('b').className).toContain('bg-accent');
  });

  it('R2: the marks are opaque and sit on the line (above it), and the line is drawn at the same place on the page for an open body', () => {
    mount(list([{ id: 'a' }, { id: 'b' }]));
    const mark = $('[data-step-fold="a"] [data-step-mark]')!;
    expect(mark.parentElement!.className).toContain('z-10');
    expect(mark.className).toMatch(/bg-accent|bg-surface|bg-ok-soft|bg-accent-soft/);
    // an open step keeps the line going beside its body (the shared gutter), so it does not stop under the header
    const bodyLine = $('[data-step-fold="a"] [hidden], [data-step-fold="a"] div[id]')!.querySelector('[data-rail]')!;
    expect(bodyLine.className).toContain('start-0');
  });

  it('R2: on the right in Arabic, because every position is logical (start, not left)', () => {
    mount(list([{ id: 'a' }, { id: 'b' }]));
    for (const r of $$('[data-rail]')) expect(r.className).not.toMatch(/\bleft-|\bright-/);
    for (const r of $$('[data-rail]')) expect(r.className).toMatch(/start-/);
  });

  it('R3: the step to do now stands out even when closed: a larger filled mark, a bold title, a tint band on its header', () => {
    mount(list([{ id: 'a', state: 'done', summary: 'Skeletal Class II' }, { id: 'b', defaultOpen: false, summary: 'later' }, { id: 'c' }]));
    // b is the current step and is open at the start: close it to look at the closed row
    click(btn('b'));
    expect($('[data-step-fold="b"]')!.getAttribute('data-current')).toBe('true');
    expect(btn('b').className).toContain('bg-accent-soft');
    expect(btn('c').className).not.toContain('bg-accent-soft');
    const mark = (id: string) => $(`[data-step-fold="${id}"] [data-step-mark]`)!;
    expect(mark('b').className).toContain('bg-accent');
    expect(mark('b').className).toContain('size-[30px]'); // larger than the others (26 px)
    expect(mark('c').className).toContain('size-[26px]');
    const title = (id: string) => btn(id).querySelector('.block')!;
    expect(title('b').className).toContain('font-bold');
    expect(title('c').className).toContain('font-semibold');
    // a finished step: a tick, a title one step quieter, the result line plainly readable
    expect(mark('a').className).toContain('text-ok');
    expect(title('a').className).toContain('text-ink-2');
    expect(btn('a').textContent).toContain('Skeletal Class II');
    expect([...btn('a').querySelectorAll('span')].find((x) => x.textContent === 'Skeletal Class II' && x.children.length === 0)!.className).toContain('text-ink');
  });

  it('R1: a closed row is at least 64 px tall by its class, the chevron is the last thing on it, and it has a soft tint under the finger', () => {
    mount(list([{ id: 'a', state: 'done' }, { id: 'b' }, { id: 'c' }]));
    expect(btn('c').className).toContain('min-h-16');
    expect(btn('c').className).toContain('hover:bg-surface-2');
    expect(btn('c').className).toContain('active:bg-surface-3');
    expect(btn('c').lastElementChild!.getAttribute('data-fold-chevron')).not.toBeNull();
  });

  it('R5: an open step\'s header sticks to the top (inside its own step), a closed one does not, and it is one line while open', () => {
    mount(list([{ id: 'a', summary: 'the result' }, { id: 'b', summary: 'later' }]));
    const head = (id: string) => $(`[data-step-fold="${id}"] [data-step-head]`)!;
    expect(head('a').className).toContain('sticky');
    expect(head('a').className).toContain('var(--fold-top'); // under the bars of the page: the page says how tall they are
    expect(head('b').className).not.toContain('sticky');
    expect(btn('a').className).toContain('min-h-14');
    expect(btn('b').className).toContain('min-h-16');
    // open: the result line is out of sight (the body says it), but still in the page
    expect(btn('a').querySelector('.hidden')!.textContent).toContain('the result');
    click(btn('b'));
    expect(head('b').className).toContain('sticky');
    click(btn('a'));
    expect(head('a').className).not.toContain('sticky');
  });

  it('R5: sticky can be switched off for a screen that cannot take it', () => {
    mount(list([{ id: 'a' }, { id: 'b' }], { sticky: false }));
    expect($('[data-step-fold="a"] [data-step-head]')!.className).not.toContain('sticky');
  });

  it('R5: the scroll maths: a header that moved is brought back to where the finger was; one that did not move is left alone', () => {
    expect(keepHeaderDelta(100, 100)).toBe(0);
    expect(keepHeaderDelta(100, 100.4)).toBe(0);
    expect(keepHeaderDelta(65, 640)).toBe(575); // closed while stuck at the top: its row came back far below, scroll down to it
    expect(keepHeaderDelta(300, 120)).toBe(-180);
  });

  it('R5: closing a step moves the page so its header stays under the finger', () => {
    const by: Array<[number, number]> = [];
    const realScrollBy = window.scrollBy;
    (window as { scrollBy: unknown }).scrollBy = ((x: number, y: number) => by.push([x, y])) as never;
    mount(list([{ id: 'a' }, { id: 'b' }]));
    let top = 65; // stuck at the top of the page while its body scrolls
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      return this.tagName === 'H3' ? ({ top, bottom: top + 20, left: 0, right: 0, width: 0, height: 20, x: 0, y: top, toJSON: () => ({}) } as DOMRect) : real.call(this);
    };
    try {
      act(() => {
        btn('a').click(); // the tap reads where the header is...
        top = 640; // ...then the body under it is gone and the row has come back far below
      });
      expect(by).toEqual([[0, 575]]); // the page scrolls down to it: the header is under the finger again
      // a header that did not move (it was not stuck) is left alone
      by.length = 0;
      act(() => {
        btn('b').click();
      });
      act(() => {
        btn('b').click();
      });
      expect(by).toEqual([]);
    } finally {
      Element.prototype.getBoundingClientRect = real;
      (window as { scrollBy: unknown }).scrollBy = realScrollBy;
    }
  });

  it('R6: the progress is one segment per required step (finished, current, to do) with the words beside it, and does not count an optional step', () => {
    mount(list([{ id: 'a', state: 'done' }, { id: 'b' }, { id: 'c' }, { id: 'd', optional: true }], { progress: true }));
    const segs = $$('[data-fold-progress] [data-segment]');
    expect(segs.map((x) => x.getAttribute('data-segment'))).toEqual(['done', 'current', 'todo']);
    expect($('[data-fold-progress] p')!.textContent).toBe('1 of 3 done');
    // not something to tap
    expect($('[data-fold-progress] button')).toBeNull();
    expect(segs.every((x) => x.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('R7: nothing is rewarded on the first drawing; a step that turns finished afterwards pops its tick and fills the line', async () => {
    const steps = (aDone: boolean) => list([{ id: 'a', state: aDone ? 'done' : 'todo' }, { id: 'b', state: 'done' }]);
    mount(steps(true));
    // already finished when the list appears: no pop, no animated fill
    await act(async () => void (await new Promise((r) => setTimeout(r, 60))));
    expect($('[data-step-fold="a"] [data-step-mark]')!.className).not.toContain('fold-pop');
    act(() => root!.render(steps(false)));
    await act(async () => void (await new Promise((r) => setTimeout(r, 60))));
    expect($('[data-step-fold="a"] [data-step-mark]')!.className).not.toContain('fold-pop'); // going back is not a reward
    act(() => root!.render(steps(true)));
    expect($('[data-step-fold="a"] [data-step-mark]')!.className).toContain('fold-pop');
    expect($('[data-step-fold="a"] [data-rail] [data-fold-fill]')!.className).toContain('fold-fill');
    expect($('[data-step-fold="a"] [data-rail] [data-fold-fill]')!.getAttribute('data-on')).toBe('true');
  });

  it('R7: a list drawn with a finished step in it never plays the reward (it only has the plain tick)', () => {
    mount(list([{ id: 'a', state: 'done' }, { id: 'b' }]));
    expect($('[data-step-fold="a"] [data-step-mark]')!.className).not.toContain('fold-pop');
    expect($('[data-step-fold="a"] [data-rail] [data-fold-fill]')!.className).not.toContain('fold-fill');
  });
});

describe('SectionFold', () => {
  const sec = (props: Partial<React.ComponentProps<typeof SectionFold>> = {}) => (
    <SectionFold title="Findings" {...props}>
      <p data-sbody>inside</p>
    </SectionFold>
  );
  const sbtn = () => $<HTMLButtonElement>('section button[aria-expanded]')!;

  it('is a button in a heading with aria-expanded and aria-controls, closed by default, with the same chevron', () => {
    mount(sec({ summary: '3 items', count: 3 }));
    expect($('section h3 button')).toBe(sbtn());
    expect(sbtn().getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(sbtn().getAttribute('aria-controls')!)!.hasAttribute('hidden')).toBe(true);
    expect(sbtn().className).toContain('min-h-14');
    expect(sbtn().className).toContain('active:bg-surface-3');
    expect(sbtn().querySelector('svg')!.getAttribute('class')).toContain('size-5');
    expect(sbtn().textContent).toContain('3 items');
    expect(sbtn().textContent).toContain('Findings3');
    click(sbtn());
    expect(sbtn().getAttribute('aria-expanded')).toBe('true');
    expect($('[data-sbody]')).not.toBeNull();
    expect($('section')!.getAttribute('data-open')).toBe('true');
  });

  it('takes its body out when closed unless asked to keep it', () => {
    mount(sec({ defaultOpen: true }));
    expect($('[data-sbody]')).not.toBeNull();
    click(sbtn());
    expect($('[data-sbody]')).toBeNull();
    remount(sec({ defaultOpen: true, keepMounted: 'always' }));
    click(sbtn());
    expect($('[data-sbody]')!.closest('[hidden]')).not.toBeNull();
  });

  it('has a card look and a quiet look, and a heading level of the caller\'s', () => {
    mount(sec({ variant: 'card', level: 4 }));
    expect($('section')!.className).toContain('rounded-[var(--radius)]');
    expect($('section h4')).not.toBeNull();
    remount(sec({ variant: 'subtle' }));
    expect($('section')!.className).toContain('border-t');
    expect($('section')!.className).not.toContain('rounded');
  });

  it('can be controlled by the caller', () => {
    const changes: boolean[] = [];
    mount(sec({ open: true, onOpenChange: (o) => changes.push(o) }));
    click(sbtn());
    expect(changes).toEqual([false]);
    expect(sbtn().getAttribute('aria-expanded')).toBe('true'); // the caller decides
  });

  it('remembers its state under a key', () => {
    mount(sec({ rememberKey: 'cc.test.section' }));
    click(sbtn());
    expect(localStorage.getItem('cc.test.section')).toBe('1');
    remount(sec({ rememberKey: 'cc.test.section' }));
    expect(sbtn().getAttribute('aria-expanded')).toBe('true');
    click(sbtn());
    remount(sec({ rememberKey: 'cc.test.section', defaultOpen: true }));
    expect(sbtn().getAttribute('aria-expanded')).toBe('false');
  });
});

describe('every fold header: a real button, 44 px, aria-expanded + aria-controls, and nothing above it moves', () => {
  /** Three siblings: an anchor above, the fold, a block below. Whatever the family, opening the fold leaves the anchor and the header exactly as they were. */
  function checkFamily(name: string, node: (open?: boolean) => ReactNode, header: () => HTMLButtonElement) {
    it(`${name}`, () => {
      mount(
        <div>
          <p data-above>above</p>
          {node()}
        </div>,
      );
      const h = header();
      expect(h.tagName).toBe('BUTTON');
      expect(h.getAttribute('type')).toBe('button');
      expect(h.getAttribute('aria-expanded')).toBe('false');
      const controlled = document.getElementById(h.getAttribute('aria-controls')!);
      expect(controlled).not.toBeNull();
      expect(h.className).toMatch(/min-h-(11|12|14|16)|size-11/);
      const above = $('[data-above]')!.outerHTML;
      click(h);
      expect(header()).toBe(h); // the same element: not rebuilt, so it has not moved
      expect(h.getAttribute('aria-expanded')).toBe('true');
      expect($('[data-above]')!.outerHTML).toBe(above);
    });
  }
  checkFamily('SectionFold (card)', () => <SectionFold title="T">body</SectionFold>, () => $<HTMLButtonElement>('section button[aria-expanded]')!);
  checkFamily('SectionFold (subtle)', () => <SectionFold variant="subtle" title="T">body</SectionFold>, () => $<HTMLButtonElement>('section button[aria-expanded]')!);
  checkFamily('SectionFold (plain, no heading)', () => <SectionFold variant="plain" level="none" title="T">body</SectionFold>, () => $<HTMLButtonElement>('section button[aria-expanded]')!);
  checkFamily(
    'StepFold',
    () => (
      <StepList>
        <StepFold id="x" title="X" state="todo">
          body
        </StepFold>
        <StepFold id="y" title="Y" state="todo">
          body
        </StepFold>
      </StepList>
    ),
    () => btn('y'),
  );
  it('FoldToggle and InfoToggle: a real button with aria-expanded and aria-controls, at least 44 px', () => {
    function Both() {
      const [a, setA] = useState(false);
      const [b, setB] = useState(false);
      return (
        <div>
          <FoldToggle open={a} controls="ft-body" word="Show" onClick={() => setA((v) => !v)} />
          <p id="ft-body" hidden={!a}>
            x
          </p>
          <InfoToggle open={b} controls="it-body" label="What this means" icon={<svg />} onClick={() => setB((v) => !v)} />
          <p id="it-body" hidden={!b}>
            y
          </p>
        </div>
      );
    }
    mount(<Both />);
    const [ft, it] = $$<HTMLButtonElement>('button');
    for (const b of [ft!, it!]) {
      expect(b.getAttribute('aria-expanded')).toBe('false');
      expect(document.getElementById(b.getAttribute('aria-controls')!)).not.toBeNull();
      expect(b.className).toMatch(/min-h-11|size-11/);
    }
    expect(it!.getAttribute('aria-label')).toBe('What this means');
    click(ft!);
    expect(ft!.getAttribute('aria-expanded')).toBe('true');
    expect(ft!.querySelector('svg[data-fold-chevron]')!.getAttribute('class')).toContain('rotate-180');
  });
});

describe('SectionFold: the extras of the converted screens', () => {
  it('shows an icon, a count, a word that says what a tap does, and puts the id on the section and its body where the page asks', () => {
    mount(
      <SectionFold id="wallet" bodyId="wallet-panel" icon={<svg data-ico />} title="History" count={4} toggleWord={{ open: 'Hide', closed: 'Show' }}>
        rows
      </SectionFold>,
    );
    expect($('section')!.id).toBe('wallet');
    expect($('[data-ico]')).not.toBeNull();
    const b = $<HTMLButtonElement>('button')!;
    expect(b.getAttribute('aria-controls')).toBe('wallet-panel');
    expect(b.textContent).toBe('History4Show');
    click(b);
    expect(b.textContent).toBe('History4Hide');
    expect(document.getElementById('wallet-panel')!.textContent).toBe('rows');
  });

  it('can be locked open (a section that only folds on a narrow screen): a heading and nothing to tap', () => {
    mount(
      <SectionFold locked title="Shots">
        list
      </SectionFold>,
    );
    expect($('section h3')!.textContent).toBe('Shots');
    expect($('button')).toBeNull();
    expect($('section [hidden]')).toBeNull();
  });

  it('can be disabled, and the header then cannot be tapped', () => {
    mount(
      <SectionFold disabled title="Preview">
        x
      </SectionFold>,
    );
    expect($<HTMLButtonElement>('button')!.disabled).toBe(true);
  });

  it('keeps the colours a dark surface asks for, on the title and the chevron', () => {
    mount(
      <SectionFold variant="plain" level="none" titleClassName="text-rail-text" chevronClassName="text-rail-text" title="Account">
        x
      </SectionFold>,
    );
    expect([...$$('button span')].find((x) => x.textContent === 'Account' && x.children.length === 0)!.className).toContain('text-rail-text');
    expect($('svg[data-fold-chevron]')!.getAttribute('class')).toContain('text-rail-text');
    expect($('svg[data-fold-chevron]')!.getAttribute('class')).not.toContain('text-ink-3');
  });
});

describe('SectionFoldGroup: sibling sections in one card, with hairlines', () => {
  it('draws its folds as rows with hairlines between them, each header 56 px or taller with the same tint', () => {
    mount(
      <SectionFoldGroup>
        <SectionFold variant="row" title="One">
          a
        </SectionFold>
        <SectionFold variant="row" title="Two">
          b
        </SectionFold>
      </SectionFoldGroup>,
    );
    const group = $('[data-section-group]')!;
    expect(group.className).toContain('divide-y');
    const buttons = $$<HTMLButtonElement>('section button[aria-expanded]');
    expect(buttons).toHaveLength(2);
    for (const b of buttons) {
      expect(b.className).toContain('min-h-14');
      expect(b.className).toContain('active:bg-surface-3');
    }
    expect($$('section')[0]!.className).not.toContain('border');
    click(buttons[1]!);
    expect(buttons[1]!.getAttribute('aria-expanded')).toBe('true');
    expect(buttons[0]!.getAttribute('aria-expanded')).toBe('false');
  });
});
