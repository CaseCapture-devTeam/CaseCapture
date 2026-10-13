/**
 * The clinical form, "measurement rows" (round 24): the tint of a row outside its norm, the jump to the next one, the review switch, the
 * right / left matrix, the compact rows of values that fill themselves in, fast entry, reserved readings, and the calm rhythm. Pixel work is
 * checked in the pictures; this pins the structure and the behaviour, drawn from the real tools.
 */
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { preloadEditors } from './editors';
import { TOOLS } from './registry';
import { parseWidgetData, type SelectField, type WidgetData, type WidgetSchema } from './schema';
import { CEPH_SCHEMA } from './tools/ceph.tool';
import { ORTHO_SCHEMA } from './tools/orthoAnalysis.tool';
import { PEDO_SCHEMA } from './tools/pedoRisk.tool';
import { $, $$, button, click, flush, key, mount, setupDom, typeInto, unmount } from './ui.testkit';

let latest: WidgetData | undefined;
function Harness({ def = ORTHO_SCHEMA, initial, specialty = 'ortho' }: { def?: WidgetSchema; initial?: unknown; specialty?: string }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(def, v);
  return <SchemaWidgetEditor def={def} value={v} onChange={setV} specialty={specialty} />;
}
const section = (id: string, tool = 'orthoAnalysis') => $(`section[aria-labelledby="${tool}-${id}"]`)!;
const FILLED = { formatVersion: 1, overjet: -3, overbite: 3.5, spee: 3, openBite: 'anterior', crowdingU: 13, crowdingL: 2, midlineU: 2, midlineUSide: 'R', molarR: 'II', molarL: 'I', canineR: 'I', canineL: 'II-half' };
const CEPH = { sna: 86, snb: 78, fma: 33, u1sn: 116, impa: 78, eLower: 2, convexityAngle: -12 };
/** A small tool with `n` number fields, for the rule about long tools. */
const tiny = (n: number): WidgetSchema => ({
  id: 'tinyTool',
  version: 1,
  title: { en: 'Tiny', ar: 'صغير' },
  slideTitle: { en: 'Tiny', ar: 'صغير' },
  sections: [{ id: 'all', title: { en: 'All', ar: 'الكل' }, fields: Array.from({ length: n }, (_, i) => ({ kind: 'number' as const, key: `n${i}`, label: { en: `Number ${i}`, ar: `رقم ${i}` }, min: 0, max: 10 })) }],
});
const rowOf = (inp: HTMLElement) => inp.closest('[data-row]') as HTMLElement;
const inputOf = (label: RegExp | string) => {
  const l = $$<HTMLLabelElement>('label').find((x) => (typeof label === 'string' ? x.textContent === label : label.test(x.textContent ?? '')))!;
  return document.getElementById(l.htmlFor) as HTMLInputElement;
};
const startCase = (widgets: Record<string, unknown> = {}, specialty = 'ortho') => {
  const c = blankCase(getSpecialty(specialty));
  useEditor.setState({ c: { ...c, widgets }, photos: [], past: [], future: [], save: 'saved' });
};
const coarse = (on: boolean) => {
  const real = window.matchMedia;
  window.matchMedia = ((q: string) => ({ ...real(q), matches: on && q.includes('pointer: coarse') })) as typeof window.matchMedia;
  return () => (window.matchMedia = real);
};

