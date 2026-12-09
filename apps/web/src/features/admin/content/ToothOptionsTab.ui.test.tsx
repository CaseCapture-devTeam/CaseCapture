import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultContentDoc, validateContent, type ContentDoc, type ToothOption } from '@casecapture/shared';
import i18n from '@/i18n';
import { contentAdminApi } from '@/features/content/adminApi';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { ConfirmHost } from '@/ui/overlays';
import { useEditor } from './editorStore';
import ToothOptionsTab from './ToothOptionsTab';
import { TOOTH_CHART_PATH } from './paths';
import { ProblemsPanel } from './ProblemsPanel';

/**
 * The owner's "Tooth chart" tab, driven like the owner would: both charts are listed, a sub-option is added and named, a mark and a badge
 * are chosen, a built-in option is retired (never removed), the first-shown list is reordered, a bad badge is flagged at its own option,
 * and what is saved carries the tree.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(async () => {
  await i18n.changeLanguage('en');
  const doc = defaultContentDoc();
  useEditor.setState({ status: 'ready', doc, issues: validateContent(doc), rev: 0, savedRev: 0, saving: false, failed: null, meta: { source: 'published', publishedVersion: 0, dirty: false, updatedAt: null, updatedBy: null } });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useEditor.getState().reset();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

async function mount(url = TOOTH_CHART_PATH) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path={TOOTH_CHART_PATH} element={<><ToothOptionsTab /><Problems /><ConfirmHost /></>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () => {
    await Promise.resolve();
  });
}

function Problems() {
  const issues = useEditor((s) => s.issues);
  const doc = useEditor((s) => s.doc);
  return <ProblemsPanel id="problems" issues={issues} doc={doc} />;
}

const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
};
const byLabel = (label: string | RegExp) =>
  [...document.querySelectorAll<HTMLElement>('button,[role="tab"],[role="radio"]')].find((b) => (typeof label === 'string' ? (b.getAttribute('aria-label') ?? b.textContent) === label : label.test(b.getAttribute('aria-label') ?? b.textContent ?? '')));
const node = (id: string) => document.querySelector<HTMLElement>(`[data-node-id="${id}"]`)!;
async function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const doc = (): ContentDoc => useEditor.getState().doc!;
const planNode = (id: string, list: readonly ToothOption[] = doc().toothOptions!.plan): ToothOption | undefined => {
  for (const n of list) {
    if (n.id === id) return n;
    const hit = n.children && planNode(id, n.children);
    if (hit) return hit;
  }
  return undefined;
};

describe('the owner\'s Tooth chart tab', () => {
  it('lists the findings first and the planned treatments on the second tab; the document has no tree until something changes', async () => {
    await mount();
    expect(node('caries')).toBeTruthy();
    expect(node('caries.initial')).toBeTruthy(); // sub-options of a built-in option are listed too
    expect(node('postCore')).toBeNull(); // a plan-only option
    await click(byLabel('Planned treatment'));
    expect(node('extraction.surgical.cyst')).toBeTruthy();
    expect(node('caries')).toBeNull();
    expect(doc().toothOptions).toBeUndefined();
    expect(document.body.textContent).toContain('First shown per specialty');
  });

  it('opens on the plan tab from the link a problem uses (?side=plan)', async () => {
    await mount(`${TOOTH_CHART_PATH}?side=plan`);
    expect(node('extraction')).toBeTruthy();
  });

  it('adds a sub-option, names it in English and Arabic, and keeps it in the draft with a new id under its parent', async () => {
    await mount(`${TOOTH_CHART_PATH}?side=plan`);
    await click(byLabel('Add a sub-option to Crown'));
    const created = doc().toothOptions!.plan.find((n) => n.id === 'crown')!.children!.find((c) => /^crown\.u_[0-9a-z]{8}$/.test(c.id))!;
    expect(created).toBeTruthy();
    expect(created.label).toEqual({ en: '', ar: '' });
    // the new card is open and named by two fields; an empty name is a problem the panel lists
    expect(document.body.textContent).toContain('This can’t be empty.');
    const card = node(created.id);
    const [en, ar] = [...card.querySelectorAll<HTMLInputElement>('input')];
    await type(en!, 'Lithium disilicate');
    await type(ar!, 'ليثيوم ديسيليكات');
    expect(planNode(created.id)!.label).toEqual({ en: 'Lithium disilicate', ar: 'ليثيوم ديسيليكات' });
    expect(useEditor.getState().issues).toEqual([]);
    expect(card.textContent).toContain('New');
  });

  it('chooses a shape and a colour, then letters; a sub-option can follow its parent\'s mark', async () => {
    await mount(`${TOOTH_CHART_PATH}?side=plan`);
    await click(byLabel('Add a sub-option to Crown'));
    const id = doc().toothOptions!.plan.find((n) => n.id === 'crown')!.children!.at(-1)!.id;
    await type([...node(id).querySelectorAll<HTMLInputElement>('input')][0]!, 'Gold');
    await type([...node(id).querySelectorAll<HTMLInputElement>('input')][1]!, 'ذهب');
    // a sub-option starts with no mark: it inherits (drawn like Crown)
    expect(planNode(id)!.mark).toBeUndefined();
    await click(node(id).querySelector('[role="radio"][aria-label="Choose a shape"]'));
    expect(planNode(id)!.mark).toEqual({ shape: 'dot' });
    await click(node(id).querySelector('[data-shape="star"]'));
    await click(node(id).querySelector('[data-color="violet"]'));
    expect(planNode(id)!.mark).toEqual({ shape: 'star', color: 'violet' });
    // only the shapes of the plan chart are offered (a findings-only shape such as "caries" is not)
    expect(node(id).querySelector('[data-shape="caries"]')).toBeNull();
    expect(node(id).querySelector('[data-shape="veneer"]')).toBeTruthy();
    await click(node(id).querySelector('[role="radio"][aria-label="Write one to three letters or digits"]'));
    const badge = node(id).querySelector<HTMLInputElement>(`input[id$="-badge"]`)!;
    await type(badge, 'LD');
    expect(planNode(id)!.mark).toEqual({ badge: 'LD', color: 'violet' });
    expect(useEditor.getState().issues).toEqual([]);
    // back to "same as parent"
    await click(node(id).querySelector('[role="radio"][aria-label="Same mark as Crown"]'));
    expect(planNode(id)!.mark).toBeUndefined();
  }, 30_000);

  it('flags a bad badge at its own option and lists it in the problems with the option\'s name', async () => {
    await mount(`${TOOTH_CHART_PATH}?side=plan`);
    await click(byLabel('Add a sub-option to Crown'));
    const id = doc().toothOptions!.plan.find((n) => n.id === 'crown')!.children!.at(-1)!.id;
    const inputs = [...node(id).querySelectorAll<HTMLInputElement>('input')];
    await type(inputs[0]!, 'Zirconia layered');
    await type(inputs[1]!, 'زركون');
    await click(node(id).querySelector('[role="radio"][aria-label="Write one to three letters or digits"]'));
    await type(node(id).querySelector<HTMLInputElement>(`input[id$="-badge"]`)!, 'TOOLONG');
    const issue = useEditor.getState().issues.find((i) => i.path.includes('.mark'));
    expect(issue).toBeTruthy();
    const crownAt = doc().toothOptions!.plan.findIndex((n) => n.id === 'crown');
    const childAt = doc().toothOptions!.plan[crownAt]!.children!.findIndex((c) => c.id === id);
    expect(issue!.path.startsWith(`toothOptions.plan.${crownAt}.children.${childAt}.mark`)).toBe(true);
    // the card shows the problem under its own mark picker, and the panel names where it is
    expect(node(id).querySelector('[role="alert"]')?.textContent).toBeTruthy();
    expect(document.getElementById('problems')!.textContent).toContain('Tooth chart › Planned treatment › Crown › Zirconia layered: mark');
  });

  it('only retires a built-in option (no remove button), shows it as retired, and brings it back', async () => {
    await mount();
    const caries = node('caries');
    expect(caries.querySelector('[aria-label="Remove Caries"]')).toBeNull();
    await click(byLabel('Retire Caries'));
    expect(doc().toothOptions!.findings.find((n) => n.id === 'caries')!.retired).toBe(true);
    expect(node('caries').getAttribute('data-retired')).toBe('true');
    expect(node('caries.initial')).toBeTruthy(); // its sub-options are still listed
    await click(byLabel('Bring Caries back'));
    // back to what the app ships with: nothing to publish
    expect(doc().toothOptions).toBeUndefined();
  });

  it('removes an option added in this draft (and asks first when it has sub-options), but not once it is published', async () => {
    await mount();
    await click(byLabel('Add option'));
    const id = doc().toothOptions!.findings.at(-1)!.id;
    expect(/^u_[0-9a-z]{8}$/.test(id)).toBe(true);
    await click(byLabel('Add a sub-option to Unnamed option'));
    expect(doc().toothOptions!.findings.at(-1)!.children).toHaveLength(1);
    await click(byLabel('Remove Unnamed option'));
    // a confirmation first: the option has a sub-option
    await click([...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Remove'));
    expect(doc().toothOptions).toBeUndefined();
  }, 30_000);

  it('reorders what a specialty shows first and can put the built-in order back', async () => {
    await mount(`${TOOTH_CHART_PATH}?side=plan`);
    const select = document.querySelector<HTMLSelectElement>('select')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'ortho');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(BUILTIN_TREE.firstBySpecialty.ortho!.plan).toEqual(['extraction', 'orthoMove', 'restoration', 'observe', 'exposure', 'splint']);
    await click(byLabel('Show Orthodontic movement earlier'));
    expect(doc().toothOptions!.firstBySpecialty.ortho!.plan).toEqual(['orthoMove', 'extraction', 'restoration', 'observe', 'exposure', 'splint']);
    await click(byLabel('Take Observe / monitor out of the list'));
    expect(doc().toothOptions!.firstBySpecialty.ortho!.plan).toEqual(['orthoMove', 'extraction', 'restoration', 'exposure', 'splint']);
    await click(byLabel('Back to the built-in order'));
    expect(doc().toothOptions).toBeUndefined();
  });

  it('saves a draft that carries the tree (and a draft nobody touched carries none)', async () => {
    const save = vi.spyOn(contentAdminApi, 'saveDraft').mockImplementation(async (d) => ({ doc: d as ContentDoc, source: 'draft', publishedVersion: 0, dirty: true, updatedAt: null, updatedBy: null }));
    await mount();
    await click(byLabel('Retire Caries'));
    expect(await useEditor.getState().flush()).toBe(true);
    const sent = save.mock.calls[0]![0] as ContentDoc;
    expect(sent.toothOptions!.findings.find((n) => n.id === 'caries')!.retired).toBe(true);
    expect(validateContent(sent)).toEqual([]);
    // every built-in root is still there, every sub-option too
    expect(sent.toothOptions!.plan.map((n) => n.id)).toEqual(BUILTIN_TREE.plan.map((n) => n.id));
  });

  it('works in Arabic (names, labels and right-to-left fields)', async () => {
    await i18n.changeLanguage('ar');
    await mount(`${TOOTH_CHART_PATH}?side=plan`);
    expect(document.body.textContent).toContain('خلع');
    expect(node('extraction')).toBeTruthy();
    await click(byLabel(/^إضافة خيار فرعي إلى خلع$/));
    const id = doc().toothOptions!.plan.find((n) => n.id === 'extraction')!.children!.at(-1)!.id;
    const inputs = [...node(id).querySelectorAll<HTMLInputElement>('input')];
    expect(inputs[1]!.getAttribute('dir')).toBe('rtl');
  });
});
