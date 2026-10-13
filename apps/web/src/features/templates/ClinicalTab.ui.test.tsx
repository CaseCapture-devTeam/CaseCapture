import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, defaultContentDoc, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useContent } from '@/features/content/store';
import { useSpecialties, getSpecialty } from '@/app/stores';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { OWN_FIELD_LIMIT, effectiveWidgets, toolSetting } from '@/features/specialties/widgets/clinicalConfig';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { blankCase } from '@/features/cases/repo';
import { useTemplateSession } from './session';
import TemplatesPage from './TemplatesPage';
import { TEMPLATES_ROUTE } from './links';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

/**
 * The "Clinical records" tab of My specialty templates, driven like a dentist would: switch tools on and off, reorder, open a tool,
 * edit a normal value and reset it, hide a field, add own fields (with the checks and the limit of ten), in English and Arabic.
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
  userId = `tpl-clinical-ui-${++n}`;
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
  await i18n.changeLanguage('en');
});

async function open(id = 'ortho', tab = 'clinical') {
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
  await vi.waitFor(() => expect(host!.querySelector('[data-clinical-tab]')).toBeTruthy());
}
const draft = () => useTemplateSession.getState().draft!;
const cfg = () => draft().clinical;
const text = () => host!.textContent ?? '';
const button = (re: RegExp, within: ParentNode = document.body) => [...within.querySelectorAll('button')].find((b) => re.test((b.textContent ?? '').trim()) || re.test(b.getAttribute('aria-label') ?? '')) as HTMLButtonElement | undefined;
const click = (el: Element | undefined | null) => act(async () => void (el as HTMLElement | undefined)?.click());
const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  return act(async () => {
    input.focus();
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
/** Type a number and leave the field: a number is taken when the dentist leaves it, never key by key. */
function commit(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  return act(async () => {
    input.focus();
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.blur();
  });
}
const toolIds = () => [...host!.querySelectorAll('ol > li[data-tool]')].map((li) => li.getAttribute('data-tool'));
const tool = (id: string) => host!.querySelector<HTMLElement>(`li[data-tool="${id}"]`)!;
const norm = (key: string) => host!.querySelector<HTMLElement>(`[data-norm-field="${key}"]`)!;
const numInput = (within: ParentNode, label: RegExp) => [...within.querySelectorAll<HTMLInputElement>('input')].find((i) => label.test(i.getAttribute('aria-label') ?? ''))!;
async function expand(id: string, ready: string) {
  await click(tool(id).querySelector('button[aria-expanded]'));
  await vi.waitFor(() => expect(host!.querySelector(ready)).toBeTruthy());
}

describe('the list of tools', () => {
  it('shows the specialty tools in order, each with its description, and every other tool to add', async () => {
    await open();
    expect(toolIds()).toEqual(['teeth', 'ceph', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
    expect(text()).toContain('Tools in your Clinical step');
    expect(text()).toContain('In use: 5');
    expect(tool('ceph').textContent).toContain('Cephalometric tracing');
    expect(tool('ceph').textContent).toContain('Cephalometric measurements.');
    expect(host!.querySelector('[data-other-tool="shade"]')).toBeTruthy();
    expect(host!.querySelector('[data-other-tool="ceph"]')).toBeNull();
    expect(text()).toContain('Normal values you change are your own responsibility');
    expect(draft().clinical).toBeUndefined(); // nothing is saved until the first edit
    expect(await db.templates.count()).toBe(0);
  });

  it('remove, add (any known tool, not only the standard ones), reorder, then Reset to standard', async () => {
    await open();
    expect(button(/^Reset tools to standard$/)).toBeUndefined(); // nothing differs yet
    await click(button(/Remove Cephalometric tracing from the Clinical step/));
    expect(toolIds()).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
    expect(host!.querySelector('[data-other-tool="ceph"]')).toBeTruthy();

    await click(button(/Add Shade guide to the Clinical step/));
    expect(toolIds()).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'teethPlan', 'shade']);
    await click(button(/Move Shade guide up/));
    expect(effectiveWidgets(cfg()!)).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'shade', 'teethPlan']);
    expect(toolIds()).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'shade', 'teethPlan']);
    expect(tool('shade').textContent).toContain('Added by you');
    expect(button(/Move Tooth chart up/)!.disabled).toBe(true);

    // saved by itself, and the specialty's tool list follows
    await vi.waitFor(async () => expect((await db.templates.get('ortho'))!.widgets).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'shade', 'teethPlan']));

    await click(button(/^Reset tools to standard$/));
    expect(toolIds()).toEqual(['teeth', 'ceph', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
    expect(button(/^Reset tools to standard$/)).toBeUndefined();
    await vi.waitFor(async () => expect((await db.templates.get('ortho'))!.clinical).toBeUndefined()); // back to following the standard
  });

  it('undo and redo work for these edits like for the other tabs', async () => {
    await open();
    await click(button(/Remove Case complexity from the Clinical step/));
    expect(toolIds()).not.toContain('caseComplexity');
    await click(button(/^Undo last change$/));
    expect(toolIds()).toContain('caseComplexity');
    await click(button(/^Redo$/));
    expect(toolIds()).not.toContain('caseComplexity');
  });

  it('Reset all clinical settings asks first, then removes the whole section', async () => {
    await open();
    await click(button(/Remove Case complexity from the Clinical step/));
    await click(button(/^Reset all clinical settings$/));
    await vi.waitFor(() => expect(document.body.textContent).toContain('Reset all clinical settings of Orthodontics?'));
    await click([...document.querySelectorAll('[role="dialog"] button')].find((b) => /^Reset everything$/.test(b.textContent ?? '')));
    await settle();
    expect(draft().clinical).toBeUndefined();
    expect(toolIds()).toEqual(['teeth', 'ceph', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
  });
});

