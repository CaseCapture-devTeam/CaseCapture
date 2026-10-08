/** The forms of the paediatric, cosmetic, oral medicine, TMD and sleep records, driven like a dentist would. */
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { SchemaWidgetEditor } from '../SchemaWidgetEditor';
import { parseWidgetData, type WidgetData, type WidgetSchema } from '../schema';
import { preloadEditors } from '../editors';
import { WIDGET_SCHEMAS } from '../schemas';
import { $, $$, button, click, mount, setupDom, typeInto, unmount } from '../ui.testkit';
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
const startCase = (specialty: string) => {
  const c = blankCase(getSpecialty(specialty));
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
};
const proposal = (key: string) => $(`[data-proposal="${key}"]`)!;

beforeAll(async () => {
  setupDom();
  await openUserDb('clinical-forms-ui-test');
  await preloadEditors();
}, 120_000); // cold-loading every form can take a while under load
afterAll(() => deleteUserDb('clinical-forms-ui-test'));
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

describe('oral lesion form', () => {
  beforeEach(() => startCase('oralmed'));

  it('proposes an urgent referral for a red patch inside a lesion, and stores it only when the dentist accepts', () => {
    mount(<Harness def={WIDGET_SCHEMAS.oralLesion} specialty="oralmed" initial={{ lesions: [{ id: 'a', site: 'lateralTongue', colour: ['red'], durationWeeks: 5 }] }} />);
    const p = proposal('referral');
    expect($('[data-proposal-suggestion]', p)!.textContent).toContain('Suggested: Urgent referral (possible cancer)');
    expect($('[data-proposal-suggestion]', p)!.textContent).toContain('red or mixed red and white patch');
    expect((latest!.lesions as Record<string, unknown>[])[0].referral).toBeUndefined();
    click(button('Accept Urgent referral (possible cancer)', p));
    expect((latest!.lesions as Record<string, unknown>[])[0].referral).toEqual({ value: 'urgent', decision: 'accepted', suggested: 'urgent' });
    expect($('[data-decision="accepted"]', proposal('referral'))).not.toBeNull();
    // the three-week band shows next to the duration
    expect(document.body.textContent).toContain('More than 3 weeks');
  });

  it('adds a lesion and the dentist can pick the flag themselves', () => {
    mount(<Harness def={WIDGET_SCHEMAS.oralLesion} specialty="oralmed" />);
    click(button('Add Lesion'));
    expect((latest!.lesions as unknown[]).length).toBe(1);
    expect(proposal('referral').textContent).toContain('No suggestion for these values');
    click(button('No referral flag', proposal('referral')));
    expect((latest!.lesions as Record<string, unknown>[])[0].referral).toEqual({ value: 'none', decision: 'chosen' });
  });
});

describe('jaw joint form (DC/TMD)', () => {
  beforeEach(() => startCase('tmd'));

  it('proposes local myalgia from the history and familiar pain, and the dentist accepts it', () => {
    mount(<Harness def={WIDGET_SCHEMAS.tmdExam} specialty="tmd" initial={{ painLocation: ['jaw'], painModified: 'yes', muscleFamiliar: ['masseterR'] }} />);
    const p = proposal('dxMuscleR');
    expect($('[data-proposal-suggestion]', p)!.textContent).toContain('Suggested: Local myalgia');
    expect(proposal('dxMuscleL').querySelector('[data-proposal-suggestion]')).toBeNull();
    click(button('Accept Local myalgia', p));
    expect(latest!.dxMuscleR).toEqual({ value: 'localMyalgia', decision: 'accepted', suggested: 'localMyalgia' });
    // the chip it gives goes to the TMD problem list
    const chips = $$('section[data-suggestions] li > button:first-child').map((b) => b.textContent!);
    expect(chips.some((x) => x.includes('Local myalgia') && x.includes('Diagnosis (DC/TMD)'))).toBe(true);
  });

  it('shows the new history items and extra palpation sites, and is complete in Arabic', async () => {
    mount(<Harness def={WIDGET_SCHEMAS.tmdExam} specialty="tmd" />);
    for (const label of ['Pain in the last 30 days: where', 'Jaw locking with limited opening', 'Pain on palpation: extra sites', 'Click felt on palpation during, right joint']) expect(document.body.textContent, label).toContain(label);
    unmount();
    await i18n.changeLanguage('ar');
    mount(<Harness def={WIDGET_SCHEMAS.tmdExam} specialty="tmd" />);
    expect(document.body.textContent).toContain('قصة DC/TMD');
    expect(document.body.textContent).toContain('ألم عند الجس: مواضع إضافية');
  });
});

