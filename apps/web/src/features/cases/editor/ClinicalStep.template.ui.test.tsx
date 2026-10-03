import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import i18n from '@/i18n';
import { getSpecialty, useEditor, useSpecialties } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { db, deleteUserDb, openUserDb, type CustomTemplate } from '@/storage/db';
import { $$, button, click, mount, setupDom, typeInto, unmount } from '@/features/specialties/widgets/ui.testkit';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import { effectiveWidgets, startClinical, type ClinicalConfig } from '@/features/specialties/widgets/clinicalConfig';
import { widgetSlides } from '@/features/specialties/widgets/slides';
import { buildLivePreviewContext } from '@/features/export/context';
import { ClinicalStep } from './ClinicalStep';
import { stepsFor } from './steps';

/**
 * The Clinical step of a case whose specialty has a dentist's clinical section: the tools of the template, the notice for a tool the
 * template dropped (and still holds records in this case), the effective schema in the form, the "done" state that stays honest.
 */

const ORTHO = BUILT_IN_SPECIALTIES.ortho!.widgets;
const label = (re: RegExp) => $$<HTMLLabelElement>('label').filter((l) => re.test(l.textContent ?? '')).map((l) => document.getElementById(l.htmlFor) as HTMLInputElement)[0];
const sna = () => label(/^SNA/);

function useTemplate(change: (c: ClinicalConfig) => ClinicalConfig) {
  const clinical = change(startClinical(ORTHO));
  const row: CustomTemplate = { ...BUILT_IN_SPECIALTIES.ortho!, id: 'ortho', baseId: 'ortho', updatedAt: 1, baseVersion: 0, clinical, widgets: effectiveWidgets(clinical) };
  useSpecialties.setState({ custom: [row] });
  return row;
}
const off = (id: string) => (c: ClinicalConfig): ClinicalConfig => ({ ...c, tools: c.tools.map((t) => (t.id === id ? { ...t, on: false } : t)) });
const startCase = (widgets: Record<string, unknown> = {}) => {
  const c = blankCase(getSpecialty('ortho'));
  c.widgets = widgets;
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  useEditor.getState().update(() => undefined);
  useEditor.setState({ past: [], future: [] });
  return c;
};

beforeAll(async () => {
  setupDom();
  await openUserDb('clinical-step-template-test');
  await preloadEditors();
}, 120_000);
afterAll(() => deleteUserDb('clinical-step-template-test'));
beforeEach(async () => {
  await i18n.changeLanguage('en');
  await db.outbox.clear();
  await db.kv.clear();
});
afterEach(async () => {
  unmount();
  await new Promise((r) => setTimeout(r, 60));
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
  useSpecialties.setState({ custom: [] });
});

describe('the tools of the template', () => {
  it('the step shows the template tools in the template order, including a tool the standard does not list', () => {
    useTemplate((c) => ({ ...off('ceph')(c), tools: [...off('ceph')(c).tools, { id: 'shade', on: true }] }));
    startCase();
    mount(<ClinicalStep />);
    expect($$('h3').map((h) => h.textContent)).toEqual(['Tooth chart', 'Orthodontic analysis', 'Case complexity (based on the ABO Discrepancy Index)', 'Shade guide']);
    expect($$('[data-removed-tool]')).toHaveLength(0);
  });

  it('with no clinical section the step is the standard one, as before', () => {
    useSpecialties.setState({ custom: [{ ...BUILT_IN_SPECIALTIES.ortho!, id: 'ortho', baseId: 'ortho', updatedAt: 1, baseVersion: 0 }] });
    startCase({ ceph: { formatVersion: 1, sna: 80 } });
    mount(<ClinicalStep />);
    expect($$('h3').map((h) => h.textContent)).toEqual(['Tooth chart', 'Orthodontic analysis', 'Cephalometric analysis', 'Case complexity (based on the ABO Discrepancy Index)']);
  });
});