describe('the tool rows (the shared numbered fold)', () => {
  it('shows the number on every screen, keeps the move and remove buttons beside the header (not inside it), and opens without moving anything above', async () => {
    await open();
    const header = tool('orthoAnalysis').querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(header.getAttribute('aria-label')).toMatch(/^Settings of /);
    expect(header.className).toContain('min-h-16'); // a closed row is 64 px or taller
    expect(document.getElementById(header.getAttribute('aria-controls')!)).not.toBeNull();
    // the number is a plain circle, visible at every width (it was hidden below the sm width)
    const mark = tool('orthoAnalysis').querySelector('[data-step-mark]')!;
    expect(mark.textContent).toBe('3');
    expect(mark.className).not.toContain('hidden');
    // the three icon buttons sit beside the header, never inside it
    const remove = button(/Remove Orthodontic analysis from the Clinical step/)!;
    expect(tool('orthoAnalysis').contains(remove)).toBe(true);
    expect(header.contains(remove)).toBe(false);
    expect(tool('orthoAnalysis').querySelector('h3')!.contains(remove)).toBe(false);
    const above = tool('ceph').outerHTML;
    await click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(tool('ceph').outerHTML).toBe(above);
  });
});

describe('normal values', () => {
  it('shows the standard value beside the edited one; editing, then Reset to standard (per field and per tool)', async () => {
    await open();
    await expand('ceph', '[data-norm-field="sna"]');
    const sna = norm('sna');
    expect(sna.textContent).toContain('Standard: 82');
    expect(sna.textContent).toContain('Standard: 2');
    const mean = numInput(sna, /: Normal value$/);
    expect(mean.value).toBe('82');

    await commit(mean, '84');
    expect(toolSetting(cfg(), 'ceph')!.edits).toEqual({ sna: { norm: { mean: 84, sd: 2 } } });
    expect(sna.textContent).toContain('Edited');
    expect(sna.textContent).toContain('Standard: 82'); // the standard stays visible
    expect(tool('ceph').textContent).toContain('Own normal values');
    expect(text()).toContain('Norms: customised by the dentist');
    await vi.waitFor(async () => expect(toolSetting((await db.templates.get('ortho'))!.clinical, 'ceph')!.edits).toBeDefined());

    await click(button(/^Reset SNA/, sna));
    expect(toolSetting(cfg(), 'ceph')?.edits).toBeUndefined();
    expect(numInput(norm('sna'), /: Normal value$/).value).toBe('82');

    await commit(numInput(norm('sna'), /: Normal value$/), '85');
    await commit(numInput(norm('snb'), /: Normal value$/), '81');
    expect(Object.keys(toolSetting(cfg(), 'ceph')!.edits!)).toEqual(['sna', 'snb']);
    await click(button(/^Reset all normal values of this tool$/));
    expect(toolSetting(cfg(), 'ceph')?.edits).toBeUndefined();
    expect(text()).not.toContain('Own normal values');
  });

  it('a number is taken when the field is left, not key by key; digits are rounded to what the field shows', async () => {
    await open();
    await expand('ceph', '[data-norm-field="sna"]');
    const mean = () => numInput(norm('sna'), /: Normal value$/);
    // half-typed "8" on the way to "84": nothing is saved
    await type(mean(), '8');
    expect(cfg()).toBeUndefined();
    await type(mean(), '84.26');
    expect(cfg()).toBeUndefined();
    await act(async () => mean().blur());
    expect(toolSetting(cfg(), 'ceph')!.edits).toEqual({ sna: { norm: { mean: 84.3, sd: 2 } } }); // one digit, like the field
    expect(mean().value).toBe('84.3');
    // Enter takes it too
    await type(mean(), '85');
    await act(async () => void mean().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    expect(toolSetting(cfg(), 'ceph')!.edits).toEqual({ sna: { norm: { mean: 85, sd: 2 } } });
    // Arabic digits and a decimal comma read as numbers
    await commit(mean(), '٨٤٫٥');
    expect(toolSetting(cfg(), 'ceph')!.edits).toEqual({ sna: { norm: { mean: 84.5, sd: 2 } } });
  });

  it('something that is not a number is not taken: it says so while typed and goes back to the stored value when the field is left', async () => {
    await open();
    await expand('ceph', '[data-norm-field="sna"]');
    const mean = () => numInput(norm('sna'), /: Normal value$/);
    await type(mean(), 'abc');
    expect(norm('sna').querySelector('[role="alert"]')).toBeTruthy();
    await act(async () => mean().blur());
    expect(mean().value).toBe('82');
    expect(norm('sna').querySelector('[role="alert"]')).toBeNull();
    expect(cfg()).toBeUndefined();
    // cleared and left: the same
    await commit(mean(), '');
    expect(mean().value).toBe('82');
    expect(cfg()).toBeUndefined();
    expect(useTemplateSession.getState().save).not.toBe('saved');
  });

  it('a spread of zero blocks saving with a clear line, and a number outside the field’s range too', async () => {
    await open();
    await expand('ceph', '[data-norm-field="sna"]');
    await commit(numInput(norm('sna'), /: Spread/), '0');
    await vi.waitFor(() => expect(useTemplateSession.getState().clinicalIssues.map((i) => i.code)).toEqual(['badSpread']));
    expect(norm('sna').textContent).toContain('The spread must be above zero.');
    expect(useTemplateSession.getState().save).toBe('invalid');
    expect(host!.querySelector('nav[aria-label="Parts of the specialty"]')!.textContent).toContain('1'); // the tab is marked
    await commit(numInput(norm('sna'), /: Spread/), '2.5');
    await vi.waitFor(() => expect(useTemplateSession.getState().clinicalIssues).toEqual([]));
    await commit(numInput(norm('sna'), /: Normal value$/), '500');
    await vi.waitFor(() => expect(useTemplateSession.getState().clinicalIssues.map((i) => i.code)).toEqual(['outOfRange']));
    expect(norm('sna').textContent).toContain('outside the values the field accepts');
  });

  it('band limits that are fixed are edited as their own limits, with the standard beside them; the wording follows', async () => {
    await open();
    await expand('orthoAnalysis', '[data-norm-field="overjet"]');
    const oj = norm('overjet');
    const bands = [...oj.querySelectorAll<HTMLElement>('[data-band]')];
    expect(bands.map((x) => x.getAttribute('data-band'))).toEqual(['gte:0|lt:1', 'gt:9', 'gt:6', 'gt:3.5', 'gte:1|lte:3.5']);
    const band = oj.querySelector<HTMLElement>('[data-band="gt:6"]')!;
    expect(band.textContent).toContain('Standard: > 6');
    expect(band.textContent).toContain('more than 6 mm');
    await commit(numInput(band, /Above$/), '7');
    expect(toolSetting(cfg(), 'orthoAnalysis')!.edits!.overjet!.bands).toEqual({ 'gt:6': { gt: 7 } });
    // the wording shown is the wording the reading will have
    expect(oj.querySelector('[data-band="gt:6"] [data-band-label]')!.textContent).toBe('Markedly increased overjet (more than 7 mm)');
    await commit(numInput(oj.querySelector<HTMLElement>('[data-band="gt:6"]')!, /Above$/), '6');
    expect(toolSetting(cfg(), 'orthoAnalysis')?.edits).toBeUndefined(); // typed back to the standard: no edit
    // a zero limit is a definition: only the 1 of "0 to under 1 mm" is offered, and "reverse overjet" is listed as fixed
    expect(oj.querySelector('[data-band="gte:0|lt:1"]')!.querySelectorAll('input')).toHaveLength(1);
    expect(oj.querySelector('[data-fixed-band="lt:0"]')!.textContent).toContain('zero is a definition');
  });

  it('a limit that is the edge of the normal range moves together with it, in one step', async () => {
    await open();
    await expand('orthoAnalysis', '[data-norm-field="overjet"]');
    await commit(numInput(norm('overjet'), /: High end$/), '4');
    expect(toolSetting(cfg(), 'orthoAnalysis')!.edits).toEqual({ overjet: { norm: { low: 1, high: 4 }, bands: { 'gte:1|lte:3.5': { lte: 4 }, 'gt:3.5': { gt: 4 } } } });
    expect(useTemplateSession.getState().clinicalIssues).toEqual([]);
    await click(button(/^Reset Overjet/, norm('overjet')));
    expect(toolSetting(cfg(), 'orthoAnalysis')?.edits).toBeUndefined();
  });

  it('what a rule of the tool reads, and advice tied to a published number, are shown but not editable, with the reason', async () => {
    await open();
    await expand('ceph', '[data-norm-field="sna"]');
    const anb = norm('anb');
    expect(anb.querySelectorAll('input')).toHaveLength(0);
    expect(anb.querySelector('[data-norm-locked="rule"]')!.textContent).toContain('uses the standard value');
    await click(button(/Add Medical risk to the Clinical step/));
    await expand('medicalRisk', '[data-norm-field="inr"]');
    const inr = norm('inr');
    expect(inr.querySelectorAll('input')).toHaveLength(0);
    expect(inr.querySelector('[data-fixed-bands]')!.textContent).toContain('Below 4: minor oral surgery can usually proceed');
    expect(inr.querySelector('[data-fixed-bands]')!.textContent).toContain('tied to the published number');
  });

  it('edits that no longer match the tool are named, ignored, and can be removed', async () => {
    await db.templates.put({
      ...BUILT_IN_SPECIALTIES.ortho!,
      id: 'ortho',
      baseId: 'ortho',
      updatedAt: 1,
      baseVersion: 0,
      clinical: { v: 1, baseTools: BUILT_IN_SPECIALTIES.ortho!.widgets, tools: BUILT_IN_SPECIALTIES.ortho!.widgets.map((id) => ({ id, on: true, ...(id === 'orthoAnalysis' ? { edits: { overjet: { bands: { '0': { gt: 5 } } }, gone: { norm: { mean: 1, sd: 1 } } } } : {}) })) },
    } as never);
    await useSpecialties.getState().load();
    await open();
    await expand('orthoAnalysis', '[data-norm-field="overjet"]');
    expect(tool('orthoAnalysis').querySelector('[data-stale-edits]') ?? [...tool('orthoAnalysis').querySelectorAll('div')].find((d) => /no longer match this tool/.test(d.textContent ?? ''))).toBeTruthy();
    await click(button(/^Remove them$/, tool('orthoAnalysis')));
    expect(toolSetting(cfg(), 'orthoAnalysis')?.edits).toBeUndefined();
    expect(tool('orthoAnalysis').textContent).not.toContain('no longer match this tool');
  });

  it('the allowed entry range is never offered', async () => {
    await open();
    await expand('ceph', '[data-norm-field="sna"]');
    expect(tool('ceph').textContent).not.toMatch(/\bmin\b|\bmax\b|entry range/i);
    expect([...norm('sna').querySelectorAll('input')]).toHaveLength(2);
  });
});

describe('what a tool reads from other tools', () => {
  it('says what Case complexity reads, and warns when a source tool is off or a source field is hidden', async () => {
    await open();
    await expand('caseComplexity', '[data-reads]');
    const reads = () => tool('caseComplexity').querySelector<HTMLElement>('[data-reads]')!;
    expect(reads().querySelector('[data-read-from="orthoAnalysis"]')!.textContent).toContain('Orthodontic analysis');
    expect(reads().querySelector('[data-read-from="orthoAnalysis"]')!.textContent).toContain('Overjet');
    expect(reads().querySelector('[data-read-from="ceph"]')!.textContent).toContain('Cephalometric tracing');
    expect(reads().querySelector('[data-read-off]')).toBeNull();
    expect(reads().querySelector('[data-read-hidden]')).toBeNull();
    // the source tool is switched off in this template
    await click(button(/Remove Orthodontic analysis from the Clinical step/));
    expect(reads().querySelector('[data-read-from="orthoAnalysis"] [data-read-off]')!.textContent).toContain('Orthodontic analysis is off in your template');
    // switched on again, but its field is hidden
    await click(button(/Add Orthodontic analysis to the Clinical step/));
    expect(reads().querySelector('[data-read-off]')).toBeNull();
    await expand('orthoAnalysis', '[data-norm-field="overjet"]');
    await click(button(/^Choose fields/, tool('orthoAnalysis')));
    await click(tool('orthoAnalysis').querySelector('input[aria-label^="Show Overjet"]'));
    expect(reads().querySelector('[data-read-from="orthoAnalysis"] [data-read-hidden]')!.textContent).toContain('hidden in Orthodontic analysis');
  });
});

describe('default analyses, hidden fields, exports', () => {
  it('chooses the analyses that are on for new cases (at least one stays on) and goes back to standard', async () => {
    await open();
    await expand('ceph', 'fieldset');
    const box = (label: RegExp) => [...tool('ceph').querySelectorAll<HTMLInputElement>('fieldset input[type="checkbox"]')].find((i) => label.test(i.closest('label')!.textContent ?? ''))!;
    expect(box(/^Steiner/).checked).toBe(true);
    expect(box(/^McNamara/).checked).toBe(false);
    await click(box(/^McNamara/));
    expect(toolSetting(cfg(), 'ceph')!.sets).toEqual(['steiner', 'tweed', 'extras', 'mcnamara']);
    await click(box(/^Steiner/));
    await click(box(/^Tweed/));
    await click(box(/^Other measurements/));
    await click(box(/^McNamara/)); // the last one cannot be switched off
    expect(box(/^McNamara/).checked).toBe(true);
    expect(box(/^McNamara/).disabled).toBe(true);
    expect(toolSetting(cfg(), 'ceph')!.sets).toEqual(['mcnamara']);
    await click(button(/^Back to standard analyses$/));
    expect(toolSetting(cfg(), 'ceph')?.sets).toBeUndefined();
  });

  it('hides a field for new input (it stays in the schema) and the count shows', async () => {
    await open();
    await expand('orthoAnalysis', '[data-norm-field="overjet"]');
    await click(button(/^Choose fields \(0 hidden\)$/, tool('orthoAnalysis')));
    const box = tool('orthoAnalysis').querySelector<HTMLInputElement>('input[aria-label^="Show Overjet"]')!;
    expect(box.checked).toBe(true);
    await click(box);
    expect(toolSetting(cfg(), 'orthoAnalysis')!.hide).toEqual(['overjet']);
    expect(tool('orthoAnalysis').textContent).toContain('Hidden fields: 1');
    expect(text()).toContain('still shown, and exported, in a case that already has a value');
    await click(box);
    expect(toolSetting(cfg(), 'orthoAnalysis')?.hide).toBeUndefined();
  });

  it('"Include in exports" is on by default and can be switched off', async () => {
    await open();
    await expand('ceph', '[role="switch"]');
    const sw = tool('ceph').querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    await click(sw);
    expect(toolSetting(cfg(), 'ceph')!.export).toBe(false);
    expect(tool('ceph').textContent).toContain('Not in exports');
    await click(sw);
    expect(toolSetting(cfg(), 'ceph')?.export).toBeUndefined();
  });
});

describe('own fields', () => {
  const ownSection = (id = 'shade') => tool(id).querySelector<HTMLElement>('[data-own-section]')!;

  async function openShade() {
    await open('ortho');
    await click(button(/Add Shade guide to the Clinical step/));
    await expand('shade', '[data-own-section]');
  }

  it('add a number, a choice and a text field; the label is checked and shown as typed', async () => {
    await openShade();
    await click(button(/^Number$/, ownSection()));
    await click(button(/^Choice$/, ownSection()));
    await click(button(/^Text$/, ownSection()));
    const own = () => toolSetting(cfg(), 'shade')!.own!;
    expect(own().map((o) => o.kind)).toEqual(['number', 'choice', 'text']);
    expect(own().every((o) => o.id.startsWith('cf_'))).toBe(true);

    // empty names block saving and say so
    await vi.waitFor(() => expect(useTemplateSession.getState().clinicalIssues.filter((i) => i.code === 'empty').length).toBe(5)); // 3 names + 2 choices
    expect(ownSection().textContent).toContain('Needs a name.');
    expect(useTemplateSession.getState().save).toBe('invalid');

    const rows = [...ownSection().querySelectorAll<HTMLElement>('[data-own-field]')];
    await type(rows[0]!.querySelector('input')!, 'Bite force');
    await type(rows[0]!.querySelectorAll('input')[1]!, 'N');
    await type(rows[1]!.querySelector('input')!, 'Habit');
    await type(rows[1]!.querySelector<HTMLInputElement>('input[aria-label="Choice 1"]')!, 'Thumb');
    await type(rows[1]!.querySelector<HTMLInputElement>('input[aria-label="Choice 2"]')!, 'Dummy');
    await type(rows[2]!.querySelector('input')!, 'Remark');
    expect(useTemplateSession.getState().clinicalIssues).toEqual([]);
    expect(own()).toMatchObject([{ label: 'Bite force', unit: 'N' }, { label: 'Habit', options: [{ label: 'Thumb' }, { label: 'Dummy' }] }, { label: 'Remark' }]);
    expect(tool('shade').textContent).toContain('Own fields: 3');
    await vi.waitFor(async () => expect(toolSetting((await db.templates.get('ortho'))!.clinical, 'shade')!.own).toHaveLength(3));
  });

  it('a repeated name, a name that is too long, a single choice and a repeated choice are each named', async () => {
    await openShade();
    await click(button(/^Text$/, ownSection()));
    await click(button(/^Text$/, ownSection()));
    const rows = () => [...ownSection().querySelectorAll<HTMLElement>('[data-own-field]')];
    await type(rows()[0]!.querySelector('input')!, 'Remark');
    await type(rows()[1]!.querySelector('input')!, 'remark');
    expect(ownSection().textContent).toContain('This name is already used here.');
    await type(rows()[1]!.querySelector('input')!, 'x'.repeat(41));
    expect(ownSection().textContent).toContain('Too long.');
    await type(rows()[1]!.querySelector('input')!, 'Other');
    expect(useTemplateSession.getState().clinicalIssues).toEqual([]);

    await click(button(/^Choice$/, ownSection()));
    const choice = () => rows()[2]!;
    await type(choice().querySelector('input')!, 'Habit');
    await type(choice().querySelector<HTMLInputElement>('input[aria-label="Choice 1"]')!, 'Thumb');
    await type(choice().querySelector<HTMLInputElement>('input[aria-label="Choice 2"]')!, 'thumb');
    expect(choice().textContent).toContain('This name is already used here.');
    expect(button(/^Remove choice 1$/, choice())!.disabled).toBe(true); // two choices are the minimum
    await click(button(/^Add a choice$/, choice()));
    expect(choice().querySelectorAll('input[aria-label^="Choice "]')).toHaveLength(3);
  });

  it('stops at ten fields per tool', async () => {
    await openShade();
    for (let i = 0; i < OWN_FIELD_LIMIT; i++) await click(button(/^Text$/, ownSection()));
    expect(toolSetting(cfg(), 'shade')!.own).toHaveLength(10);
    expect(ownSection().querySelector('[data-own-count]')!.textContent).toBe('10 of 10');
    expect(button(/^Number$/, ownSection())!.disabled).toBe(true);
    expect(button(/^Choice$/, ownSection())!.disabled).toBe(true);
    expect(button(/^Text$/, ownSection())!.disabled).toBe(true);
    expect(ownSection().textContent).toContain('You have reached the limit of 10 fields.');
    await click(button(/^Remove field /, ownSection()));
    expect(toolSetting(cfg(), 'shade')!.own).toHaveLength(9);
    expect(button(/^Text$/, ownSection())!.disabled).toBe(false);
  });

  it('move and remove an own field', async () => {
    await openShade();
    await click(button(/^Text$/, ownSection()));
    await click(button(/^Text$/, ownSection()));
    const rows = () => [...ownSection().querySelectorAll<HTMLElement>('[data-own-field]')];
    await type(rows()[0]!.querySelector('input')!, 'First');
    await type(rows()[1]!.querySelector('input')!, 'Second');
    await click(button(/^Move Second up$/));
    expect(toolSetting(cfg(), 'shade')!.own!.map((o) => o.label)).toEqual(['Second', 'First']);
    await click(button(/^Remove field Second$/));
    expect(toolSetting(cfg(), 'shade')!.own!.map((o) => o.label)).toEqual(['First']);
  });
});

describe('taking an own field or choice away retires it; nothing a case holds is hidden', () => {
  const ID = 'cf_remark1';
  const HABIT = 'cf_habit01';
  async function seed(cases: Record<string, unknown>[]) {
    const std = BUILT_IN_SPECIALTIES.ortho!;
    const tools = std.widgets.map((id) => ({ id, on: true }));
    tools.push({ id: 'shade', on: true, own: [{ id: ID, kind: 'text', label: 'Remark' }, { id: HABIT, kind: 'choice', label: 'Habit', options: [{ id: 'o1', label: 'Thumb' }, { id: 'o2', label: 'Dummy' }, { id: 'o3', label: 'Nail' }] }] } as never);
    await db.templates.put({ ...std, id: 'ortho', baseId: 'ortho', updatedAt: 1, baseVersion: 0, clinical: { v: 1, baseTools: std.widgets, tools }, widgets: [...std.widgets, 'shade'] } as never);
    await useSpecialties.getState().load();
    for (const [i, shade] of cases.entries()) {
      const c = blankCase(getSpecialty('ortho'));
      await db.cases.put({ ...c, id: `case${i}`, widgets: { shade: { formatVersion: 1, ...shade } } } as never);
    }
    await open();
    await expand('shade', '[data-own-section]');
  }
  const own = () => toolSetting(cfg(), 'shade')!.own!;
  const dialog = () => document.querySelector('[role="dialog"]');
  const confirmWith = async (re: RegExp) => {
    await vi.waitFor(() => expect(dialog()).toBeTruthy());
    await click([...dialog()!.querySelectorAll('button')].find((b) => re.test(b.textContent ?? '')));
  };

  it('a field no case holds a value in simply goes', async () => {
    await seed([{}]);
    await click(button(/^Remove field Remark$/));
    await vi.waitFor(() => expect(own().map((o) => o.id)).toEqual([HABIT]));
    expect(dialog()).toBeNull();
  });

  it('a field some cases hold is retired after asking how many: kept, labelled, and it can be restored', async () => {
    await seed([{ [ID]: 'tight bite' }, { [ID]: 'wide' }, {}]);
    await click(button(/^Remove field Remark$/));
    await vi.waitFor(() => expect(document.body.textContent).toContain('Retire “Remark”?'));
    expect(dialog()!.textContent).toContain('Cases holding a value in this field: 2');
    await confirmWith(/^Retire$/);
    await vi.waitFor(() => expect(own().find((o) => o.id === ID)!.retired).toBe(true));
    // out of the way for new input, listed as retired with the number of cases
    const section = tool('shade').querySelector<HTMLElement>('[data-retired-field="' + ID + '"]')!;
    expect(section.textContent).toContain('Remark');
    await vi.waitFor(() => expect(section.textContent).toContain('Cases: 2'));
    expect(tool('shade').querySelector('[data-own-count]')!.textContent).toBe('1 of 10'); // retired does not count towards the ten
    expect(tool('shade').querySelector(`[data-own-field="${ID}"]`)).toBeNull();
    expect(useTemplateSession.getState().clinicalIssues).toEqual([]);
    // restore brings it back
    await click(button(/^Restore$/, section));
    expect(own().find((o) => o.id === ID)!.retired).toBeUndefined();
    expect(tool('shade').querySelector(`[data-own-field="${ID}"]`)).toBeTruthy();
  });

  it('asking can be declined: the field stays as it is', async () => {
    await seed([{ [ID]: 'x' }]);
    await click(button(/^Remove field Remark$/));
    await vi.waitFor(() => expect(dialog()).toBeTruthy());
    await click([...dialog()!.querySelectorAll('button')].find((b) => /^Cancel$/.test(b.textContent ?? '')));
    expect(own().find((o) => o.id === ID)!.retired).toBeUndefined();
  });

  it('a choice some cases chose is retired, keeping its label; renaming one that cases use asks first', async () => {
    await seed([{ [HABIT]: 'o2' }, { [HABIT]: 'o2' }, { [HABIT]: 'o1' }]);
    const habit = () => tool('shade').querySelector<HTMLElement>(`[data-own-field="${HABIT}"]`)!;
    // renaming "Dummy" (2 cases chose it) asks, and declining puts the old name back
    const dummy = () => habit().querySelector<HTMLInputElement>('input[aria-label="Choice 2"]')!;
    await vi.waitFor(() => expect(habit().textContent).toContain('Cases: 2'));
    await type(dummy(), 'Pacifier');
    await act(async () => dummy().blur());
    await vi.waitFor(() => expect(document.body.textContent).toContain('Rename the choice “Dummy”?'));
    expect(dialog()!.textContent).toContain('Cases that chose it: 2');
    await click([...dialog()!.querySelectorAll('button')].find((b) => /^Cancel$/.test(b.textContent ?? '')));
    await vi.waitFor(() => expect(dummy().value).toBe('Dummy'));
    expect(own().find((o) => o.id === HABIT)!.options!.map((o) => o.label)).toEqual(['Thumb', 'Dummy', 'Nail']);
    // accepting renames it
    await type(dummy(), 'Pacifier');
    await act(async () => dummy().blur());
    await confirmWith(/^Rename$/);
    await vi.waitFor(() => expect(own().find((o) => o.id === HABIT)!.options!.map((o) => o.label)).toEqual(['Thumb', 'Pacifier', 'Nail']));
    // an unused choice is renamed as it is typed, and taken away outright
    await type(habit().querySelector<HTMLInputElement>('input[aria-label="Choice 3"]')!, 'Nails');
    expect(own().find((o) => o.id === HABIT)!.options![2]!.label).toBe('Nails');
    await click(button(/^Remove choice 3$/, habit()));
    await vi.waitFor(() => expect(own().find((o) => o.id === HABIT)!.options!.map((o) => o.id)).toEqual(['o1', 'o2']));
  });

  it('retiring a chosen choice keeps its last label for the cases that hold it', async () => {
    await seed([{ [HABIT]: 'o3' }]);
    const habit = () => tool('shade').querySelector<HTMLElement>(`[data-own-field="${HABIT}"]`)!;
    await vi.waitFor(() => expect(habit().textContent).toContain('Cases: 1'));
    await click(button(/^Remove choice 3$/, habit()));
    await vi.waitFor(() => expect(document.body.textContent).toContain('Retire the choice “Nail”?'));
    await confirmWith(/^Retire$/);
    await vi.waitFor(() => expect(own().find((o) => o.id === HABIT)!.options!.find((o) => o.id === 'o3')).toEqual({ id: 'o3', label: 'Nail', retired: true }));
    expect(habit().querySelector('[data-retired-option="o3"]')!.textContent).toContain('Nail');
    await click(button(/^Restore$/, habit().querySelector<HTMLElement>('[data-retired-option="o3"]')!));
    expect(own().find((o) => o.id === HABIT)!.options!.find((o) => o.id === 'o3')).toEqual({ id: 'o3', label: 'Nail' });
  });
});

describe('the standard tool list was updated by the owner', () => {
  async function withUpdate() {
    await open();
    await click(button(/Remove Case complexity from the Clinical step/));
    await vi.waitFor(async () => expect((await db.templates.get('ortho'))?.clinical).toBeDefined());
    await act(async () => useTemplateSession.getState().close());
    await act(async () => root!.unmount());
    host!.remove();
    root = host = null;
    const d = defaultContentDoc();
    d.specialties.items.ortho!.widgets = [...d.specialties.items.ortho!.widgets, 'tmdExam'];
    useContent.setState({ doc: { ...d, version: 2, publishedAt: '2026-01-01T00:00:00.000Z' } });
    await open();
    await vi.waitFor(() => expect(text()).toContain('The standard version was updated'));
  }

  it('names the new tool, and "Add the new items" brings it in switched on without touching the dentist’s choices', async () => {
    await withUpdate();
    await click(button(/See what changed/));
    await vi.waitFor(() => expect(document.body.textContent).toContain('What changed in the standard Orthodontics'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Clinical tools');
    expect(dialog.textContent).toContain('Jaw joint exam');
    await click([...dialog.querySelectorAll('button')].find((b) => /^Close$/.test(b.textContent ?? '')));
    await click(button(/Add the new items to mine/));
    await vi.waitFor(() => expect(text()).not.toContain('The standard version was updated'));
    await vi.waitFor(() => expect(toolIds()).toEqual(['teeth', 'ceph', 'orthoAnalysis', 'teethPlan', 'tmdExam']));
  });

  it('"Keep mine" keeps the list; the new tool stays available under the other tools', async () => {
    await withUpdate();
    await click(button(/^Keep mine$/));
    await vi.waitFor(() => expect(text()).not.toContain('The standard version was updated'));
    expect(toolIds()).toEqual(['teeth', 'ceph', 'orthoAnalysis', 'teethPlan']);
    expect(host!.querySelector('[data-other-tool="tmdExam"]')).toBeTruthy();
  });
});

describe('the states around it', () => {
  it('a tool that cannot be loaded says so and offers to try again', async () => {
    const reg = await import('@/features/specialties/widgets/registry');
    const real = reg.ensureTools;
    await open();
    // the ceph tool is loaded already in tests, so use an id the registry does not know: the load "finishes" without the tool
    const spy = vi.spyOn(reg, 'ensureTools').mockRejectedValueOnce(new Error('offline'));
    await click(button(/Add Shade guide to the Clinical step/));
    const stash = reg.TOOL_BY_ID.shade;
    delete reg.TOOL_BY_ID.shade;
    await click(button(/^Settings of Shade guide/, tool('shade')));
    await vi.waitFor(() => expect(tool('shade').textContent).toContain('This tool could not be loaded.'));
    spy.mockImplementation(real);
    reg.TOOL_BY_ID.shade = stash!;
    await click(button(/^Try again$/, tool('shade')));
    await vi.waitFor(() => expect(tool('shade').querySelector('[data-own-section]')).toBeTruthy());
    spy.mockRestore();
  });

  it('a plan without templates shows the lock card, not the tab, even from a link', async () => {
    useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: false } } as unknown as LicenceClaims, online: true });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <MemoryRouter initialEntries={[`${TEMPLATES_ROUTE}?specialty=ortho&tab=clinical`]}>
          <Routes>
            <Route path={TEMPLATES_ROUTE} element={<TemplatesPage />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    expect(text()).toContain('Specialty templates are not in your plan');
    expect(host.querySelector('[data-clinical-tab]')).toBeNull();
    expect(host.querySelector('nav[aria-label="Parts of the specialty"]')).toBeNull();
  });

  it('is in Arabic and right-to-left: names, descriptions, counters, no English left over in the labels', async () => {
    await i18n.changeLanguage('ar');
    await open();
    expect(text()).toContain('الأدوات في خطوة السجلات السريرية');
    expect(text()).toContain('قيد الاستخدام: 5');
    expect(tool('ceph').textContent).toContain('تتبّع الأشعة السيفالومترية');
    expect(tool('ceph').textContent).toContain('القياسات السيفالومترية');
    await expand('ceph', '[data-norm-field="sna"]');
    expect(norm('sna').textContent).toContain('القياسي: 82');
    expect(tool('ceph').textContent).toContain('القيم الطبيعية');
    expect(i18n.dir()).toBe('rtl');
    // nothing of the panel is left in English, and every button has a name a screen reader can read, in Arabic
    for (const english of ['Normal values', 'Include in exports', 'My fields', 'Fields shown', 'Standard:', 'Reset to standard', 'Edited']) expect(tool('ceph').textContent).not.toContain(english);
    for (const b of host!.querySelectorAll('button:not([role="switch"])')) {
      const name = (b.textContent ?? '').trim() || b.getAttribute('aria-label') || '';
      expect(name).toBeTruthy();
      expect(name).not.toMatch(/^(Move|Remove|Add|Settings of) /);
    }
    // limit signs and their numbers read left to right inside the Arabic text
    await expand('orthoAnalysis', '[data-norm-field="overjet"]');
    const band = norm('overjet').querySelector<HTMLElement>('[data-band="gt:6"]')!;
    const isolated = [...band.querySelectorAll('bdi[dir="ltr"]')].map((b) => b.textContent);
    expect(isolated).toContain('>');
    expect(isolated.some((x) => /^>\s*6$/.test(x ?? ''))).toBe(true);
    expect(norm('overjet').querySelector('[data-fixed-band="lt:0"] bdi[dir="ltr"]')!.textContent).toMatch(/^<\s*0 /);
  });

  it('every control is at least 44px tall on a touch screen (the touch classes are on the buttons and inputs)', async () => {
    await open();
    await expand('ceph', '[data-norm-field="sna"]');
    const iconButtons = [...host!.querySelectorAll<HTMLElement>('button[aria-label^="Move"], button[aria-label^="Remove"]')];
    expect(iconButtons.length).toBeGreaterThan(4);
    for (const b of iconButtons) expect(b.className).toMatch(/pointer-coarse:size-11|size-12/);
    const inputs = [...host!.querySelectorAll<HTMLElement>('[data-norm-field] input')];
    expect(inputs.length).toBeGreaterThan(4);
    for (const i of inputs) expect(i.className).toMatch(/h-11/);
    // the checkboxes of the analyses are inside labels that are 44px tall
    const boxes = [...tool('ceph').querySelectorAll<HTMLInputElement>('fieldset input[type="checkbox"]')];
    expect(boxes.length).toBeGreaterThan(3);
    for (const b of boxes) expect(b.closest('label')!.className).toMatch(/min-h-11/);
    await settle();
  });
});

