/**
 * Crowding / spacing (and the other numbers whose sign names two opposite conditions): two chips above the box, the box takes the size only, and
 * the stored number stays the same signed number it always was.
 */
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { both, interpret, parseWidgetData, type WidgetData, type WidgetSchema } from './schema';
import { CEPH_NUMBER } from './cephLinks';
import { OVERJET_SHARED } from './tools/incisorBands';
import { ORTHO_SCHEMA } from './tools/orthoAnalysis.tool';
import { $, $$, click, flush, mount, setupDom, typeInto, unmount } from './ui.testkit';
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
const chips = (key: string) => $$<HTMLButtonElement>('[role="radio"]', $(`[data-sign-chips="${key}"]`)!);
const on = (key: string) => chips(key).find((b) => b.getAttribute('aria-checked') === 'true')?.textContent;
const box = (key: string) => $<HTMLInputElement>('input[data-numbox]', $(`[data-sign-chips="${key}"]`)!)!;
const tap = (key: string, label: string) => click(chips(key).find((b) => b.textContent === label)!);

beforeAll(async () => {
  setupDom();
  await openUserDb('number-sign-test');
});
afterAll(() => deleteUserDb('number-sign-test'));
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

describe('a number with a two-word sign', () => {
  it('crowding is the default; the size is typed without a minus and stored as is; the other chip flips the stored sign and keeps the size', async () => {
    startCase();
    mount(<Harness />);
    await flush();
    expect(chips('crowdingU').map((b) => b.textContent)).toEqual(['Crowding', 'Spacing']);
    expect(on('crowdingU')).toBe('Crowding');
    typeInto(box('crowdingU'), '4');
    expect(latest!.crowdingU).toBe(4);
    tap('crowdingU', 'Spacing');
    expect(latest!.crowdingU).toBe(-4);
    expect(box('crowdingU').value).toBe('4'); // the box keeps the size
    expect(on('crowdingU')).toBe('Spacing');
    typeInto(box('crowdingU'), '6.5');
    expect(latest!.crowdingU).toBe(-6.5);
    tap('crowdingU', 'Crowding');
    expect(latest!.crowdingU).toBe(6.5);
    expect(on('crowdingL')).toBe('Crowding'); // the lower arch is its own
  });

  it('an empty box remembers the chip until a number is typed (nothing is stored before)', async () => {
    startCase();
    mount(<Harness />);
    await flush();
    tap('crowdingL', 'Spacing');
    expect(latest).not.toHaveProperty('crowdingL');
    expect(on('crowdingL')).toBe('Spacing');
    typeInto(box('crowdingL'), '3');
    expect(latest!.crowdingL).toBe(-3);
  });

  it('the box refuses a minus', async () => {
    startCase();
    mount(<Harness />);
    await flush();
    typeInto(box('crowdingU'), '-3');
    expect(box('crowdingU').value).toBe('3');
    expect(latest!.crowdingU).toBe(3);
    typeInto(box('crowdingU'), '−');
    expect(box('crowdingU').value).toBe('3'); // only a minus: nothing changes
  });

  it('an old case reads unchanged: a stored negative shows Spacing and its size, a stored 0 shows Crowding', async () => {
    startCase();
    mount(<Harness initial={{ crowdingU: -2.5, crowdingL: 0 }} />);
    await flush();
    expect(on('crowdingU')).toBe('Spacing');
    expect(box('crowdingU').value).toBe('2.5');
    expect(on('crowdingL')).toBe('Crowding');
    expect(box('crowdingL').value).toBe('0');
    // and the reading (bands, exports, other tools) is the one of the signed number
    const r = interpret(ORTHO_SCHEMA, { crowdingU: -2.5 }).fields.crowdingU!;
    expect(r.value).toBe(-2.5);
  });

  it('the size is checked against the range of its side', async () => {
    startCase();
    mount(<Harness />);
    await flush();
    typeInto(box('crowdingU'), '25');
    expect($('[role="alert"]')).not.toBeNull();
    expect(latest).not.toHaveProperty('crowdingU');
  });

  it('also works on a number that is copied from the cephalogram: a negative one shows the second chip with its size', async () => {
    const SIGNED: WidgetSchema = {
      id: 'signTest',
      version: 1,
      title: both('Test', 'اختبار'),
      slideTitle: both('Test', 'اختبار'),
      sections: [{ id: 's', title: both('S', 'س'), fields: [{ ...OVERJET_SHARED, kind: 'number', key: 'oj', label: both('Overjet', 'بروز'), sign: { pos: both('Overjet', 'بروز'), neg: both('Reverse', 'معكوس') }, derive: CEPH_NUMBER('overjet') }] }],
    };
    startCase({ overjet: -2 });
    mount(<SchemaWidgetEditor def={SIGNED} value={undefined} onChange={(v) => (latest = parseWidgetData(SIGNED, v))} specialty="ortho" />);
    await flush();
    expect(chips('oj').map((b) => b.textContent)).toEqual(['Overjet', 'Reverse']);
    expect(on('oj')).toBe('Reverse');
    expect(box('oj').placeholder).toBe('2');
    tap('oj', 'Overjet'); // his decision: the stored number is now +2
    expect(latest!.oj).toBe(2);
  });

  it('reads in Arabic with the Arabic words', async () => {
    await i18n.changeLanguage('ar');
    startCase();
    mount(<Harness />);
    await flush();
    expect(chips('crowdingU').map((b) => b.textContent)).toEqual(['ازدحام', 'فراغات']);
    typeInto(box('crowdingU'), '٣');
    expect(latest!.crowdingU).toBe(3);
    tap('crowdingU', 'فراغات');
    expect(latest!.crowdingU).toBe(-3);
  });
});