describe('a tool removed from the template', () => {
  it('still shows for a case that holds data for it: a notice, the form on request, and it keeps working', () => {
    useTemplate(off('ceph'));
    startCase({ ceph: { formatVersion: 1, sna: 80 } });
    mount(<ClinicalStep />);
    const card = $$('[data-removed-tool]')[0]!;
    expect(card.getAttribute('data-removed-tool')).toBe('ceph');
    expect(card.textContent).toContain('This case has records in a tool you removed');
    expect(card.textContent).toContain('still exports it');
    expect(sna()).toBeUndefined(); // read-only until asked
    click(button('Edit these records', card));
    expect(sna().value).toBe('80');
    typeInto(sna(), '85');
    expect(useEditor.getState().c!.widgets.ceph).toMatchObject({ sna: 85 });
    click(button('Hide the form', card));
    expect(sna()).toBeUndefined();
  });

  it('is not shown for a case that holds nothing in it', () => {
    useTemplate(off('ceph'));
    startCase({ ceph: { formatVersion: 1 } }); // an empty record
    mount(<ClinicalStep />);
    expect($$('[data-removed-tool]')).toHaveLength(0);
    expect($$('h3').map((h) => h.textContent)).not.toContain('Cephalometric analysis');
  });

  it('the Clinical step exists, and is honest about being done, for such a case (even when every tool was removed)', () => {
    const row = useTemplate((c) => ({ ...c, tools: c.tools.map((t) => ({ ...t, on: false })) }));
    expect(row.widgets).toEqual([]);
    const sp = getSpecialty('ortho');
    const withData = { ceph: { formatVersion: 1, sna: 80 } };
    const steps = stepsFor(sp, withData);
    const clinical = steps.find((s) => s.id === 'clinical')!;
    expect(clinical).toBeDefined();
    expect(clinical.done({ widgets: withData } as never, [])).toBe(true);
    // nothing entered: no step for a template without tools, and an empty one is not "done"
    expect(stepsFor(sp, {}).find((s) => s.id === 'clinical')).toBeUndefined();
    const listed = stepsFor(getSpecialty('ortho'), { ceph: { formatVersion: 1 } });
    expect(listed.find((s) => s.id === 'clinical')).toBeUndefined();
    useTemplate(off('ceph'));
    const some = stepsFor(getSpecialty('ortho'), {}).find((s) => s.id === 'clinical')!;
    expect(some.done({ widgets: { ceph: { formatVersion: 1 } } } as never, [])).toBe(false);
    expect(some.done({ widgets: { ceph: { formatVersion: 1, sna: 80 } } } as never, [])).toBe(true);
  });

  it('is still exported for a case that holds data for it, and left out for one that does not', () => {
    useTemplate(off('ceph'));
    const sp = getSpecialty('ortho');
    const c = startCase({ ceph: { formatVersion: 1, sna: 80, snb: 78 } });
    const ctx = buildLivePreviewContext(c, sp, [], { thumbs: new Map() });
    expect(widgetSlides(ctx).map((w) => w.id)).toEqual(['ceph']);
    const empty = buildLivePreviewContext(startCase({}), sp, [], { thumbs: new Map() });
    expect(widgetSlides(empty).map((w) => w.id)).toEqual([]);
  });
});

describe('the effective schema in the form', () => {
  it('own fields are in the form after the tool’s fields, keep their values, and make the step "done" by themselves', () => {
    useTemplate((c) => ({ ...c, tools: c.tools.map((t) => (t.id === 'orthoAnalysis' ? { ...t, own: [{ id: 'cf_aaaa1111', kind: 'text' as const, label: 'Habit notes' }] } : t)) }));
    startCase();
    mount(<ClinicalStep />);
    const input = label(/^Habit notes/);
    expect(input).toBeDefined();
    typeInto(input, 'thumb');
    expect(useEditor.getState().c!.widgets.orthoAnalysis).toMatchObject({ cf_aaaa1111: 'thumb' });
    expect(stepsFor(getSpecialty('ortho'), useEditor.getState().c!.widgets).find((s) => s.id === 'clinical')!.done(useEditor.getState().c!, [])).toBe(true);
  });

  it('edited norms read the case with the dentist’s norm and stamp it; the standard form does not', () => {
    useTemplate((c) => ({ ...c, tools: c.tools.map((t) => (t.id === 'ceph' ? { ...t, edits: { sna: { norm: { mean: 86, sd: 2 } } } } : t)) }));
    startCase();
    mount(<ClinicalStep />);
    typeInto(sna(), '87');
    const stored = useEditor.getState().c!.widgets.ceph as Record<string, unknown>;
    expect(stored).toMatchObject({ sna: 87, _normSet: 'custom' });
    expect(document.body.textContent).toContain('86 ± 2°'); // the norm the form shows is the dentist's
    expect(document.body.textContent).not.toContain('82 ± 2°');
    expect(document.body.textContent).not.toContain('Protrusive maxilla'); // 87 is inside 86 ± 2
  });

  it('a standard template stamps nothing and shows the standard norm', () => {
    startCase();
    mount(<ClinicalStep />);
    typeInto(sna(), '87');
    expect(useEditor.getState().c!.widgets.ceph).not.toHaveProperty('_normSet');
    expect(document.body.textContent).toContain('82 ± 2°');
  });

  it('a hidden field is not drawn for new input, but is drawn (and keeps its value) in a case that already holds one', () => {
    useTemplate((c) => ({ ...c, tools: c.tools.map((t) => (t.id === 'ceph' ? { ...t, hide: ['sna'] } : t)) }));
    startCase();
    mount(<ClinicalStep />);
    expect(sna()).toBeUndefined();
    expect(label(/^SNB/)).toBeDefined();
    unmount();
    startCase({ ceph: { formatVersion: 1, sna: 84 } });
    mount(<ClinicalStep />);
    expect(sna().value).toBe('84');
    act(() => undefined);
  });

  it('default analyses: a new case starts with the template’s and stores them once it has values; an old record keeps what it used', () => {
    useTemplate((c) => ({ ...c, tools: c.tools.map((t) => (t.id === 'ceph' ? { ...t, sets: ['mcnamara'] } : t)) }));
    startCase();
    mount(<ClinicalStep />);
    expect(label(/^SNA/)).toBeUndefined(); // Steiner is not on for new cases
    expect(label(/^Point A to nasion perpendicular/)).toBeDefined(); // McNamara is
    unmount();

    // a record entered before the template changed keeps showing what it was entered under
    startCase({ ceph: { formatVersion: 1, sna: 84 } });
    mount(<ClinicalStep />);
    expect(sna().value).toBe('84');
    typeInto(label(/^SNB/), '79');
    expect((useEditor.getState().c!.widgets.ceph as { _sets?: string[] })._sets).toEqual(['steiner', 'tweed', 'extras']);
  });
});
