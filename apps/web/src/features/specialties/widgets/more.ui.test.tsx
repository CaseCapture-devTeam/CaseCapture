import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { ClinicalStep } from '@/features/cases/editor/ClinicalStep';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { parseWidgetData, type WidgetData, type WidgetSchema } from './schema';
import { preloadEditors } from './editors';
import { WIDGET_SCHEMAS } from './schemas';
import { $, $$, button, click, mount, setupDom, typeInto, unmount } from './ui.testkit';
import { setCycle } from '@/test/cycleSwitch';

let latest: WidgetData | undefined;
function Harness({ def, initial, specialty }: { def: WidgetSchema; initial?: unknown; specialty: string }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(def, v);
  return <SchemaWidgetEditor def={def} value={v} onChange={setV} specialty={specialty} />;
}
const input = (label: RegExp | string) => {
  const l = $$<HTMLLabelElement>('label').find((x) => (typeof label === 'string' ? x.textContent === label : label.test(x.textContent ?? '')));
  if (!l) throw new Error(`no label ${String(label)}`);
  return document.getElementById(l.htmlFor) as HTMLInputElement;
};
const box = (inp: HTMLInputElement) => inp.closest('div.flex.flex-col') as HTMLElement;
const group = (label: string) => {
  const g = $$<HTMLElement>('[role="radiogroup"],[role="group"],fieldset').find((x) => {
    const id = x.getAttribute('aria-labelledby');
    return (id && document.getElementById(id)?.textContent === label) || x.querySelector('legend')?.textContent === label;
  });
  if (!g) throw new Error(`no group ${label}`);
  return g;
};
const tick = (g: HTMLElement, text: string) => click($$<HTMLInputElement>('input[type="checkbox"]', g).find((c) => c.closest('label')!.textContent === text)!);
const startCase = (specialty: string) => {
  const c = blankCase(getSpecialty(specialty));
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
};

