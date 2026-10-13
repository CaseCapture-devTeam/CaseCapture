/**
 * The clinical form layout (round 24): the pair panels, the reserved slots, the even option grid, the section header and the
 * two looks, drawn from the real orthodontic analysis. Pixel work is checked in the pictures; this pins the structure.
 */
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { FORM_LOOK_KEY } from './formLook';
import { ORTHO_SCHEMA } from './tools/orthoAnalysis.tool';
import { $, $$, mount, setupDom, unmount } from './ui.testkit';

function Harness({ initial }: { initial?: unknown }) {
  const [v, setV] = useState<unknown>(initial);
  return <SchemaWidgetEditor def={ORTHO_SCHEMA} value={v} onChange={setV} specialty="ortho" />;
}
const section = (id: string) => $(`section[aria-labelledby="orthoAnalysis-${id}"]`)!;
const FILLED = { formatVersion: 1, overjet: -3, overbite: 3.5, spee: 3, crowdingU: 13, crowdingL: 2, midlineU: 2, midlineUSide: 'R', molarR: 'II', molarL: 'I' };

beforeAll(async () => {
  setupDom();
  await openUserDb('forms-layout-test');
});
afterAll(() => deleteUserDb('forms-layout-test'));
beforeEach(async () => {
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
  const c = blankCase(getSpecialty('ortho'));
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
});
afterEach(async () => {
  unmount();
  localStorage.removeItem(FORM_LOOK_KEY);
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

describe('Look A (aligned cards)', () => {
  it('is the form root: a container the grid asks, drawing the grid of its own width', () => {
    mount(<Harness initial={FILLED} />);
    const root = $('[data-form-look]')!;
    expect(root.getAttribute('data-form-look')).toBe('A');
    expect(root.className).toContain('cc-form');
    expect($$('.cc-grid', root).length).toBeGreaterThan(0);
    // no screen-width columns on the grid any more
    expect(root.innerHTML).not.toMatch(/xl:grid-cols|sm:grid-cols|xl:col-span|sm:col-span/);
  });
  it('draws right / left and upper / lower as one unit each, side by side', () => {
    mount(<Harness initial={FILLED} />);
    const molars = $$('[data-unit-panel]', section('sagittal'));
    expect(molars).toHaveLength(2);
    expect($$('[data-field]', molars[0]!)).toHaveLength(2);
    const space = $$('[data-unit-panel]', section('space'));
    expect(space).toHaveLength(3);
    // a midline value and its side sit in the same unit
    expect($$('[data-field]', space[1]!)).toHaveLength(2);
    expect(space[1]!.textContent).toContain('Upper midline: shifted to');
  });
  it('a number keeps its status line and reading line even with no value (a neighbour may have one)', () => {
    mount(<Harness />);
    const overjet = $<HTMLInputElement>('input', section('incisors'))!.closest('[data-field]')!;
    expect($('[data-slot="status"]', overjet)!.className).toContain('min-h-6');
    expect($('[data-slot="reading"]', overjet)!.className).toContain('min-h-5');
    // the value box is a left-to-right box with the unit inside it
    const inp = $('input', overjet)!;
    expect(inp.parentElement!.getAttribute('dir')).toBe('ltr');
    expect($('[data-unit]', overjet)!.textContent).toBe('mm');
    expect(inp.getAttribute('inputmode')).toBe('decimal');
  });
  it('a value fills the reserved slots without adding a slot', () => {
    mount(<Harness />);
    const slots = (root: ParentNode) => $$('[data-slot]', $<HTMLInputElement>('input', root)!.closest('[data-field]')!).length;
    const empty = slots(section('incisors'));
    unmount();
    mount(<Harness initial={FILLED} />);
    const cell = $<HTMLInputElement>('input', section('incisors'))!.closest('[data-field]')!;
    expect($('[data-status]', cell)).not.toBeNull();
    expect(slots(section('incisors'))).toBe(empty);
  });
  it('the options of a group sit on an even grid, a choice of two on a segmented control', () => {
    mount(<Harness initial={FILLED} />);
    const openBite = $$('[role="radiogroup"]', section('incisors'))[0]!;
    expect(openBite.getAttribute('data-layout')).toBe('grid');
    expect(openBite.className).toContain('cc-opts');
    const side = $$('[role="radiogroup"]', section('space'))[0]!;
    expect(side.getAttribute('data-layout')).toBe('segmented');
    expect($$('button', side).map((b) => b.textContent)).toEqual(['Right', 'Left']);
  });
  it('the section header has the title at the start and quiet count chips, the outside-the-norm count in its own amber chip', () => {
    mount(<Harness initial={FILLED} />);
    const head = $('#orthoAnalysis-incisors')!.parentElement!;
    expect($('h4', head)!.textContent).toBe('Overjet, overbite and open bite');
    const chips = $$('span.rounded-full', head);
    expect(chips.map((c) => c.textContent)).toEqual(['3 of 5 filled', '2 outside the norm']);
    expect(chips[1]!.className).toContain('bg-warn-soft');
    expect(chips[0]!.className).not.toContain('bg-warn-soft');
  });
  it('splits a long qualifier into a quieter second part, with the whole label still readable as one', () => {
    mount(<Harness />);
    const label = $$<HTMLLabelElement>('label').find((l) => l.textContent?.startsWith('Overbite (%'))!;
    expect(label.textContent).toBe('Overbite (% of lower incisor crown)');
    expect($('[data-qualifier]', label)!.textContent).toBe('(% of lower incisor crown)');
  });
  it('reads right to left in Arabic: the same structure, the digits still left to right', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness initial={FILLED} />);
    expect($$('[data-unit-panel]').length).toBe(6);
    expect($('input', section('incisors'))!.parentElement!.getAttribute('dir')).toBe('ltr');
  });
});

describe('Look B (measurement rows)', () => {
  beforeEach(() => localStorage.setItem(FORM_LOOK_KEY, 'B'));
  it('draws a number as one row with name, value, status and reading, the field box still holding the chip and the input', () => {
    mount(<Harness initial={FILLED} />);
    expect($('[data-form-look]')!.getAttribute('data-form-look')).toBe('B');
    const inp = $<HTMLInputElement>('input', section('incisors'))!;
    const row = inp.closest('div.flex.flex-col')!;
    expect(row.className).toContain('cc-row');
    expect($('[data-status]', row)).not.toBeNull();
    expect($('[data-slot="norm"]', row)!.textContent!.replace(/[⁦⁩]/g, '')).toContain('Norm 1–3.5 mm');
    expect(inp.parentElement!.getAttribute('dir')).toBe('ltr');
  });
  it('keeps pairs together as one panel of rows', () => {
    mount(<Harness initial={FILLED} />);
    expect($$('[data-unit-panel]', section('space'))).toHaveLength(3);
  });
});
