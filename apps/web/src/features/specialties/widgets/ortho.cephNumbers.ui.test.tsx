/**
 * Overjet and overbite of the orthodontic analysis with a cephalogram in the case: the ceph number shows softly with the "From ceph" mark, a typed
 * number wins (and offers "Use ceph value" when it differs), and nothing is stored until the dentist types.
 */
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { parseWidgetData, type WidgetData } from './schema';
import { ORTHO_SCHEMA } from './tools/orthoAnalysis.tool';
import { $, $$, button, click, flush, mount, setupDom, typeInto, unmount } from './ui.testkit';
import { setCycle } from '@/test/cycleSwitch';

let latest: WidgetData | undefined;
function Harness({ initial }: { initial?: unknown }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(ORTHO_SCHEMA, v);
  return <SchemaWidgetEditor def={ORTHO_SCHEMA} value={v} onChange={setV} specialty="ortho" />;
}
const startCase = (ceph?: Record<string, unknown>) => {
  const c = blankCase(getSpecialty('ortho'));
  useEditor.setState({ c: { ...c, widgets: ceph ? { ceph: { formatVersion: 1, ...ceph } } : {} }, photos: [], past: [], future: [], save: 'saved' });
};
const section = () => $('section[aria-labelledby="orthoAnalysis-incisors"]')!;
const box = () => $$<HTMLInputElement>('input[data-numbox]', section())[0]!; // overjet is the first number of the group
const badges = () => $$('[data-derived-badge]', section());

beforeAll(async () => {
  setupDom();
  await openUserDb('ortho-ceph-numbers-test');
});
afterAll(() => deleteUserDb('ortho-ceph-numbers-test'));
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

describe('overjet and overbite with a cephalogram in the case', () => {
  it('show the ceph numbers softly, marked "From ceph", graded, and store nothing', async () => {
    startCase({ overjet: 7.5, overbite: 3 });
    mount(<Harness />);
    await flush();
    expect(badges()).toHaveLength(2);
    expect(badges().every((b) => b.textContent === 'From ceph')).toBe(true);
    expect(box().value).toBe('');
    expect(box().placeholder).toBe('7.5');
    expect(section().textContent).toContain('Markedly increased overjet');
    expect(Object.keys(latest!).filter((k) => !k.startsWith('_') && k !== 'formatVersion')).toEqual([]);
  });

  it('without a cephalogram number there is no mark', async () => {
    startCase({ sna: 80 });
    mount(<Harness />);
    await flush();
    expect(badges()).toHaveLength(0);
    expect(box().placeholder).toBe('');
  });

  it('a typed number wins, says what ceph gives, and "Use ceph value" gives the field back', async () => {
    startCase({ overjet: 7.5 });
    mount(<Harness />);
    await flush();
    typeInto(box(), '2');
    expect(latest!.overjet).toBe(2);
    expect($('[data-source-now]', section())!.textContent).toContain('ceph: 7.5 mm');
    expect(badges()).toHaveLength(0);
    click(button('Use ceph value', section()));
    expect(latest).not.toHaveProperty('overjet');
    expect(badges()).toHaveLength(1);
  });

  it('reads in Arabic with the Arabic words', async () => {
    await i18n.changeLanguage('ar');
    startCase({ overjet: 7.5 });
    mount(<Harness />);
    await flush();
    expect(badges()[0]!.textContent).toBe('من السيفالومتري');
    typeInto(box(), '2');
    expect($('[data-source-now]', section())!.textContent).toContain('السيفالومتري');
  });
});