beforeAll(async () => {
  setupDom();
  await openUserDb('more-ui-test');
  await preloadEditors();
}, 120_000); // cold-loading every form can take a while under load
afterAll(() => deleteUserDb('more-ui-test'));
beforeEach(async () => {
  setCycle(false); // the earlier ten-step editor and tap-to-add suggestions; the connected flow has its own tests (features/cases/cycle, Editor.cycle.ui.test.tsx)
  latest = undefined;
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
});
afterEach(async () => {
  setCycle(null);
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('medical risk form', () => {
  beforeEach(() => startCase('surgery'));

  it('flags a poorly controlled HbA1c and an INR of 4 with their wording, and Normal below', () => {
    mount(<Harness def={WIDGET_SCHEMAS.medicalRisk} specialty="surgery" />);
    typeInto(input(/^HbA1c/), '9.2');
    expect($('[data-status]', box(input(/^HbA1c/)))!.getAttribute('data-status')).toBe('flag');
    expect(box(input(/^HbA1c/)).textContent).toContain('Poorly controlled');
    typeInto(input(/^INR/), '3.8');
    expect($('[data-status]', box(input(/^INR/)))!.textContent).toBe('Normal');
    typeInto(input(/^INR/), '4');
    expect(box(input(/^INR/)).textContent).toContain('4 or more: delay invasive treatment and consult the physician');
    expect($('[data-status]', box(input(/^INR/)))!.className).toContain('bg-danger-soft');
  });

  it('asks quietly for the HbA1c, pressure and INR that go with a chosen condition, and shows a flagged caution', () => {
    mount(<Harness def={WIDGET_SCHEMAS.medicalRisk} specialty="surgery" />);
    const conds = group('Key conditions and medicines');
    click(button('Diabetes', conds));
    click(button('Hypertension', conds));
    expect($$('[data-note="info"]').map((n) => n.textContent)).toEqual(['Diabetes chosen: HbA1c not recorded', 'Hypertension chosen: blood pressure not fully recorded']);
    typeInto(input(/^HbA1c/), '6.5');
    expect($$('[data-note="info"]').map((n) => n.textContent)).toEqual(['Hypertension chosen: blood pressure not fully recorded']);
    click(button('Bisphosphonate / antiresorptive', conds));
    expect($('[data-note="flag"]')!.textContent).toContain('osteonecrosis');
    expect(latest!.conditions).toEqual(['diabetes', 'hypertension', 'antiresorptive']);
  });

  it('adds a chip to the surgery “Medical considerations” column', () => {
    mount(<Harness def={WIDGET_SCHEMAS.medicalRisk} initial={{ conditions: ['anticoagulant'], inr: 4.5 }} specialty="surgery" />);
    const chip = $$<HTMLButtonElement>('section[data-suggestions] li > button:first-child').find((b) => b.textContent!.includes('Anticoagulant therapy'))!;
    click(chip);
    // surgery problem columns: Diagnosis, Clinical / Radiographic, Medical considerations
    expect(useEditor.getState().c!.problem['2']).toEqual([{ text: 'Anticoagulant therapy', hl: false }]);
  });
});

describe('children’s risk form', () => {
  beforeEach(() => startCase('pedo'));

  it('ticking factors shows the band as a labelled line, the totals as pills, and never lets a protective factor lower it', () => {
    mount(<Harness def={WIDGET_SCHEMAS.pedoRisk} specialty="pedo" />);
    const risk = group('Risk factors');
    const protective = group('Protective factors');
    tick(risk, 'More than 3 sugary snacks or drinks between meals a day');
    expect($('[data-note]')!.textContent).toBe('Moderate caries risk');
    tick(group('Clinical findings'), 'White-spot (non-cavitated) lesions or enamel defects');
    expect($('[data-note="flag"]')!.textContent).toBe('High caries risk');
    for (const t of ['Drinking water is fluoridated, or fluoride supplements are taken', 'Teeth are brushed every day with fluoride toothpaste', 'Regular dental visits (a dental home)']) tick(protective, t);
    expect($('[data-note="flag"]')!.textContent).toBe('High caries risk');
    expect(protective.textContent).toContain('Most protective factors present');
    expect(latest!.riskFactors).toEqual({ sugarFrequent: true });
  });

  it('adds up dmft and DMFT as read-only lines and keeps them out of the stored data', () => {
    mount(<Harness def={WIDGET_SCHEMAS.pedoRisk} specialty="pedo" />);
    typeInto(input(/^Primary teeth: decayed/), '3');
    typeInto(input(/^Primary teeth: filled/), '2');
    expect($('[data-readonly="dmft"]')!.textContent).toContain('5');
    expect($('input', $('[data-readonly="dmft"]')!)).toBeNull();
    expect('dmft' in latest!).toBe(false);
    typeInto(input(/^Permanent teeth: missing/), '1');
    expect($('[data-readonly="DMFT"]')!.textContent).toContain('1');
  });

  it('suggests the caries risk chip and fluoride varnish into the pedo specialty’s own column and row', () => {
    mount(<Harness def={WIDGET_SCHEMAS.pedoRisk} initial={{ findings: { cavities: true } }} specialty="pedo" />);
    const chip = (t: string) => $$<HTMLButtonElement>('section[data-suggestions] li > button:first-child').find((b) => b.textContent!.includes(t))!;
    click(chip('High risk'));
    click(chip('Fluoride varnish'));
    // pedo problem columns: Behaviour, Dental findings, Caries risk
    expect(useEditor.getState().c!.problem['2']).toEqual([{ text: 'High risk', hl: false }]);
    expect(useEditor.getState().c!.plan.find((r) => r.label === 'Preventive')!.values).toEqual(['Fluoride varnish']);
  });
});

describe('sleep screening form', () => {
  beforeEach(() => startCase('sleep'));

  it('adds the risk factors into a band, works BMI out from height and weight, and keeps the Epworth question text out', () => {
    mount(<Harness def={WIDGET_SCHEMAS.sleepScreen} specialty="sleep" />);
    const stop = group('General OSA risk-factor count');
    for (const t of ['Snores loudly (louder than talking, or heard through a door)', 'Often tired or sleepy in the daytime']) tick(stop, t);
    expect(stop.textContent).toContain('Fewer risk factors');
    tick(stop, 'Male');
    expect(stop.textContent).toContain('Several risk factors (3–4)');
    expect($('[data-status]', stop)!.getAttribute('data-status')).toBe('high');
    typeInto(input(/^Height/), '175');
    typeInto(input(/^Weight/), '112');
    expect($('[data-readonly="bmi"]')!.textContent).toContain('36.6');
    expect($('[data-readonly="bmi"]')!.textContent).toContain('Obese');
    expect($('[data-note="info"]')!.textContent).toBe('BMI is over 35: the BMI screening factor is not ticked');
    typeInto(input(/^Epworth Sleepiness Scale: total score/), '14');
    expect(box(input(/^Epworth/)).textContent).toContain('Moderate excessive daytime sleepiness (13–15)');
    expect(document.body.textContent).not.toMatch(/sitting and reading|watching TV/i);
  });
});

describe('jaw joint exam form', () => {
  beforeEach(() => startCase('tmd'));

  it('flags a limited opening, and shows “consistent with myalgia” with the history criterion still to be met', () => {
    mount(<Harness def={WIDGET_SCHEMAS.tmdExam} specialty="tmd" />);
    typeInto(input(/^Maximum unassisted opening/), '32');
    expect(box(input(/^Maximum unassisted opening/)).textContent).toContain('Limited opening');
    click(button('Masseter right', group('Familiar pain on palpation: muscles')));
    const note = $('[data-note="flag"]')!;
    expect(note.textContent).toContain('Myalgia (DC/TMD)');
    expect(note.textContent).toContain('history criterion');
    // chips go to the TMD problem list and plan
    const chips = $$('section[data-suggestions] li > button:first-child').map((b) => b.textContent!);
    expect(chips.some((x) => x.includes('Myalgia') && x.includes('Diagnosis (DC/TMD)'))).toBe(true);
    expect(chips.some((x) => x.includes('Myalgia') && x.includes('Treatment plan · Diagnosis'))).toBe(true);
  });
});

describe('smile design and shade forms', () => {
  it('works the width / length ratio out as a read-only line', () => {
    startCase('cosmetic');
    mount(<Harness def={WIDGET_SCHEMAS.smileDesign} specialty="cosmetic" />);
    typeInto(input(/^Central incisor width/), '9');
    typeInto(input(/^Central incisor length/), '10');
    const ratio = $('[data-readonly="ratio"]')!;
    expect(ratio.textContent).toContain('90%');
    expect(ratio.textContent).toContain('Short, wide central incisors');
    expect('ratio' in latest!).toBe(false);
  });

  it('records shades per tooth set, offers the standard tab names, and suggests the plan’s Shade row', () => {
    startCase('prostho');
    mount(<Harness def={WIDGET_SCHEMAS.shade} specialty="prostho" />);
    const target = input(/^Target shade/);
    expect($$('option', document.getElementById(target.getAttribute('list')!)!).map((o) => o.getAttribute('value'))).toEqual(expect.arrayContaining(['A2', '2M2', 'BL1']));
    typeInto(target, 'a2');
    const chip = $$<HTMLButtonElement>('section[data-suggestions] li > button:first-child').find((b) => b.textContent!.includes('A2'))!;
    expect(chip.textContent).toContain('Treatment plan · Shade');
    click(button('Add Shade'));
    expect(latest!.records).toHaveLength(1);
  });
});

describe('the Clinical step for every specialty', () => {
  it('shows a card per widget for each of the six new records’ specialties', () => {
    for (const [sp, names] of [
      ['prostho', ['Tooth chart', 'Shade guide', 'Prosthodontic diagnosis', 'Abutment evaluation']],
      ['cosmetic', ['Tooth chart', 'Shade guide', 'Smile design', 'Facial analysis']],
      ['surgery', ['Tooth chart', 'Medical risk', 'Third molar record', 'Jaw lesion / cyst record']],
      ['oralmed', ['Medical risk', 'Oral mucosal lesion record']],
      ['pedo', ['Tooth chart', 'Children’s risk', 'Dental trauma', 'Pulp therapy and crowns']],
      ['tmd', ['Jaw joint exam']],
      ['sleep', ['Sleep screening', 'Jaw joint exam']],
    ] as const) {
      startCase(sp);
      mount(<ClinicalStep />);
      expect($$('h3').map((h) => h.textContent), sp).toEqual(names);
      unmount();
    }
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    startCase('sleep');
    mount(<ClinicalStep />);
    expect($('h3')!.textContent).toBe('فحص النوم');
    expect(document.body.textContent).toContain('عدد عوامل الخطر العامة');
    for (const inp of $$<HTMLInputElement>('input[inputmode="decimal"]')) expect(inp.getAttribute('dir')).toBe('ltr');
    document.documentElement.dir = 'ltr';
  });
});
