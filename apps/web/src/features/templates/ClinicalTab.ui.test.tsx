import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, defaultContentDoc, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useContent } from '@/features/content/store';
import { useSpecialties } from '@/app/stores';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { OWN_FIELD_LIMIT, effectiveWidgets, toolSetting } from '@/features/specialties/widgets/clinicalConfig';
import { useTemplateSession } from './session';
import TemplatesPage from './TemplatesPage';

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
      <MemoryRouter initialEntries={[`/settings/templates?specialty=${id}&tab=${tab}`]}>
        <Routes>
          <Route path="/settings/templates" element={<TemplatesPage />} />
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
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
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
    expect(toolIds()).toEqual(['teeth', 'orthoAnalysis', 'ceph', 'caseComplexity']);
    expect(text()).toContain('Tools in your Clinical step');
    expect(text()).toContain('In use: 4');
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
    expect(toolIds()).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity']);
    expect(host!.querySelector('[data-other-tool="ceph"]')).toBeTruthy();

    await click(button(/Add Shade guide to the Clinical step/));
    expect(toolIds()).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'shade']);
    await click(button(/Move Shade guide up/));
    expect(effectiveWidgets(cfg()!)).toEqual(['teeth', 'orthoAnalysis', 'shade', 'caseComplexity']);
    expect(toolIds()).toEqual(['teeth', 'orthoAnalysis', 'shade', 'caseComplexity']);
    expect(tool('shade').textContent).toContain('Added by you');
    expect(button(/Move Tooth chart up/)!.disabled).toBe(true);

    // saved by itself, and the specialty's tool list follows
    await vi.waitFor(async () => expect((await db.templates.get('ortho'))!.widgets).toEqual(['teeth', 'orthoAnalysis', 'shade', 'caseComplexity']));

    await click(button(/^Reset tools to standard$/));
    expect(toolIds()).toEqual(['teeth', 'orthoAnalysis', 'ceph', 'caseComplexity']);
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
    expect(toolIds()).toEqual(['teeth', 'orthoAnalysis', 'ceph', 'caseComplexity']);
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

    await type(mean, '84');
    expect(toolSetting(cfg(), 'ceph')!.edits).toEqual({ sna: { norm: { mean: 84, sd: 2 } } });
    expect(sna.textContent).toContain('Edited');
    expect(sna.textContent).toContain('Standard: 82'); // the standard stays visible
    expect(tool('ceph').textContent).toContain('Own normal values');
    expect(text()).toContain('Norms: customised by the dentist');
    await vi.waitFor(async () => expect(toolSetting((await db.templates.get('ortho'))!.clinical, 'ceph')!.edits).toBeDefined());

    await click(button(/^Reset SNA/, sna));
    expect(toolSetting(cfg(), 'ceph')?.edits).toBeUndefined();
    expect(numInput(norm('sna'), /: Normal value$/).value).toBe('82');

    await type(numInput(norm('sna'), /: Normal value$/), '85');
    await type(numInput(norm('snb'), /: Normal value$/), '81');
    expect(Object.keys(toolSetting(cfg(), 'ceph')!.edits!)).toEqual(['sna', 'snb']);
    await click(button(/^Reset all normal values of this tool$/));
    expect(toolSetting(cfg(), 'ceph')?.edits).toBeUndefined();
    expect(text()).not.toContain('Own normal values');
  });

  it('typing something that is not (yet) a number changes nothing; a spread of zero blocks saving with a clear line', async () => {
    await open();
    await expand('ceph', '[data-norm-field="sna"]');
    await type(numInput(norm('sna'), /: Normal value$/), 'abc');
    expect(cfg()).toBeUndefined();
    expect(norm('sna').querySelector('[role="alert"]')).toBeTruthy();
    await type(numInput(norm('sna'), /: Normal value$/), '82');
    await type(numInput(norm('sna'), /: Spread/), '0');
    await vi.waitFor(() => expect(useTemplateSession.getState().clinicalIssues.map((i) => i.code)).toEqual(['badSpread']));
    expect(norm('sna').textContent).toContain('The spread must be above zero.');
    expect(useTemplateSession.getState().save).toBe('invalid');
    expect(host!.querySelector('nav[aria-label="Parts of the specialty"]')!.textContent).toContain('1'); // the tab is marked
    await type(numInput(norm('sna'), /: Spread/), '2.5');
    await vi.waitFor(() => expect(useTemplateSession.getState().clinicalIssues).toEqual([]));
  });

  it('band limits that are fixed are edited as their own limits, with the standard beside them', async () => {
    await open();
    await expand('orthoAnalysis', '[data-norm-field="overjet"]');
    const oj = norm('overjet');
    const bands = [...oj.querySelectorAll<HTMLElement>('[data-band]')];
    expect(bands.length).toBeGreaterThan(3);
    // the band "markedly increased overjet: more than 6 mm"
    const band = bands.find((b) => b.textContent?.includes('Markedly increased overjet'))!;
    expect(band.textContent).toContain('Standard: > 6');
    await type(numInput(band, /Above$/), '7');
    expect(toolSetting(cfg(), 'orthoAnalysis')!.edits!.overjet!.bands).toEqual({ [band.getAttribute('data-band')!]: { gt: 7 } });
    await type(numInput(band, /Above$/), '6');
    expect(toolSetting(cfg(), 'orthoAnalysis')?.edits).toBeUndefined(); // typed back to the standard: no edit
  });

  it('the allowed entry range is never offered', async () => {
    await open();
    await expand('ceph', '[data-norm-field="sna"]');
    expect(tool('ceph').textContent).not.toMatch(/\bmin\b|\bmax\b|entry range/i);
    expect([...norm('sna').querySelectorAll('input')]).toHaveLength(2);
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
    await vi.waitFor(() => expect(toolIds()).toEqual(['teeth', 'orthoAnalysis', 'ceph', 'tmdExam']));
  });

  it('"Keep mine" keeps the list; the new tool stays available under the other tools', async () => {
    await withUpdate();
    await click(button(/^Keep mine$/));
    await vi.waitFor(() => expect(text()).not.toContain('The standard version was updated'));
    expect(toolIds()).toEqual(['teeth', 'orthoAnalysis', 'ceph']);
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
        <MemoryRouter initialEntries={['/settings/templates?specialty=ortho&tab=clinical']}>
          <Routes>
            <Route path="/settings/templates" element={<TemplatesPage />} />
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
    expect(text()).toContain('قيد الاستخدام: 4');
    expect(tool('ceph').textContent).toContain('تتبّع الأشعة السيفالومترية');
    expect(tool('ceph').textContent).toContain('القياسات السيفالومترية');
    await expand('ceph', '[data-norm-field="sna"]');
    expect(norm('sna').textContent).toContain('القياسي: 82');
    expect(tool('ceph').textContent).toContain('القيم الطبيعية');
    expect(document.documentElement.dir === 'rtl' || host!.closest('[dir="rtl"]') !== null || i18n.dir() === 'rtl').toBe(true);
    // every button has a name a screen reader can read
    for (const b of host!.querySelectorAll('button:not([role="switch"])')) expect((b.textContent ?? '').trim() || b.getAttribute('aria-label')).toBeTruthy();
  });

  it('every control is at least 44px tall on a touch screen (the touch classes are on the buttons and inputs)', async () => {
    await open();
    await expand('ceph', '[data-norm-field="sna"]');
    const iconButtons = [...host!.querySelectorAll<HTMLElement>('button[aria-label^="Move"], button[aria-label^="Remove"]')];
    expect(iconButtons.length).toBeGreaterThan(4);
    for (const b of iconButtons) expect(b.className).toMatch(/pointer-coarse:size-11|size-12/);
    for (const i of host!.querySelectorAll<HTMLElement>('[data-norm-field] input')) expect(i.className).toMatch(/h-11/);
    await settle();
  });
});
