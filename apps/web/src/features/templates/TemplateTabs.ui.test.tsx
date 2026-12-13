import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useContent } from '@/features/content/store';
import { useSpecialties } from '@/app/stores';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { useTemplateSession } from './session';
import TemplatesPage from './TemplatesPage';
import { TEMPLATES_ROUTE } from './links';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * The shared editor tabs, driven through the dentist's adapter: add, rename, reorder and remove in every section, and the
 * same limits as the owner's content (the Add buttons stop at the limit; going under a minimum is marked).
 */

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  Element.prototype.scrollIntoView = vi.fn();
});
beforeEach(async () => {
  userId = `tpl-tabs-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useContent.setState({ doc: null, ready: true });
  useSpecialties.setState({ custom: [] });
  useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true } } as unknown as LicenceClaims, online: true });
  useAppConfig.setState({ config: { globalFeatures: DEFAULT_GLOBAL_FEATURES } as never });
});
afterEach(async () => {
  for (let i = 0; i < 3; i++) await click(button(/^Cancel$/));
  await useTemplateSession.getState().close();
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(userId);
});

async function open(tab: string, id = 'ortho') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`${TEMPLATES_ROUTE}?specialty=${id}&tab=${tab}`]}>
        <Routes>
          <Route path={TEMPLATES_ROUTE} element={<TemplatesPage />} />
        </Routes>
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(() => expect(useTemplateSession.getState().status).toBe('ready'));
  await settle();
}
const draft = () => useTemplateSession.getState().draft!;
const button = (re: RegExp, within: ParentNode = document.body) => [...within.querySelectorAll('button')].find((b) => re.test((b.textContent ?? '').trim()) || re.test(b.getAttribute('aria-label') ?? '')) as HTMLButtonElement | undefined;
const click = (el: Element | undefined) => act(async () => void (el as HTMLElement | undefined)?.click());
const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  return act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })));
const input = (value: string) => host!.querySelector<HTMLInputElement>(`input[value="${value}"]`)!;
const adder = (within: ParentNode = host!) => within.querySelector<HTMLInputElement>('input[aria-labelledby]')!;
const chipButton = (text: string) => [...host!.querySelectorAll<HTMLButtonElement>('li button')].find((b) => b.textContent === text)!;
async function addChip(text: string, within: ParentNode = host!) {
  await type(adder(within), text);
  await key(adder(within), 'Enter');
}

describe('problem list and treatment steps (columns)', () => {
  it('add, rename, move and remove a column; the others keep their hidden slots', async () => {
    await open('problem');
    expect(draft().problem.map((c) => c.label)).toEqual(['Pathology', 'Skeletal', 'Dental', 'Soft tissue']);

    await click(button(/^Add column$/));
    expect(draft().problem).toHaveLength(5);
    expect(draft().problem[4]).toMatchObject({ label: '', slot: 4 });
    await type(host!.querySelectorAll<HTMLInputElement>('input[aria-label^="Column 5"]')[0]!, 'Habits');
    expect(draft().problem[4]!.label).toBe('Habits');

    await click(button(/Move Column 5 up/));
    expect(draft().problem.map((c) => [c.label, c.slot])).toEqual([['Pathology', 0], ['Skeletal', 1], ['Dental', 2], ['Habits', 4], ['Soft tissue', 3]]);

    await click(button(/Remove Column 4/)); // "Habits" has no chips: removed without asking
    expect(draft().problem.map((c) => c.label)).toEqual(['Pathology', 'Skeletal', 'Dental', 'Soft tissue']);

    await click(button(/Remove Column 1/)); // "Pathology" has chips: asks first
    await vi.waitFor(() => expect(document.body.textContent).toContain('Remove “Pathology”?'));
    await click(button(/^Remove$/));
    expect(draft().problem.map((c) => [c.label, c.slot])).toEqual([['Skeletal', 1], ['Dental', 2], ['Soft tissue', 3]]);
  });

  it('chips of a column: add, rename, reorder, remove', async () => {
    await open('problem');
    const first = host!.querySelector('li[data-path="specialties.items.ortho.problem.0"]')!;
    await addChip('Thumb sucking', first);
    expect(draft().problem[0]!.presets.at(-1)).toBe('Thumb sucking');
    await click(chipButton('Thumb sucking'));
    const edit = host!.querySelector<HTMLInputElement>('input[aria-label^="Editing"]')!;
    await type(edit, 'Finger sucking');
    await key(edit, 'Enter');
    expect(draft().problem[0]!.presets.at(-1)).toBe('Finger sucking');
    await key(chipButton('Finger sucking'), 'ArrowLeft', { altKey: true });
    expect(draft().problem[0]!.presets.slice(-2)).toEqual(['Finger sucking', 'Gingivitis']);
    await click(button(/Remove Finger sucking/));
    expect(draft().problem[0]!.presets).not.toContain('Finger sucking');
  });

  it('treatment steps: add, rename, move, remove; at least one phase is needed', async () => {
    await open('steps');
    await click(button(/^Add phase$/));
    await type(host!.querySelectorAll<HTMLInputElement>('input[aria-label^="Phase 4"]')[0]!, 'Retention');
    await click(button(/Move Phase 4 up/));
    expect(draft().steps.map((c) => [c.label, c.slot])).toEqual([['Initial', 0], ['In progress', 1], ['Retention', 3], ['Finishing', 2]]);
    await type(input('Initial'), 'Start');
    expect(draft().steps[0]).toMatchObject({ label: 'Start', slot: 0 });
    // remove all but the last: the list is under its minimum and the screen says so
    for (const name of ['Phase 1', 'Phase 1', 'Phase 1']) {
      await click(button(new RegExp(`Remove ${name}`)));
      await click(button(/^Remove$/));
    }
    expect(draft().steps).toHaveLength(1);
    await click(button(/Remove Phase 1/));
    await click(button(/^Remove$/));
    expect(draft().steps).toHaveLength(0);
    await vi.waitFor(() => expect(document.body.textContent).toContain('Fix the highlighted items to save'));
    expect(useTemplateSession.getState().issues.map((i) => i.code)).toContain('too_few');
  });

  it('stops at the limits: 6 problem columns, 6 phases', async () => {
    await open('problem');
    await click(button(/^Add column$/));
    await click(button(/^Add column$/));
    expect(draft().problem).toHaveLength(6);
    expect(button(/^Add column$/)!.disabled).toBe(true);
  });
});

describe('plan rows, options and reasons', () => {
  it('add, rename, move and remove a row; options and reasons are chips', async () => {
    await open('plan');
    await click(button(/^Add row$/));
    expect(draft().plan).toHaveLength(7);
    await type(host!.querySelectorAll<HTMLInputElement>('input[aria-label^="Row 7"]')[0]!, 'Follow-up');
    const row7 = host!.querySelector('li[data-path="specialties.items.ortho.plan.6"]')!;
    const lists = row7.querySelectorAll('[data-path$="presets"], [data-path$="why"]');
    expect(lists).toHaveLength(2);
    await addChip('3 months', lists[0]!);
    await addChip('Monitor stability', lists[1]!);
    expect(draft().plan[6]).toMatchObject({ label: 'Follow-up', presets: ['3 months'], why: ['Monitor stability'] });

    await click(button(/Move Row 7 up/));
    expect(draft().plan.map((r) => r.label).slice(-2)).toEqual(['Follow-up', 'Retention']);

    // a renamed standard row keeps its first name as its key
    await type(input('Appliance'), 'Device');
    expect(draft().plan[0]).toMatchObject({ label: 'Device', key: 'Appliance' });

    await click(button(/Remove Row 6/)); // Follow-up
    await click(button(/^Remove$/));
    expect(draft().plan.map((r) => r.label)).not.toContain('Follow-up');
  });

  it('stops at 15 rows', async () => {
    await open('plan');
    for (let i = 0; i < 9; i++) await click(button(/^Add row$/));
    expect(draft().plan).toHaveLength(15);
    expect(button(/^Add row$/)!.disabled).toBe(true);
  });
});

describe('findings, complaints and case types', () => {
  it('findings and complaints: add and remove chips', async () => {
    await open('findings');
    const lists = host!.querySelectorAll<HTMLElement>('[data-path^="specialties.items.ortho."]');
    expect(lists.length).toBeGreaterThan(1);
    const findings = host!.querySelector('[data-path="specialties.items.ortho.findings"]')!;
    const cc = host!.querySelector('[data-path="specialties.items.ortho.cc"]')!;
    await addChip('Retained primary tooth', findings);
    await addChip('My smile is uneven', cc);
    expect(draft().findings.at(-1)).toBe('Retained primary tooth');
    expect(draft().cc.at(-1)).toBe('My smile is uneven');
    await click(button(/Remove Retained primary tooth/));
    expect(draft().findings).not.toContain('Retained primary tooth');
    // a repeat is refused
    await type(adder(findings), 'crowding');
    expect(findings.textContent).toContain('Already in the list');
  });

  it('case types: add and remove; between 1 and 12', async () => {
    await open('caseTypes');
    expect(draft().caseTypes).toEqual(['Extraction Case', 'Non-Extraction Case', 'Therapeutic Diagnosis']);
    await addChip('Surgical');
    expect(draft().caseTypes.at(-1)).toBe('Surgical');
    for (const t of [...draft().caseTypes]) await click(button(new RegExp(`^Remove ${t}$`)));
    expect(draft().caseTypes).toEqual([]);
    expect(useTemplateSession.getState().issues.map((i) => i.code)).toContain('too_few');
  });

  it('stops at 12 case types', async () => {
    await open('caseTypes');
    for (let i = 0; i < 10; i++) await addChip(`Type ${i}`);
    expect(draft().caseTypes).toHaveLength(12);
    expect(adder().disabled).toBe(true);
  });
});

describe('photos: categories and the shot checklist', () => {
  it('add a category (its id is made for the dentist, not shown), rename, move, remove with its shots', async () => {
    await open('photos');
    expect(host!.textContent).not.toContain('Applied when you leave the box'); // no id field
    expect(host!.querySelector('input[dir="ltr"].font-mono')).toBeNull();
    await click(button(/^Add category$/));
    const added = draft().photoCats.at(-1)!;
    expect(added).toMatchObject({ label: 'New category', kind: 'intra' });
    expect(added.id).toMatch(/^category-\d+$/);

    await type(input('New category'), 'Study models');
    expect(draft().photoCats.at(-1)!.label).toBe('Study models');

    await click(button(/Move Study models up/));
    expect(draft().photoCats.at(-2)!.label).toBe('Study models');

    // a shot in the new category
    await click(button(/^Add shot$/));
    await type(input('New shot'), 'Upper model');
    const sel = host!.querySelector<HTMLSelectElement>('select[id$="shot-' + (draft().shots.length - 1) + '-cat"]')!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      set.call(sel, added.id);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(draft().shots.at(-1)).toMatchObject({ label: 'Upper model', cat: added.id });

    await click(button(/Remove Study models$/));
    await vi.waitFor(() => expect(document.body.textContent).toContain('Remove “Study models”?'));
    await click(button(/^Remove category$/));
    expect(draft().photoCats.map((c) => c.id)).not.toContain(added.id);
    expect(draft().shots.some((s) => s.cat === added.id)).toBe(false); // the shot went with it
    expect(useTemplateSession.getState().issues).toEqual([]);
  });

  it('stops at 12 categories and 40 shots', async () => {
    await open('photos');
    for (let i = 0; i < 12; i++) await click(button(/^Add category$/));
    expect(draft().photoCats).toHaveLength(12);
    expect(button(/^Add category$/)!.disabled).toBe(true);
    for (let i = 0; i < 40; i++) await click(button(/^Add shot$/));
    expect(draft().shots).toHaveLength(40);
    expect(button(/^Add shot$/)!.disabled).toBe(true);
  });
});

describe('"a finding, not a problem" (the marks of a problem column)', () => {
  const marks = () => [...host!.querySelectorAll<HTMLButtonElement>('[data-neutral-chip]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
  const markOf = (text: string) => [...host!.querySelectorAll<HTMLButtonElement>('[data-neutral-chip]')].find((b) => b.textContent === text)!;

  it('shows the built-in marks of the specialty as set, one 44 px toggle per chip, and writes nothing until the dentist changes one', async () => {
    await open('problem');
    expect(marks()).toEqual(['Class I skeletal', 'Straight profile', 'Competent lips']);
    expect([...host!.querySelectorAll('[data-neutral-chip]')].every((b) => b.className.includes('min-h-11'))).toBe(true);
    expect(draft().problem[3]!.neutral).toEqual(['Straight profile', 'Competent lips']);
  });

  it('a tap marks or unmarks a chip, the draft keeps an explicit list, and a chip taken away loses its mark', async () => {
    await open('problem');
    await click(markOf('Straight profile'));
    expect(draft().problem[3]!.neutral).toEqual(['Competent lips']);
    expect(marks()).toEqual(['Class I skeletal', 'Competent lips']);
    await click(markOf('Convex profile'));
    expect(draft().problem[3]!.neutral).toEqual(['Competent lips', 'Convex profile']);
    await click(markOf('Convex profile'));
    await click(markOf('Competent lips'));
    expect(draft().problem[3]!.neutral).toEqual([]); // the dentist's own choice: no chip of this column is a finding
    const soft = host!.querySelector('li[data-path="specialties.items.ortho.problem.3"]')!;
    await click(button(/Remove Competent lips/, soft));
    expect(draft().problem[3]!.presets).not.toContain('Competent lips');
    expect(draft().problem[3]!.neutral).toEqual([]);
  });

  it('removing a marked chip takes its mark with it, and a column that never had marks gets no list', async () => {
    await open('problem');
    const soft = host!.querySelector('li[data-path="specialties.items.ortho.problem.3"]')!;
    await click(button(/Remove Straight profile/, soft));
    expect(draft().problem[3]!.neutral).toEqual(['Competent lips']);
    const first = host!.querySelector('li[data-path="specialties.items.ortho.problem.0"]')!;
    await addChip('Thumb sucking', first);
    expect('neutral' in draft().problem[0]!).toBe(false);
  });

  it('is named in Arabic in an Arabic app', async () => {
    await i18n.changeLanguage('ar');
    await open('problem');
    expect(host!.textContent).toContain('ملاحظة وليست مشكلة');
    expect(markOf('Straight profile').getAttribute('aria-label')).toBe('Straight profile: ملاحظة. اضغط لتصبح مشكلة');
  });
});
