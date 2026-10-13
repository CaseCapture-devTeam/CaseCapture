import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { ToastHost } from '@/ui/overlays';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { parseWidgetData, type WidgetData, type WidgetSchema } from './schema';
import { ALIGNER_SCHEMA } from './tools/alignerPlan.tool';
import { CEPH_SCHEMA } from './tools/ceph.tool';
import { COMPLEXITY_SCHEMA } from './tools/caseComplexity.tool';
import { ORTHO_SCHEMA } from './tools/orthoAnalysis.tool';
import { $, $$, button, click, mount, setupDom, typeInto, unmount } from './ui.testkit';

let latest: WidgetData | undefined;

function Harness({ def, initial, specialty = 'ortho' }: { def: WidgetSchema; initial?: unknown; specialty?: string }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(def, v);
  return (
    <>
      <SchemaWidgetEditor def={def} value={v} onChange={setV} specialty={specialty} />
      <ToastHost />
    </>
  );
}

const input = (label: RegExp | string) => {
  const l = $$<HTMLLabelElement>('label').find((x) => (typeof label === 'string' ? x.textContent === label : label.test(x.textContent ?? '')));
  if (!l) throw new Error(`no label ${String(label)}`);
  return document.getElementById(l.htmlFor) as HTMLInputElement;
};
const hasField = (label: RegExp) => $$<HTMLLabelElement>('label').some((x) => label.test(x.textContent ?? ''));
const box = (inp: HTMLInputElement) => inp.closest('div.flex.flex-col') as HTMLElement;
const chip = (name: string) => $<HTMLButtonElement>(`[data-set-chooser] button[data-set="${name}"]`)!;

const startCase = (specialty: string, patch: { gender?: string; age?: string } = {}, widgets: Record<string, unknown> = {}) => {
  const c = blankCase(getSpecialty(specialty));
  c.patient = { ...c.patient, ...patch };
  c.widgets = widgets;
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  return c;
};

