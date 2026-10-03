/** The date / time inputs, and the root canal form's single diagnosis control (the first version's select is hidden but kept). */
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
const teeth = () => (latest!.teeth ?? []) as Record<string, unknown>[];

beforeAll(async () => {
  setupDom();
  await openUserDb('date-diagnosis-ui-test');
  await preloadEditors();
}, 120_000); // cold-loading every form can take a while under load
afterAll(() => deleteUserDb('date-diagnosis-ui-test'));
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

describe('date and time inputs', () => {
  beforeEach(() => startCase('pedo'));

  it('the date and time of an injury are the browser’s own pickers and are stored as YYYY-MM-DD and HH:MM', () => {
    mount(<Harness def={WIDGET_SCHEMAS.pedoTrauma} specialty="pedo" initial={{ teeth: [{ id: 'a', tooth: ['21'], injury: 'lateral' }] }} />);
    const date = input('Date of injury');
    const time = input('Time of injury');
    expect(date.type).toBe('date');
    expect(time.type).toBe('time');
    typeInto(date, '2026-09-30');
    typeInto(time, '16:40');
    expect(teeth()[0]).toMatchObject({ injuryDate: '2026-09-30', injuryTime: '16:40' });
    typeInto(date, '');
    expect(teeth()[0].injuryDate).toBeUndefined();
    expect(teeth()[0].injuryTime).toBe('16:40');
  });

  it('a date typed as text before the picker existed still shows, and an unreadable one is kept aside, not lost', () => {
    mount(<Harness def={WIDGET_SCHEMAS.pedoTrauma} specialty="pedo" initial={{ teeth: [{ id: 'a', tooth: ['21'], injuryDate: '2026-9-3', injuryTime: 'about four' }] }} />);
    expect(input('Date of injury').value).toBe('2026-09-03');
    expect(input('Time of injury').value).toBe('');
    expect(teeth()[0]._flagged).toEqual({ injuryTime: 'about four' });
    expect($('[data-flagged]')!.textContent).toContain('about four');
  });

  it('the visit date of the appliance log is a date picker too', () => {
    startCase('sleep');
    mount(<Harness def={WIDGET_SCHEMAS.sleepScreen} specialty="sleep" initial={{ titrationLog: [{ id: 'v1' }] }} />);
    const date = input('Date of the visit');
    expect(date.type).toBe('date');
    typeInto(date, '2026-10-01');
    expect((latest!.titrationLog as Record<string, unknown>[])[0].date).toBe('2026-10-01');
  });
});

describe('root canal form: one diagnosis control each', () => {
  beforeEach(() => startCase('endo'));
  const radios = (label: string) => $$('[role="radiogroup"]').filter((g) => document.getElementById(g.getAttribute('aria-labelledby') ?? '')?.textContent === label);

  it('shows a single pulpal and a single periapical control, not the first version’s select as well', () => {
    mount(<Harness def={WIDGET_SCHEMAS.canals} specialty="endo" initial={{ teeth: [{ id: 'a', tooth: ['36'] }] }} />);
    expect(radios('Pulpal diagnosis')).toHaveLength(1);
    expect(radios('Periapical diagnosis')).toHaveLength(1);
    expect($$('[data-proposal]').map((p) => p.getAttribute('data-proposal'))).toEqual(expect.arrayContaining(['pulpalDx', 'periapicalDx']));
    expect($$('[data-proposal]').map((p) => p.getAttribute('data-proposal'))).not.toContain('pulpal');
  });

  it('an old case’s diagnosis is already selected there, and picking another stores it in the new key and keeps the old one', () => {
    mount(<Harness def={WIDGET_SCHEMAS.canals} specialty="endo" initial={{ teeth: [{ id: 'a', tooth: ['36'], pulpal: 'necrosis', periapical: 'sap' }] }} />);
    const [pulpal] = radios('Pulpal diagnosis');
    expect($$('[role="radio"][aria-checked="true"]', pulpal).map((b) => b.textContent)).toEqual(['Pulp necrosis']);
    expect($('[data-decision="chosen"]', $('[data-proposal="pulpalDx"]')!)).not.toBeNull();
    // nothing was rewritten just by opening it
    expect(teeth()[0].pulpalDx).toBeUndefined();
    click(button('Reversible pulpitis', pulpal));
    expect(teeth()[0]).toMatchObject({ pulpal: 'necrosis', pulpalDx: { value: 'reversible', decision: 'chosen' } });
    expect($$('[role="radio"][aria-checked="true"]', radios('Pulpal diagnosis')[0]).map((b) => b.textContent)).toEqual(['Reversible pulpitis']);
  });

  it('tapping the selected older answer keeps it as the dentist’s own entry instead of silently doing nothing', () => {
    mount(<Harness def={WIDGET_SCHEMAS.canals} specialty="endo" initial={{ teeth: [{ id: 'a', tooth: ['36'], pulpal: 'necrosis' }] }} />);
    click(button('Pulp necrosis', radios('Pulpal diagnosis')[0]));
    expect(teeth()[0].pulpalDx).toEqual({ value: 'necrosis', decision: 'chosen' });
  });
});
