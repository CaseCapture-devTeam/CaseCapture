import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { setCycle } from '@/test/cycleSwitch';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { parseWidgetData, type WidgetSchema } from './schema';
import { CEPH_SCHEMA } from './tools/ceph.tool';
import { BPE_SCHEMA } from './tools/bpeScreen.tool';
import { $, $$, mount, setupDom, unmount } from './ui.testkit';

function Harness({ def, initial, specialty }: { def: WidgetSchema; initial?: unknown; specialty: string }) {
  const [v, setV] = useState<unknown>(initial);
  void parseWidgetData(def, v);
  return <SchemaWidgetEditor def={def} value={v} onChange={setV} specialty={specialty} />;
}

beforeAll(async () => {
  setupDom();
  await openUserDb('strip-cycle-test');
});
afterAll(() => deleteUserDb('strip-cycle-test'));
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  setCycle(null);
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

const start = (specialty: string) => useEditor.setState({ c: blankCase(getSpecialty(specialty)), photos: [], past: [], future: [], save: 'saved' });
const chips = () => $$<HTMLButtonElement>('section[data-suggestions] li > button:first-child').map((b) => b.textContent ?? '');

describe('the tap-to-add strip when the diagnosis is written for the dentist', () => {
  it('is as it always was with the switch off: problem, key-finding and plan chips', () => {
    setCycle(false);
    start('ortho');
    mount(<Harness def={CEPH_SCHEMA} initial={{ sna: 86, snb: 79 }} specialty="ortho" />);
    expect(chips().some((t) => t.includes('Class II skeletal'))).toBe(true);
  });

  it('with the switch on a reading that only proposes problems and key findings shows no strip at all', () => {
    setCycle(true);
    start('ortho');
    mount(<Harness def={CEPH_SCHEMA} initial={{ sna: 86, snb: 79 }} specialty="ortho" />);
    expect($('section[data-suggestions]')).toBeNull();
  });

  it('with the switch on a plan suggestion is still offered to tap, and a problem chip is not', () => {
    start('general');
    setCycle(false);
    mount(<Harness def={BPE_SCHEMA} initial={{ ur: '1' }} specialty="general" />); // code 1: a problem chip (gingivitis)
    expect(chips().some((t) => t.includes('Gingivitis'))).toBe(true);
    unmount();
    setCycle(true);
    mount(<Harness def={BPE_SCHEMA} initial={{ ur: '1' }} specialty="general" />);
    expect($('section[data-suggestions]')).toBeNull();
    unmount();
    mount(<Harness def={BPE_SCHEMA} initial={{ ur: '3' }} specialty="general" />); // code 3: a plan chip
    expect(chips().some((t) => t.includes('Periodontal disease'))).toBe(true);
  });
});
