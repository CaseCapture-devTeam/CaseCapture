import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { $$, button, click, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import { setCycle } from '@/test/cycleSwitch';
import { readAuto } from '../cycle/sync';
import { ClinicalStep } from './ClinicalStep';

const molarGroup = () => $$('[role="radiogroup"]').find((g) => document.getElementById(g.getAttribute('aria-labelledby') ?? '')?.textContent === 'Molar relationship — right')!;
const chips = () => Object.values(useEditor.getState().c!.problem).flat().map((t) => t.text);

function startCase(specialty = 'ortho') {
  const c = blankCase(getSpecialty(specialty));
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  useEditor.getState().update(() => undefined);
  useEditor.setState({ past: [], future: [] });
}

beforeAll(async () => {
  setupDom();
  await openUserDb('clinical-step-cycle-test');
  await preloadEditors();
}, 120_000);
afterAll(() => deleteUserDb('clinical-step-cycle-test'));
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  unmount();
  setCycle(null);
  await new Promise((r) => setTimeout(r, 60));
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('the Clinical step writes the diagnosis (the connected flow on)', () => {
  it('an answer in a form writes the chips it proposes, remembered in that tool\'s data, in the same undo step', () => {
    setCycle(true);
    startCase('ortho');
    mount(<ClinicalStep />);
    click(button('Class II', molarGroup()));
    const c = useEditor.getState().c!;
    expect(c.widgets.orthoAnalysis).toMatchObject({ formatVersion: 1 });
    expect(chips().length).toBeGreaterThan(0);
    expect(Object.keys(readAuto(c.widgets.orthoAnalysis)).length).toBeGreaterThan(0);
    // one Undo takes the answer and its chips back together
    expect(useEditor.getState().past).toHaveLength(1);
    act(() => useEditor.getState().undo());
    expect(useEditor.getState().c!.widgets.orthoAnalysis).toBeUndefined();
    expect(chips()).toEqual([]);
    act(() => useEditor.getState().redo());
    expect(chips().length).toBeGreaterThan(0);
  });

  it('with the switch off the form writes only its own data, exactly as before', () => {
    setCycle(false);
    startCase('ortho');
    mount(<ClinicalStep />);
    click(button('Class II', molarGroup()));
    const c = useEditor.getState().c!;
    expect(c.widgets.orthoAnalysis).toMatchObject({ formatVersion: 1 });
    expect(readAuto(c.widgets.orthoAnalysis)).toEqual({});
    expect(chips()).toEqual([]);
    expect(c.findings).toEqual([]);
  });
});