describe('sleep form', () => {
  beforeEach(() => startCase('sleep'));

  it('works the advancement percent and the AHI change out as read-only lines, and adds a titration visit', () => {
    mount(<Harness def={WIDGET_SCHEMAS.sleepScreen} specialty="sleep" />);
    typeInto(input(/^Maximum protrusive range/), '10');
    typeInto(input(/^Appliance advancement \(now\)/), '6');
    expect($('[data-readonly="advancementPct"]')!.textContent).toContain('60%');
    typeInto(input(/^AHI from a sleep study, before the appliance/), '30');
    typeInto(input(/^AHI with the appliance/), '12');
    expect($('[data-readonly="ahiChange"]')!.textContent).toContain('60%');
    expect($('[data-readonly="ahiChange"]')!.textContent).toContain('More than 50% lower than before the appliance');
    expect('ahiChange' in latest!).toBe(false);
    click(button('Add Visit'));
    expect((latest!.titrationLog as unknown[]).length).toBe(1);
    typeInto(input(/^Advancement at this visit/), '4.5');
    expect((latest!.titrationLog as Record<string, unknown>[])[0].advance).toBe(4.5);
  });

  it('lists the baseline jaw joint exam as a second record of the sleep specialty', () => {
    expect(getSpecialty('sleep').widgets).toEqual(['sleepScreen', 'tmdExam']);
  });
});

describe('facial analysis form', () => {
  beforeEach(() => startCase('cosmetic'));

  it('works the thirds out as shares and flags an incisal plane cant of 1 mm', () => {
    mount(<Harness def={WIDGET_SCHEMAS.faceAnalysis} specialty="cosmetic" />);
    typeInto(input(/^Upper third/), '55');
    typeInto(input(/^Middle third/), '60');
    typeInto(input(/^Lower third: base of the nose to the chin|^Lower third \(base of the nose/), '85');
    expect($('[data-readonly="lowerPct"]')!.textContent).toContain('43%');
    typeInto(input(/^Incisal plane cant/), '1');
    expect(document.body.textContent).toContain('1 mm or more: dentists rated this cant less attractive');
    const chips = $$('section[data-suggestions] li > button:first-child').map((b) => b.textContent!);
    expect(chips.some((x) => x.includes('Uneven smile line'))).toBe(true);
  });
});

describe('children’s records', () => {
  beforeEach(() => startCase('pedo'));

  it('dental trauma: suggests the follow-up schedule inside the tooth group; the dentist accepts it', () => {
    mount(<Harness def={WIDGET_SCHEMAS.pedoTrauma} specialty="pedo" initial={{ teeth: [{ id: 'a', tooth: ['21'], injury: 'lateral' }] }} />);
    const p = proposal('followUp');
    expect($('[data-proposal-suggestion]', p)!.textContent).toContain('Permanent tooth, luxation injury');
    click(button(/^Accept 2 weeks, 4 weeks, 8 weeks/, p));
    expect((latest!.teeth as Record<string, unknown>[])[0].followUp).toEqual({ value: 'permLuxation', decision: 'accepted', suggested: 'permLuxation' });
  });

  it('dental trauma: avulsion shows the dry-time wording; a primary tooth replanted is flagged', () => {
    mount(<Harness def={WIDGET_SCHEMAS.pedoTrauma} specialty="pedo" initial={{ teeth: [{ id: 'a', tooth: ['51'], injury: 'avulsion', dryMinutes: 90, emergency: ['replant'] }] }} />);
    expect(document.body.textContent).toContain('Over 60 minutes: the PDL cells are likely non-viable');
    expect($('[data-note="flag"]')!.textContent).toContain('An avulsed primary tooth is not replanted');
  });

  it('pulp therapy: a quiet prompt appears when the treatment does not fit the pulp status, and no value is changed', () => {
    mount(<Harness def={WIDGET_SCHEMAS.pedoPulp} specialty="pedo" initial={{ teeth: [{ id: 'a', tooth: ['74'], pulpStatus: 'necrotic', treatment: 'pulpotomy' }] }} />);
    expect($$('[data-note="info"]').map((n) => n.textContent).join(' ')).toContain('irreversible pulpitis or necrosis calls for pulpectomy');
    expect((latest!.teeth as Record<string, unknown>[])[0]).toMatchObject({ pulpStatus: 'necrotic', treatment: 'pulpotomy' });
  });
});