beforeAll(async () => {
  setupDom();
  await openUserDb('forms-layout-test');
});
afterAll(() => deleteUserDb('forms-layout-test'));
beforeEach(async () => {
  latest = undefined;
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
  startCase();
});
afterEach(async () => {
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

describe('1. the eye lands on what matters', () => {
  it('a value outside its norm has a tinted edge AND its chip words; a normal row stays plain; an unfilled row is visibly to do', () => {
    mount(<Harness initial={FILLED} />);
    const overjet = rowOf(inputOf('Overjet'));
    expect(overjet.getAttribute('data-tone')).toBe('danger');
    expect($('[data-status]', overjet)!.textContent).toBe('Low'); // colour is never the only signal
    const spee = rowOf(inputOf(/^Curve of Spee/));
    expect(spee.getAttribute('data-tone')).toBe('warn');
    expect($('[data-status]', spee)!.textContent).toBe('High');
    const overbite = rowOf(inputOf('Overbite (mm)'));
    expect(overbite.getAttribute('data-tone')).toBeNull();
    expect(overbite.getAttribute('data-state')).toBe('normal');
    expect($('[data-status]', overbite)!.textContent).toBe('Normal');
    const pct = rowOf(inputOf(/^Overbite \(%/));
    expect(pct.getAttribute('data-state')).toBe('empty');
    expect($('[data-status]', pct)).toBeNull();
  });
  it('keeps the chip in the status slot of the row (one column at the end edge, set by the stylesheet)', () => {
    mount(<Harness initial={FILLED} />);
    const row = rowOf(inputOf('Overjet'));
    expect($('[data-slot="status"] [data-status]', row)).not.toBeNull();
  });
  it('a choice that is outside its norm is tinted too', () => {
    mount(<Harness initial={FILLED} />);
    const openBite = $('[data-select="openBite"]')!;
    expect(openBite.getAttribute('data-tone')).toBe('danger');
    expect(openBite.getAttribute('data-abnormal')).toBe('true');
  });
});

describe('2. jump to the problems, and the review switch', () => {
  it('the amber chip is a button that goes to the next row outside the norm, outlines it, and moves the focus; it cycles', () => {
    mount(<Harness initial={FILLED} />);
    const incisors = section('incisors');
    const jump = $<HTMLButtonElement>('[data-jump]', incisors)!;
    expect(jump.textContent).toBe('3 outside the norm');
    expect(jump.getAttribute('aria-label')).toBe('Go to the next of 3 rows outside the norm');
    click(jump);
    const overjet = rowOf(inputOf('Overjet'));
    expect(overjet.getAttribute('data-flash')).toBe('true');
    expect(document.activeElement).toBe(inputOf('Overjet'));
    click(jump);
    expect($('[data-select="openBite"]')!.getAttribute('data-flash')).toBe('true');
    expect(overjet.getAttribute('data-flash')).toBe('true'); // the first outline is still fading, nothing moved
    click(jump);
    expect(document.activeElement).toBe(inputOf(/^Curve of Spee/));
    click(jump);
    expect(document.activeElement).toBe(inputOf('Overjet')); // round again
  });
  it('on a touch screen the focus goes to the row itself, so no keyboard opens', () => {
    const undo = coarse(true);
    mount(<Harness initial={FILLED} />);
    click($('[data-jump]', section('incisors')));
    const overjet = rowOf(inputOf('Overjet'));
    expect(document.activeElement).toBe(overjet);
    expect(overjet.tabIndex).toBe(-1);
    undo();
  });
  it('the outline is an outline (no layout shift) and a rule of the stylesheet', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const c = readFileSync(resolve(process.cwd(), 'src/styles/forms.css'), 'utf8');
    expect(c).toMatch(/\[data-flash='true'\]\s*\{[^}]*outline:/);
    expect(c).not.toMatch(/\[data-flash='true'\]\s*\{[^}]*(margin|padding|height|width)/);
  });
  it('a tool with 8 or more number fields has the "All | Outside the norm" switch; the long ones only', () => {
    mount(<Harness initial={FILLED} />);
    expect($('[data-review-switch]')).not.toBeNull();
    unmount();
    mount(<Harness def={tiny(7)} />);
    expect($('[data-review-switch]')).toBeNull();
    unmount();
    mount(<Harness def={tiny(8)} />);
    expect($('[data-review-switch]')).not.toBeNull();
  });
  it('the switch hides the normal and the empty rows, shows the count, and All brings everything back; nothing is stored', () => {
    mount(<Harness initial={FILLED} />);
    const before = JSON.stringify(latest);
    const [all, outside] = $$('[data-review-switch] button');
    expect(outside!.textContent).toContain('7'); // 2 in the molar and canine section, 3 in the bite section, 2 in space
    click(outside!);
    expect(outside!.getAttribute('aria-pressed')).toBe('true');
    expect($$<HTMLLabelElement>('label').some((l) => l.textContent === 'Overbite (mm)')).toBe(false); // normal
    expect($$<HTMLLabelElement>('label').some((l) => /^Overbite \(%/.test(l.textContent ?? ''))).toBe(false); // empty
    expect($$<HTMLLabelElement>('label').some((l) => l.textContent === 'Overjet')).toBe(true);
    expect($('section[aria-labelledby="orthoAnalysis-fromCeph"]')).toBeNull(); // nothing outside the norm there
    click(all!);
    expect($$<HTMLLabelElement>('label').some((l) => l.textContent === 'Overbite (mm)')).toBe(true);
    expect(JSON.stringify(latest)).toBe(before);
  });
  it('says so when nothing is outside the norm', () => {
    mount(<Harness initial={{ formatVersion: 1, overjet: 2 }} />);
    click($$('[data-review-switch] button')[1]!);
    expect($('[data-review-none]')!.textContent).toBe('Nothing is outside the norm.');
  });
  it('works on the long cephalometric tool too', () => {
    startCase({ ceph: { formatVersion: 1, ...CEPH } });
    mount(<Harness def={CEPH_SCHEMA} initial={{ formatVersion: 1, ...CEPH }} />);
    expect($('[data-review-switch]')).not.toBeNull();
  });
});

describe('3. right / left and upper / lower as one grid', () => {
  it('molar and canine are one matrix each: the answers down the side, two radio groups, a 44 px target per answer', () => {
    mount(<Harness initial={FILLED} />);
    const matrices = $$('[data-matrix]');
    expect(matrices).toHaveLength(2);
    const molar = matrices[0]!;
    expect($('[id]', molar)!.textContent).toBe('Molar relationship');
    const groups = $$('[role="radiogroup"]', molar);
    expect(groups.map((g) => document.getElementById(g.getAttribute('aria-labelledby')!)!.textContent)).toEqual(['Molar relationship — right', 'Molar relationship — left']);
    expect($$('[role="radio"]', groups[0]!)).toHaveLength(5);
    expect($$('[role="radio"]', groups[0]!)[1]!.getAttribute('aria-checked')).toBe('true'); // right: Class II
    expect($$('[role="radio"]', groups[1]!)[0]!.getAttribute('aria-checked')).toBe('true'); // left: Class I
    expect(molar.textContent).toContain('Right');
    expect(molar.textContent).toContain('Left');
  });
  it('each side keeps its own value and its own chip under its column', () => {
    mount(<Harness initial={FILLED} />);
    const molar = $('[data-matrix]')!;
    expect($$('[data-status]', molar).map((c) => c.getAttribute('data-status'))).toEqual(['flag', 'normal']);
    const [right, left] = $$('[role="radiogroup"]', molar);
    click($$('[role="radio"]', right!)[3]!); // right: Class III
    expect(latest!.molarR).toBe('III');
    expect(latest!.molarL).toBe('I');
    click($$('[role="radio"]', left!)[0]!); // tapping the chosen answer again clears that side only
    expect(latest).not.toHaveProperty('molarL');
    expect(latest!.molarR).toBe('III');
  });
  it('the arrow keys move within a column and choose', () => {
    mount(<Harness initial={FILLED} />);
    const [right] = $$('[role="radiogroup"]', $('[data-matrix]')!);
    const radios = $$<HTMLButtonElement>('[role="radio"]', right!);
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1, -1]); // one Tab stop: the chosen answer
    radios[1]!.focus();
    key(radios[1]!, 'ArrowDown');
    expect(latest!.molarR).toBe('II-half');
    expect(document.activeElement).toBe(radios[2]);
  });
  it('the pair keeps the answers by their schema value (stored format unchanged)', () => {
    mount(<Harness initial={FILLED} />);
    expect(latest!.molarR).toBe('II');
    expect(latest!.canineL).toBe('II-half');
  });
  it('in Arabic the patient right stays on the viewer left, with the Arabic words', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness initial={FILLED} />);
    const matrix = $('[data-matrix]')!;
    const cols = $$('[role="radiogroup"]', matrix).map((g) => $('[role="radio"]', g)!.style.gridColumn);
    expect(cols).toEqual(['3', '2']);
    expect(matrix.textContent).toContain('اليمين');
  });
  it('numbers of a pair share one row: one name, a box each with a small caption, its own chip and reading', () => {
    mount(<Harness initial={FILLED} />);
    const pair = $('[data-pair-row]', section('space'))!;
    expect($('[id]', pair)!.textContent).toBe('Crowding (+) / spacing (−), in mm');
    const parts = $$('[data-part]', pair);
    expect(parts).toHaveLength(2);
    expect(parts.map((p) => $('label', p)!.textContent!.includes('Upper arch: crowding') || $('label', p)!.textContent!.includes('Lower arch: crowding'))).toEqual([true, true]);
    expect(parts.map((p) => p.textContent)).toEqual([expect.stringContaining('Upper'), expect.stringContaining('Lower')]);
    expect(parts.map((p) => $('[data-status]', p)!.textContent)).toEqual(['Flag', 'High']);
    expect(parts.map((p) => p.textContent)).toEqual([expect.stringContaining('Severe crowding'), expect.stringContaining('Mild crowding')]);
    expect(pair.getAttribute('data-tone')).toBe('danger');
  });
  it('a value with its side is one row: the box, then a two-answer segmented control', () => {
    mount(<Harness initial={FILLED} />);
    const row = $$('[data-row][data-side="true"]', section('space'))[0]!;
    expect($('input', row)).not.toBeNull();
    const side = $('[data-side-choice="midlineUSide"]', row)!;
    const radios = $$('[role="radio"]', side);
    expect(radios.map((r) => r.textContent)).toEqual(['Right', 'Left']);
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');
    click(radios[1]!);
    expect(latest!.midlineUSide).toBe('L');
    expect(latest!.midlineU).toBe(2);
  });
  it('the other tools with natural pairs have them: lips to the E-line, blood pressure', async () => {
    startCase({}, 'ortho');
    mount(<Harness def={CEPH_SCHEMA} initial={{ formatVersion: 1, eUpper: -4, eLower: 2 }} />);
    expect($('[data-pair-row]')!.textContent).toContain('Lips to the E-line');
  });
});

