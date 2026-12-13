/**
 * The orthodontic analysis form with a cephalogram in the case: the "From the cephalogram" group fills itself, softly, with the badge and the
 * reason; the dentist's own tap makes a choice solid; the numbers of the cephalogram can change underneath it.
 */
import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { parseWidgetData, type WidgetData } from './schema';
import { ORTHO_SCHEMA } from './tools/orthoAnalysis.tool';
import { $, $$, button, click, flush, mount, setupDom, unmount } from './ui.testkit';
import { setCycle } from '@/test/cycleSwitch';

let latest: WidgetData | undefined;
function Harness({ initial }: { initial?: unknown }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(ORTHO_SCHEMA, v);
  return <SchemaWidgetEditor def={ORTHO_SCHEMA} value={v} onChange={setV} specialty="ortho" />;
}
const startCase = (ceph?: Record<string, unknown>, specialty = 'ortho') => {
  const c = blankCase(getSpecialty(specialty));
  useEditor.setState({ c: { ...c, widgets: ceph ? { ceph: { formatVersion: 1, ...ceph } } : {} }, photos: [], past: [], future: [], save: 'saved' });
};
const group = () => $('section[aria-labelledby="orthoAnalysis-fromCeph"]')!;
/** The softly selected chip of each field of the group, by field label. */
const softOf = () =>
  Object.fromEntries(
    $$('[data-derived="true"]', group()).map((b) => [b.closest('div.flex.flex-col')!.querySelector('span[id]')!.textContent, b.textContent]),
  );
// ANB 8 (II), FMA 33 (high angle), U1-SN 116 (proclined), IMPA 78 (retroclined), lower lip +2 (protrusive), convexity -12 (concave)
const CEPH = { sna: 86, snb: 78, fma: 33, u1sn: 116, impa: 78, eLower: 2, convexityAngle: -12 };

beforeAll(async () => {
  setupDom();
  await openUserDb('ortho-from-ceph-test');
});
afterAll(() => deleteUserDb('ortho-from-ceph-test'));
beforeEach(async () => {
  setCycle(false);
  latest = undefined;
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
});
afterEach(async () => {
  setCycle(null);
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
  await i18n.changeLanguage('en');
});

describe('"From the cephalogram" in the orthodontic analysis form', () => {
  it('is the first group, and fills all six rows softly from the numbers of the cephalogram, storing nothing', async () => {
    startCase(CEPH);
    mount(<Harness />);
    await flush();
    expect($$('h4')[0]!.textContent).toBe('From the cephalogram');
    expect(softOf()).toEqual({
      'Skeletal class': 'Class II',
      'Vertical pattern': 'High angle',
      'Upper incisor inclination': 'Proclined',
      'Lower incisor inclination': 'Retroclined',
      Lips: 'Protrusive',
      'Profile (skeletal convexity)': 'Concave',
    });
    expect($$('[data-derived-badge]', group())).toHaveLength(6);
    expect($$('[data-derived-badge]', group()).every((b) => b.textContent === 'From ceph')).toBe(true);
    expect($('[data-derived-reason]', group())!.textContent).toBe('ANB 8°: Skeletal Class II');
    expect(Object.keys(latest!).filter((k) => !k.startsWith('_') && k !== 'formatVersion')).toEqual([]);
    expect($('[data-derived-count]', group())!.parentElement!.textContent).toContain('0 of 6 filled · 6 filled in by itself');
    // the rest of the form is as before
    expect($$('h4').map((h) => h.textContent)).toContain('Molar and canine relationship');
  });

  it('without a cephalogram the six rows are plain empty choices, and the group is still there', async () => {
    startCase();
    mount(<Harness />);
    await flush();
    expect($$('[data-derived-badge]')).toHaveLength(0);
    expect($$('[role="radio"][aria-checked="true"]', group())).toHaveLength(0);
    expect(group().textContent).toContain('0 of 6 filled');
  });

  it('on the clear-aligner specialty (no cephalogram tool) they are plain empty choices too', async () => {
    startCase(undefined, 'aligner');
    mount(<Harness />);
    await flush();
    expect($$('[data-derived-badge]')).toHaveLength(0);
  });

  it('a tap makes a choice the dentist’s own; the others keep following the cephalogram; a changed cephalogram moves only those', async () => {
    startCase(CEPH);
    mount(<Harness />);
    await flush();
    const chip = (label: string) => $$<HTMLButtonElement>('[role="radio"]', group()).find((b) => b.textContent === label)!;
    // the vertical pattern, against the FMA: "Change" on its compact row opens the answers, a tap pins one
    const row = $$('[data-derived-row]', group()).find((r) => r.querySelector('span[id]')!.textContent === 'Vertical pattern')!;
    click(button('Change', row));
    click(chip('Average'));
    expect(latest!.verticalPattern).toBe('average');
    expect($('[data-source-now]', group())!.textContent).toContain('ceph: High angle');
    act(() => {
      const c = useEditor.getState().c!;
      useEditor.setState({ c: { ...c, widgets: { ceph: { formatVersion: 1, ...CEPH, fma: 20, sna: 82, snb: 80 } } } });
    });
    await flush();
    expect(latest!.verticalPattern).toBe('average'); // his choice stays
    expect($('[data-source-now]', group())!.textContent).toContain('ceph: Low angle');
    expect(softOf()['Skeletal class']).toBe('Class I'); // the ones he did not touch followed the new numbers
    click(button('Use ceph value')!);
    expect(latest).not.toHaveProperty('verticalPattern');
    expect(softOf()['Vertical pattern']).toBe('Low angle');
  });

  it('reads right to left in Arabic, with the Arabic words', async () => {
    await i18n.changeLanguage('ar');
    startCase(CEPH);
    mount(<Harness />);
    await flush();
    const badges = $$('[data-derived-badge]', group());
    expect(badges).toHaveLength(6);
    expect(badges[0]!.textContent).toBe('من السيفالومتري');
    expect($$('h4')[0]!.textContent).toBe('من الأشعة السيفالومترية');
    expect($('[data-derived-reason]', group())!.textContent).toContain('ANB');
    expect($$('[data-derived="true"]', group()).map((b) => b.textContent)).toContain('زاوية عالية (High angle)');
  });
});
