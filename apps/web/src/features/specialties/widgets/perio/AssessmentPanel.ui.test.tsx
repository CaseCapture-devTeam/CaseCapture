import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { PerioChart } from '../PerioChart';
import { parsePerioChart, type PerioChartData } from './model';
import { $, $$, button, click, flush, mount, setupDom, typeInto, unmount } from '../ui.testkit';

let latest: PerioChartData | undefined;

function Harness({ initial }: { initial?: unknown }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parsePerioChart(v);
  return <PerioChart value={v} onChange={setV} specialty="perio" />;
}

const startCase = (age: string, widgets: Record<string, unknown> = {}) => {
  const c = blankCase(getSpecialty('perio'));
  c.patient = { ...c.patient, age, gender: 'male' };
  c.widgets = widgets;
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
};
const panel = () => $('[data-assessment]')!;
const box = (name: string) => $(`[data-proposal="${name}"]`, panel())!;
const bone = () => $<HTMLInputElement>('input', panel())!;
const pockets = { formatVersion: 1, teeth: { '16': { pd: [3, 5, 3, 3, 3, 3] }, '26': { pd: [3, 2, 3, 3, 3, 3] }, '36': { pd: [2, 2, 2, 2, 2, 2] }, '46': { pd: [2, 2, 2, 2, 2, 2] } } };

beforeAll(async () => {
  setupDom();
  await openUserDb('perio-assess-ui-test');
});
afterAll(() => deleteUserDb('perio-assess-ui-test'));
beforeEach(async () => {
  latest = undefined;
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
  startCase('60');
});
afterEach(async () => {
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('the grade and extent panel of the gum chart', () => {
  it('asks for what the grade needs, then suggests the grade and the dentist accepts it with one tap', () => {
    mount(<Harness initial={pockets} />);
    expect(box('grade').textContent).toContain('To get a suggestion, add: Radiographic bone loss');
    typeInto(bone(), '30');
    expect(latest!.boneLossPct).toBe(30);
    expect(box('grade').textContent).toContain('Suggested: Grade B: moderate progression, because bone loss 30% ÷ age 60 = 0.5 (0.25 to 1.0: Grade B)');
    expect(latest!.grade).toBeUndefined(); // a suggestion is not stored
    click(button(/Accept Grade B/, box('grade')));
    expect(latest!.grade).toEqual({ value: 'B', decision: 'accepted', suggested: 'B' });
    expect(box('grade').textContent).toContain('Accepted');
    expect(button(/Accept Grade B/, box('grade'))).toBeNull(); // nothing left to accept
  });

  it('the dentist can choose another grade (kept with what was suggested) and tap it again to clear', () => {
    mount(<Harness initial={{ ...pockets, boneLossPct: 30 }} />);
    click(button('Grade C: rapid progression', box('grade')));
    expect(latest!.grade).toEqual({ value: 'C', decision: 'overridden', suggested: 'B' });
    expect(box('grade').textContent).toContain('You chose Grade C: rapid progression instead of the suggestion (Grade B: moderate progression)');
    click(button('Grade C: rapid progression', box('grade')));
    expect(latest!.grade).toBeUndefined();
  });

  it('says so plainly when the chart changed after the grade was accepted: a notice, no "Accepted", the value stays until the dentist decides', () => {
    mount(<Harness initial={{ ...pockets, boneLossPct: 90, grade: { value: 'B', decision: 'accepted', suggested: 'B' } }} />);
    const notice = $('[data-stale-proposal]', box('grade'))!;
    expect(notice.textContent).toContain('Out of date: you accepted Grade B');
    expect(notice.textContent).toContain('The app now suggests Grade C');
    expect(box('grade').textContent).not.toContain('Accepted');
    expect(latest!.grade).toEqual({ value: 'B', decision: 'accepted', suggested: 'B' });
    click(button('Keep mine', box('grade')));
    expect(latest!.grade).toEqual({ value: 'B', decision: 'overridden', suggested: 'C' });
    expect($('[data-stale-proposal]', box('grade'))).toBeNull();
    unmount();
    mount(<Harness initial={{ ...pockets, boneLossPct: 90, grade: { value: 'B', decision: 'accepted', suggested: 'B' } }} />);
    click(button(/^Use Grade C/, box('grade')));
    expect(latest!.grade).toEqual({ value: 'C', decision: 'accepted', suggested: 'C' });
  });

  it('"plaque was assessed for the whole mouth" is off for a chart that never said so, and turns the full-mouth score on', () => {
    mount(<Harness initial={pockets} />);
    const box1 = $<HTMLInputElement>('[data-plaque-whole] input[type="checkbox"]', panel())!;
    expect(box1.checked).toBe(false);
    click(box1);
    expect(latest!.plaqueWholeMouth).toBe(true);
    click($<HTMLInputElement>('[data-plaque-whole] input[type="checkbox"]', panel())!);
    expect(latest!.plaqueWholeMouth).toBeUndefined();
  });

  it('reads smoking from the Medical risk record of the case and says so', () => {
    startCase('60', { medicalRisk: { conditions: ['smoking'] } });
    mount(<Harness initial={{ ...pockets, boneLossPct: 10 }} />);
    expect(panel().textContent).toContain('smoker in the Medical risk record');
    expect(box('grade').textContent).toContain('Suggested: Grade B');
  });

  it('suggests the extent from the pockets; the dentist confirms it', () => {
    mount(<Harness initial={pockets} />);
    expect(box('extent').textContent).toContain('Suggested: Localized (fewer than 30% of teeth)');
    click(button(/Accept Localized/, box('extent')));
    expect(latest!.extentPattern).toEqual({ value: 'localized', decision: 'accepted', suggested: 'localized' });
  });

  it('keeps the teeth lost to periodontitis, accepts only whole numbers and clears an empty box', () => {
    mount(<Harness initial={pockets} />);
    const lost = $$<HTMLInputElement>('input', panel())[1];
    typeInto(lost, '3');
    expect(latest!.teethLost).toBe(3);
    typeInto(lost, '99'); // above 32: not accepted
    expect(latest!.teethLost).toBe(3);
    typeInto(lost, '');
    expect(latest!.teethLost).toBeUndefined();
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness initial={{ ...pockets, boneLossPct: 30 }} />);
    await flush();
    expect(panel().textContent).toContain('الدرجة والامتداد');
    expect(box('grade').textContent).toContain('مقترح');
    expect(box('grade').textContent).toContain('Grade B');
    await act(async () => i18n.changeLanguage('en'));
  });
});