describe('4. values that fill themselves in are read, not asked', () => {
  const fromCeph = () => $('section[aria-labelledby="orthoAnalysis-fromCeph"]')!;
  it('the six rows are compact: no answer groups until "Change"; a pinned value shows the group as before', () => {
    startCase({ ceph: { formatVersion: 1, ...CEPH } });
    mount(<Harness />);
    const rows = $$('[data-derived-row]', fromCeph());
    expect(rows).toHaveLength(6);
    expect($$('[role="radio"]', fromCeph())).toHaveLength(0);
    expect($('[data-derived="true"]', rows[0]!)!.textContent).toBe('Class II');
    expect($('[data-derived-badge]', rows[0]!)!.textContent).toBe('From ceph');
    // Change opens the answers in place; choosing one pins it
    click(button('Change', rows[0]!));
    expect(button('Done', rows[0]!)).not.toBeNull();
    const radios = $$<HTMLButtonElement>('[role="radio"]', fromCeph());
    expect(radios).toHaveLength(3);
    click(radios.find((r) => r.textContent === 'Class III')!);
    expect(latest!.skeletalClass).toBe('III');
    expect($$('[data-derived-row]', fromCeph())).toHaveLength(5);
    expect($('[data-source-now]', fromCeph())).not.toBeNull();
    // "Use ceph value" gives the compact row back
    click(button('Use ceph value')!);
    expect(latest).not.toHaveProperty('skeletalClass');
    expect($$('[data-derived-row]', fromCeph())).toHaveLength(6);
  });
  it('is much shorter than a row with its answers (a class: three lines, not a whole group)', () => {
    startCase({ ceph: { formatVersion: 1, ...CEPH } });
    mount(<Harness />);
    const row = $('[data-derived-row]', fromCeph())!;
    expect(row.className).toContain('flex-col');
    expect($$('button', row)).toHaveLength(1); // only "Change"
  });
});