beforeAll(async () => {
  setupDom();
  await openUserDb('ortho-ui-test');
});
afterAll(() => deleteUserDb('ortho-ui-test'));
beforeEach(async () => {
  latest = undefined;
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
  startCase('ortho');
});
afterEach(async () => {
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('cephalometric form: analysis sets', () => {
  it('offers the six analyses and the other measurements; Steiner, Tweed and the others are on, so the form is the one it was plus Steiner’s extras', () => {
    mount(<Harness def={CEPH_SCHEMA} />);
    expect($$('[data-set-chooser] button[data-set]').map((b) => b.getAttribute('data-set'))).toEqual(['steiner', 'tweed', 'extras', 'mcnamara', 'ricketts', 'downs', 'jarabak']);
    expect(['steiner', 'tweed', 'extras'].map((id) => chip(id).getAttribute('aria-pressed'))).toEqual(['true', 'true', 'true']);
    expect(['mcnamara', 'ricketts', 'downs', 'jarabak'].map((id) => chip(id).getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'false']);
    for (const l of [/^SNA/, /^SND/, /^Wits/, /^FMA/, /^FMIA/, /^U1–NA angle/, /^L1–NB distance/, /^Occlusal plane to SN/, /^Nasolabial/, /^Growth stage/, /^Skeletal class/]) expect(hasField(l) || $$('h3,h4,div,span').some((e) => l.test(e.textContent ?? '')), String(l)).toBe(true);
    expect(hasField(/^Effective maxillary length/)).toBe(false);
    expect(hasField(/^Saddle angle/)).toBe(false);
  });

  it('switching McNamara on shows its fields with the norm of the patient’s sex', () => {
    startCase('ortho', { gender: 'Male', age: '30' });
    mount(<Harness def={CEPH_SCHEMA} />);
    click(chip('mcnamara'));
    expect(latest!._sets).toEqual(['steiner', 'tweed', 'extras', 'mcnamara']);
    expect(box(input(/^Effective maxillary length/)).textContent).toContain('99.8 ± 6 mm');
    expect(box(input(/^Effective maxillary length/)).textContent).toContain('male, 18+ years');
    typeInto(input(/^Effective maxillary length/), '90');
    expect(box(input(/^Effective maxillary length/)).textContent).toContain('Short maxilla (Co–A)');
    typeInto(input(/^Effective mandibular length/), '130');
    // the differential is worked out
    expect(input(/^Maxillomandibular differential/).placeholder).toBe('40');
  });

  it('with no sex on an adult case the general norm is shown and named; with no age the length is recorded without a norm', () => {
    startCase('ortho', { age: '30' });
    mount(<Harness def={CEPH_SCHEMA} />);
    click(chip('mcnamara'));
    typeInto(input(/^Effective maxillary length/), '95');
    expect(box(input(/^Effective maxillary length/)).textContent).toContain('95.4 ± 6 mm');
    expect($('[data-norm-basis="general"]', box(input(/^Effective maxillary length/)))!.textContent).toBe('General norm');
    unmount();
    startCase('ortho', {});
    mount(<Harness def={CEPH_SCHEMA} />);
    click(chip('mcnamara'));
    typeInto(input(/^Effective maxillary length/), '95');
    expect(box(input(/^Effective maxillary length/)).textContent).not.toContain('95.4');
    expect($('[data-norm-basis]', box(input(/^Effective maxillary length/)))).toBeNull();
    expect(document.body.textContent).toContain('McNamara length norms apply to adults; not graded for a growing patient');
  });

  it('FMIA is worked out from FMA and IMPA and the form says so', () => {
    mount(<Harness def={CEPH_SCHEMA} />);
    typeInto(input(/^FMA/), '25');
    typeInto(input(/^IMPA/), '90');
    expect(input(/^FMIA/).placeholder).toBe('65');
  });

  it('the growth stage is a choice and the skeletal class is proposed from ANB for the dentist to accept', () => {
    mount(<Harness def={CEPH_SCHEMA} />);
    click(button(/^CS3 — pubertal/)!);
    expect(latest!.cvm).toBe('CS3');
    typeInto(input(/^SNA/), '86');
    typeInto(input(/^SNB/), '79');
    const proposal = $('[data-proposal="skeletalClass"]')!;
    expect($('[data-proposal-suggestion]', proposal)!.textContent).toContain('Suggested: Skeletal Class II, because ANB 7° (Class I is 0° to 4°)');
    click(button('Accept Skeletal Class II', proposal));
    expect(latest!.skeletalClass).toEqual({ value: 'II', decision: 'accepted', suggested: 'II' });
  });

  it('the McNamara note for a growing patient is shown on the form', () => {
    startCase('ortho', { gender: 'Male', age: '12' });
    mount(<Harness def={CEPH_SCHEMA} initial={{ coA: 85, _sets: ['steiner', 'mcnamara'] }} />);
    expect(document.body.textContent).toContain('McNamara length norms apply to adults; not graded for a growing patient');
  });

  it('in Arabic the set names, the new labels and the CVM stages are translated', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness def={CEPH_SCHEMA} initial={{ _sets: ['steiner', 'mcnamara', 'jarabak'] }} />);
    expect(chip('mcnamara').textContent).toContain('ماكنمارا');
    expect(hasField(/^الطول الفعلي للفك العلوي/)).toBe(true);
    expect(hasField(/^زاوية السرج/)).toBe(true);
    expect(document.body.textContent).toContain('CS3 — البلوغ: ذروة النمو خلال السنة القادمة');
    await i18n.changeLanguage('en');
  });
});

