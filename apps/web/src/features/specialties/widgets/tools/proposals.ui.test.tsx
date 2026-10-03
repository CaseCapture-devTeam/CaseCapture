import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { SchemaWidgetEditor } from '../SchemaWidgetEditor';
import { parseWidgetData, type WidgetData, type WidgetSchema } from '../schema';
import { $, $$, button, click, mount, setupDom, unmount } from '../ui.testkit';
import { ABUTMENT_SCHEMA } from './abutmentEval.tool';
import { IMPLANT_RISK_SCHEMA } from './implantRisk.tool';
import { PROSTHO_SCHEMA } from './prosthoDiagnosis.tool';
import { THIRD_MOLAR_SCHEMA } from './thirdMolar.tool';

let latest: WidgetData | undefined;

function Harness({ def, initial, specialty }: { def: WidgetSchema; initial?: unknown; specialty: string }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(def, v);
  return <SchemaWidgetEditor def={def} value={v} onChange={setV} specialty={specialty} />;
}

const startCase = (specialty: string, widgets: Record<string, unknown> = {}) => {
  const c = blankCase(getSpecialty(specialty));
  c.widgets = widgets;
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
};

beforeAll(async () => {
  setupDom();
  await openUserDb('records-proposals-ui-test');
});
afterAll(() => deleteUserDb('records-proposals-ui-test'));
beforeEach(async () => {
  latest = undefined;
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
});
afterEach(async () => {
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

const proposal = (key: string) => $(`[data-proposal="${key}"]`)!;

describe('the new records: the app proposes, the dentist confirms, in the real form', () => {
  it('Kennedy class from the tooth chart of the case, accepted with one tap', () => {
    startCase('prostho', { teeth: { teeth: { '36': { status: ['missing'] }, '37': { status: ['missing'] }, '46': { status: ['missing'] }, '47': { status: ['missing'] } } } });
    mount(<Harness def={PROSTHO_SCHEMA} specialty="prostho" />);
    expect($('[data-proposal-suggestion]', proposal('kennedyLower'))!.textContent).toContain('Suggested: Class I: free-end areas on both sides, because lower arch: missing 47, 46, 36, 37');
    expect(latest!.kennedyLower).toBeUndefined();
    click(button('Accept Class I: free-end areas on both sides', proposal('kennedyLower')));
    expect(latest!.kennedyLower).toEqual({ value: 'I', decision: 'accepted', suggested: 'I' });
    click(button('Accept 0 (no modification area)', proposal('modsLower')));
    expect(latest!.modsLower).toEqual({ value: '0', decision: 'accepted', suggested: '0' });
  });

  it('Kennedy class says it needs the tooth chart when the case has none', () => {
    startCase('prostho');
    mount(<Harness def={PROSTHO_SCHEMA} specialty="prostho" />);
    expect(proposal('kennedyUpper').textContent).toContain('To get a suggestion, add: Tooth chart');
  });

  it('the abutment grade inside a tooth group', () => {
    startCase('prostho');
    mount(<Harness def={ABUTMENT_SCHEMA} specialty="prostho" initial={{ abutments: [{ id: 'a', tooth: ['14'], crownLength: 9, rootLength: 12, mobility: '2' }] }} />);
    expect($('[data-proposal-suggestion]', proposal('grade'))!.textContent).toContain('Suggested: Questionable abutment, because mobility grade 2; crown-root ratio 0.75 (between 2:3 and 1:1)');
    click(button('Accept Questionable abutment', proposal('grade')));
    expect((latest!.abutments as { grade: unknown }[])[0].grade).toEqual({ value: 'questionable', decision: 'accepted', suggested: 'questionable' });
  });

  it('the third-molar difficulty from the Pederson score', () => {
    startCase('surgery');
    mount(<Harness def={THIRD_MOLAR_SCHEMA} specialty="surgery" initial={{ molars: [{ id: 'a', tooth: ['38'], winter: 'vertical', pgClass: 'II', pgPosition: 'B' }] }} />);
    expect($('[data-proposal-suggestion]', proposal('difficulty'))!.textContent).toContain('Suggested: Very difficult, because Pederson score 7');
    click(button('Moderate difficulty', proposal('difficulty')));
    expect((latest!.molars as { difficulty: unknown }[])[0].difficulty).toEqual({ value: 'moderate', decision: 'overridden', suggested: 'very' });
  });

  it('the implant class proposals read the twelve answers', () => {
    startCase('implant');
    const all = Object.fromEntries(['medical', 'smoking', 'expectations', 'smileLine', 'phenotype', 'crownShape', 'infection', 'adjacentBone', 'neighbours', 'span', 'softTissue', 'boneAnatomy'].map((k) => [k, 'low']));
    mount(<Harness def={IMPLANT_RISK_SCHEMA} specialty="implant" initial={{ ...all, smoking: 'medium' }} />);
    expect($('[data-proposal-suggestion]', proposal('sacSurgery'))!.textContent).toContain('Suggested: Advanced, because medium: Smoking');
    expect($$('[data-proposal-suggestion]').length).toBe(2);
  });
});