describe('the planning tooth chart in the list', () => {
  const planBadge = 'Shown in the Treatment plan step';

  it('is a standard tool with a small badge that says where it shows; the Clinical step does not draw it', async () => {
    await open();
    expect(toolIds()).toContain('teethPlan');
    expect(tool('teethPlan').textContent).toContain('Treatment plan chart');
    expect(tool('teethPlan').textContent).toContain(planBadge);
    expect(tool('teeth').textContent).not.toContain(planBadge);
  });

  it('shows it in the off list, with the badge, once the dentist has switched it off (a customised list never gets it silently)', async () => {
    await open();
    await click(button(/Remove Treatment plan chart from the Clinical step/));
    expect(toolIds()).not.toContain('teethPlan');
    const other = host!.querySelector('[data-other-tool="teethPlan"]')!;
    expect(other).toBeTruthy();
    expect(other.textContent).toContain('Treatment plan chart');
    expect(other.textContent).toContain(planBadge);
    expect(other.textContent).toContain('Standard'); // still marked as a standard tool of this specialty
    // switching it back on works like any other tool
    await click(button(/Add Treatment plan chart to the Clinical step/));
    expect(toolIds()).toContain('teethPlan');
  });

  it('says the badge in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await open();
    expect(tool('teethPlan').textContent).toContain('مخطط خطة العلاج');
    expect(tool('teethPlan').textContent).toContain('يظهر في خطوة خطة العلاج');
  });
});