describe('orthodontic form: the space analyses are sets', () => {
  it('the bite and alignment entries are on; the two space analyses are off until switched on', () => {
    mount(<Harness def={ORTHO_SCHEMA} />);
    expect($$('[data-set-chooser] button[data-set]').map((b) => b.getAttribute('data-set'))).toEqual(['fromCeph', 'core', 'mixed', 'little']);
    expect(chip('core').getAttribute('aria-pressed')).toBe('true');
    expect(hasField(/^Upper arch: crowding/)).toBe(true);
    expect(hasField(/^Width of tooth 42/)).toBe(false);
    expect(hasField(/^Lower: displacement of contact 43–42/)).toBe(false);
  });

  it('Tanaka–Johnston: type the four incisors and the spaces, read the prediction and the grade', () => {
    mount(<Harness def={ORTHO_SCHEMA} />);
    click(chip('mixed'));
    typeInto(input(/^Width of tooth 42/), '5.5');
    typeInto(input(/^Width of tooth 41/), '5');
    typeInto(input(/^Width of tooth 31/), '5');
    typeInto(input(/^Width of tooth 32/), '5.5');
    expect(input(/^Sum of the four lower incisors/).placeholder).toBe('21');
    expect($('[data-readonly="tjPredLower"] output')!.textContent).toBe('21 mm');
    expect($('[data-readonly="tjPredUpper"] output')!.textContent).toBe('21.5 mm');
    typeInto(input(/^Space available, lower right/), '18');
    typeInto(input(/^Space available, lower left/), '17');
    expect($('[data-readonly="tjArchLower"]')!.textContent).toContain('Moderate predicted shortage of space');
    expect($('[data-readonly="tjArchLower"] output')!.textContent).toBe('-7 mm');
    expect(latest!.tjArchLower).toBeUndefined(); // calculated, never stored
  });

  it('Little’s index: five displacements, the total and its band', () => {
    mount(<Harness def={ORTHO_SCHEMA} />);
    click(chip('little'));
    for (const [label, v] of [['43–42', '1'], ['42–41', '2'], ['41–31', '1.5'], ['31–32', '1'], ['32–33', '1']] as const) typeInto(input(new RegExp(`^Lower: displacement of contact ${label}`)), v);
    expect(box(input(/^Lower arch: Little/)).textContent).toContain('Moderate irregularity');
    expect(input(/^Lower arch: Little/).placeholder).toBe('6.5');
  });
});

describe('case complexity form', () => {
  it('names what the other records still have to give, then shows the points and the total', () => {
    mount(<Harness def={COMPLEXITY_SCHEMA} />);
    expect(document.body.textContent).toContain('Based on the ABO Discrepancy Index (not an official ABO score)');
    expect($('[data-readonly="ojPts"]')!.textContent).toContain('Needs: Overjet (orthodontic analysis)');
    unmount();
    startCase('ortho', {}, { orthoAnalysis: { overjet: 6, overbite: 4, crowdingU: 3, crowdingL: 6, molarR: 'II', molarL: 'II-half' }, ceph: { sna: 86, snb: 78, snmp: 40, impa: 102 } });
    mount(<Harness def={COMPLEXITY_SCHEMA} />);
    expect($('[data-readonly="ojPts"] output')!.textContent).toBe('3');
    expect($('[data-readonly="total"] output')!.textContent).toBe('31 pts');
    typeInto(input(/^Other points counted by you/), '4');
    expect($('[data-readonly="total"] output')!.textContent).toBe('35 pts');
  });
});

describe('aligner plan form', () => {
  it('records arches, aligner counts and wear, and works out the length of the series', () => {
    startCase('aligner');
    mount(<Harness def={ALIGNER_SCHEMA} specialty="aligner" />);
    click(button('Upper and lower')!);
    typeInto(input(/^Number of aligners, upper/), '30');
    typeInto(input(/^Number of aligners, lower/), '24');
    typeInto(input(/^Days each aligner is worn/), '7');
    expect(latest).toMatchObject({ arches: 'both', upperAligners: 30, lowerAligners: 24, daysPerAligner: 7 });
    expect($('[data-readonly="durationMonths"] output')!.textContent).toBe('6.9 months');
  });

  it('adds an IPR contact with its teeth and amount, and shows the total of each arch', () => {
    startCase('aligner');
    mount(<Harness def={ALIGNER_SCHEMA} specialty="aligner" initial={{ ipr: [{ id: 'a1', teeth: ['13', '12'], amount: 0.3 }, { id: 'a2', teeth: ['33', '32'], amount: 0.4 }] }} />);
    expect(document.body.textContent).toContain('Upper 0.3 mm · Lower 0.4 mm · 2 contacts');
    click(button(/Add contact/i)!);
    expect($$('[data-group]').length).toBeGreaterThanOrEqual(3);
  });

  it('flags a contact that is not two neighbouring teeth', () => {
    startCase('aligner');
    mount(<Harness def={ALIGNER_SCHEMA} specialty="aligner" initial={{ ipr: [{ id: 'a1', teeth: ['13', '11'], amount: 0.3 }] }} />);
    expect(document.body.textContent).toContain('These two teeth are not neighbours: this amount is not counted.');
    expect(document.body.textContent).toContain('1 not counted');
  });
});