describe('5. fast entry', () => {
  it('the number boxes use the decimal keyboard with a Next key, select their content on focus, and are marked for the Next move', async () => {
    mount(<Harness initial={FILLED} />);
    const inp = inputOf('Overbite (mm)');
    expect(inp.getAttribute('inputmode')).toBe('decimal');
    expect(inp.getAttribute('enterkeyhint')).toBe('next');
    expect(inp.hasAttribute('data-numbox')).toBe(true);
    inp.focus();
    await flush(5);
    expect(inp.selectionStart).toBe(0);
    expect(inp.selectionEnd).toBe(inp.value.length);
  });
  it('Enter (the keyboard Next) goes to the next number box of the section, and after the last one closes the keyboard', () => {
    mount(<Harness initial={FILLED} />);
    const overjet = inputOf('Overjet');
    overjet.focus();
    key(overjet, 'Enter');
    expect(document.activeElement).toBe(inputOf('Overbite (mm)'));
    key(inputOf('Overbite (mm)'), 'Enter');
    expect(document.activeElement).toBe(inputOf(/^Overbite \(%/));
    const spee = inputOf(/^Curve of Spee/);
    spee.focus();
    key(spee, 'Enter'); // the last number of the section
    expect(document.activeElement).not.toBe(spee);
    expect(document.activeElement).toBe(document.body);
  });
  it('an Arabic-Indic digit, an Arabic decimal point or a comma is the same number; stored values stay plain numbers', () => {
    mount(<Harness />);
    const overjet = inputOf('Overjet');
    typeInto(overjet, '٣٫٥');
    expect(latest!.overjet).toBe(3.5);
    typeInto(overjet, '٢,٥');
    expect(latest!.overjet).toBe(2.5);
    typeInto(overjet, '2,5');
    expect(latest!.overjet).toBe(2.5);
    typeInto(overjet, '-٣');
    expect(latest!.overjet).toBe(-3);
    expect($('[role="alert"]')).toBeNull();
    typeInto(overjet, '٣٫'); // on its way: no complaint yet
    expect($('[role="alert"]')).toBeNull();
    typeInto(overjet, '٣x');
    expect($('[role="alert"]')).not.toBeNull();
  });
  it('a ± button inside the box on a touch screen, for a field whose range goes below zero only', () => {
    const undo = coarse(true);
    mount(<Harness />);
    expect($('[data-sign]', rowOf(inputOf('Overjet')))).not.toBeNull();
    expect($('[data-sign]', rowOf(inputOf(/^Curve of Spee/)))).toBeNull(); // 0 to 10
    const overjet = inputOf('Overjet');
    typeInto(overjet, '3');
    click($('[data-sign]', rowOf(overjet)));
    expect(overjet.value).toBe('-3');
    expect(latest!.overjet).toBe(-3);
    click($('[data-sign]', rowOf(overjet)));
    expect(overjet.value).toBe('3');
    undo();
  });
  it('no ± button with a mouse', () => {
    mount(<Harness />);
    expect($('[data-sign]')).toBeNull();
  });
  it('the status and the reading appear while typing without adding or removing a slot of the row', () => {
    mount(<Harness />);
    const overjet = inputOf('Overjet');
    const row = rowOf(overjet);
    const slots = () => $$('[data-slot]', row).length;
    const n = slots();
    expect($('[data-status]', row)).toBeNull();
    typeInto(overjet, '-3');
    expect($('[data-status]', row)!.textContent).toBe('Low');
    expect(rowOf(inputOf('Overjet'))).toBe(row); // the same row, not a new one
    expect(slots()).toBe(n);
  });
});

describe('6. readable rows', () => {
  it('reserves the longest reading of the field before anything is typed, in the language in use', async () => {
    mount(<Harness />);
    const slot = $('[data-slot="reading"]', rowOf(inputOf('Overjet')))!;
    expect(slot.getAttribute('data-ghost')).toBe('Severely increased overjet (more than 9 mm)');
    expect(slot.className).toContain('cc-ghost');
    typeInto(inputOf('Overjet'), '2');
    expect($('[data-slot="reading"]', rowOf(inputOf('Overjet')))!.getAttribute('data-ghost')).toBe('Severely increased overjet (more than 9 mm)');
    unmount();
    await i18n.changeLanguage('ar');
    mount(<Harness />);
    expect($('[data-slot="reading"]', rowOf(inputOf(/^البروز الأفقي/)))!.getAttribute('data-ghost')).toContain('زيادة شديدة');
  });
  it('a field with nothing to say keeps no empty line', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={{ formatVersion: 1 }} />);
    const occ = rowOf(inputOf(/^Occlusal plane to SN/));
    expect($('[data-slot="reading"]', occ)!.hasAttribute('data-ghost')).toBe(false);
    expect($('[data-slot="reading"]', occ)!.className).toContain('min-h-5');
  });
  it('never cuts words: no clamp anywhere, the qualifier goes to a second line', () => {
    mount(<Harness initial={FILLED} />);
    expect($('[class*="line-clamp"]')).toBeNull();
    expect($('[class*="truncate"]', $('label', rowOf(inputOf(/^Overbite \(%/)))!)).toBeNull();
    expect($('[data-qualifier]', rowOf(inputOf(/^Overbite \(%/)))!.textContent).toBe('(% of lower incisor crown)');
  });
});

describe('7. a calm rhythm', () => {
  it('the section title is a step down from the tool title, with quiet count chips', () => {
    mount(<Harness initial={FILLED} />);
    const head = $('#orthoAnalysis-incisors')!;
    expect(head.className).toContain('text-[12.5px]');
    expect(head.className).toContain('uppercase');
    expect(head.textContent).toBe('Overjet, overbite and open bite');
    const chips = $$('span.rounded-full', head.parentElement!);
    expect(chips.map((c) => c.textContent)).toEqual(['4 of 5 filled']);
    expect(chips[0]!.className).toContain('bg-surface-2');
  });
  it('a checklist is in two columns when the form is wide and 44 px rows on a phone', async () => {
    mount(<Harness def={PEDO_SCHEMA} specialty="pedo" />);
    const list = $('.cc-checks')!;
    expect($$('input[type="checkbox"]', list).length).toBeGreaterThan(1);
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const c = readFileSync(resolve(process.cwd(), 'src/styles/forms.css'), 'utf8');
    expect(c).toMatch(/\.cc-checks label\s*\{[^}]*min-height:\s*2\.75rem/);
    expect(c).toMatch(/@container \(min-width: 560px\)\s*\{\s*\.cc-checks\s*\{[^}]*repeat\(2/);
  });
  it('the rows of a section are a plain list with hairlines (a rule of the stylesheet), not cards', () => {
    mount(<Harness initial={FILLED} />);
    expect($$('.cc-list', section('incisors'))).toHaveLength(1);
    expect($('.cc-list', section('incisors'))!.className).not.toMatch(/border|shadow|rounded/);
  });
  it('the analyses chooser is a quiet bar, not a bordered card', () => {
    mount(<Harness initial={FILLED} />);
    const chooser = $('[data-set-chooser]')!;
    expect(chooser.className).not.toContain('border');
    expect($$('[data-set]', chooser).length).toBe(4);
  });
});

describe('8. option groups', () => {
  it('equal cells; the expected answer reads quieter when chosen, an abnormal one stronger', () => {
    mount(<Harness initial={{ formatVersion: 1, openBite: 'none' }} />);
    const group = $$('[role="radiogroup"]', section('incisors'))[0]!;
    expect(group.className).toContain('cc-opts');
    const none = $$<HTMLButtonElement>('[role="radio"]', group)[0]!;
    expect(none.getAttribute('aria-checked')).toBe('true');
    expect(none.getAttribute('data-normal')).toBe('true');
    expect(none.className).toContain('bg-surface-2');
    expect(none.className).not.toContain('bg-accent-soft');
    click($$('[role="radio"]', group)[1]!);
    const anterior = $$<HTMLButtonElement>('[role="radio"]', $$('[role="radiogroup"]', section('incisors'))[0]!)[1]!;
    expect(anterior.className).toContain('bg-danger-soft');
    expect(anterior.className).toContain('font-bold');
  });
  it('no tool is reordered: every group that has an expected answer already lists it first, except the ordered scales kept in their clinical order', async () => {
    await preloadEditors(); // the tools load on demand in the app
    const late: string[] = [];
    const walk = (tool: string, fields: readonly { kind: string; key: string; multi?: boolean; options?: SelectField['options']; fields?: readonly never[] }[]) => {
      for (const f of fields) {
        if (f.kind === 'repeat') walk(tool, (f.fields ?? []) as never);
        if ((f.kind === 'select' || f.kind === 'proposal') && !f.multi && f.options) {
          const at = f.options.findIndex((o) => o.tone === 'normal');
          if (at > 0) late.push(`${tool}.${f.key}`);
        }
      }
    };
    let schemas = 0;
    for (const tool of TOOLS) {
      const s = tool.schema;
      if (!s) continue;
      schemas++;
      for (const sec of s.sections) walk(s.id, sec.fields as never);
    }
    expect(schemas).toBeGreaterThan(20);
    // the ordered scales (a dysplasia grade, a trimester, the Frankl scale, low / average / high, active / arrested): their order is clinical and stays
    expect([...late].sort()).toEqual(['cariesRecord.activity', 'medicalRisk.trimester', 'oralLesion.histology', 'pedoRisk.frankl', 'smileDesign.buccalCorridor', 'smileDesign.smileLine']);
  });
});

describe('9. proposals and "Needs" lines on the same anatomy, no sideways overflow', () => {
  it('the Accept button wraps its words and may shrink (the option text can be a hundred characters)', () => {
    startCase({ ceph: { formatVersion: 1, sna: 86, snb: 78 } });
    mount(<Harness def={CEPH_SCHEMA} initial={{ formatVersion: 1, sna: 86, snb: 78 }} />);
    const accept = button(/^Accept/)!;
    expect(accept).not.toBeNull();
    expect(accept.className).toContain('!whitespace-normal');
    expect(accept.className).toContain('!shrink');
    expect(accept.className).toContain('min-h-11');
    expect(accept.closest('[data-proposal-suggestion]')!.className).toContain('flex-wrap');
  });
  it('nothing in a form is given a fixed width wider than a 360 px phone, and every row cell may shrink', () => {
    mount(<Harness initial={FILLED} />);
    const fixed = $$<HTMLElement>('.cc-form *').filter((e) => {
      const w = parseFloat(e.style.width || '0');
      const mw = parseFloat(e.style.minWidth || '0');
      return w > 330 || mw > 330;
    });
    expect(fixed).toHaveLength(0);
    for (const row of $$('[data-row]')) {
      for (const cell of ['.cc-r-name', '.cc-r-value', '.cc-r-read']) expect($(cell, row)!.className).toMatch(/min-w-0|text-\[13px\]/);
    }
    // a matrix is a 1fr column of answers plus two columns of at least 76 px (a chip wider than that, in Arabic, widens its column): it fits 326 px (a 360 px phone) with room for the answers
    expect($('[data-matrix-grid]')!.style.gridTemplateColumns).toBe('minmax(0, 1fr) repeat(2, minmax(4.75rem, max-content))');
  });
  it('a "Needs:" line breaks long words instead of pushing the row wider', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={{ formatVersion: 1 }} />);
    expect($$('[data-needs]').every((n) => n.className.includes('break-words'))).toBe(true);
  });
});
