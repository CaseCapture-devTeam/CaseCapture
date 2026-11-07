import { useState } from 'react';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { ToastHost } from '@/ui/overlays';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { both, parseWidgetData, type WidgetData, type WidgetSchema } from './schema';
import { CEPH_SCHEMA } from './tools/ceph.tool';
import { ORTHO_SCHEMA } from './schemas';
import { TOY, TOY_REPEAT } from './testSchema';
import { $, $$, blur, button, click, flush, mount, setupDom, typeInto, unmount } from './ui.testkit';
import { setCycle } from '@/test/cycleSwitch';

let latest: WidgetData | undefined;
let changes = 0;

function Harness({ def, initial, specialty = 'ortho' }: { def: WidgetSchema; initial?: unknown; specialty?: string }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(def, v);
  return (
    <SchemaWidgetEditor
      def={def}
      value={v}
      onChange={(n) => {
        changes++;
        setV(n);
      }}
      specialty={specialty}
    />
  );
}

const input = (label: RegExp | string) => {
  const l = $$<HTMLLabelElement>('label').find((x) => (typeof label === 'string' ? x.textContent === label : label.test(x.textContent ?? '')));
  if (!l) throw new Error(`no label ${String(label)}`);
  return document.getElementById(l.htmlFor) as HTMLInputElement;
};
const fieldBox = (inp: HTMLInputElement) => inp.closest('div.flex.flex-col') as HTMLElement;

const startCase = (specialty = 'ortho') => {
  const c = blankCase(getSpecialty(specialty));
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  return c;
};

beforeAll(async () => {
  setupDom();
  await openUserDb('schema-editor-test');
});
afterAll(() => deleteUserDb('schema-editor-test'));
beforeEach(async () => {
  setCycle(false); // the earlier ten-step editor and tap-to-add suggestions; the connected flow has its own tests (features/cases/cycle, Editor.cycle.ui.test.tsx)
  latest = undefined;
  changes = 0;
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
  startCase();
});
afterEach(async () => {
  setCycle(null);
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('numeric fields', () => {
  it('shows labelled decimal inputs with their unit, the norm as helper text, and no status until there is a value', () => {
    mount(<Harness def={CEPH_SCHEMA} />);
    const sna = input(/^SNA/);
    expect(sna.inputMode).toBe('decimal');
    expect(sna.getAttribute('dir')).toBe('ltr');
    expect(sna.value).toBe('');
    expect(fieldBox(sna).textContent).toContain('°');
    expect(fieldBox(sna).textContent!.replace(/[⁦⁩]/g, '')).toContain('Norm 82 ± 2°'); // numbers are isolated (LRI/PDI) so Arabic text cannot reorder them
    expect($('[data-status]', fieldBox(sna))).toBeNull();
    expect($$('h4').map((h) => h.textContent)).toEqual(expect.arrayContaining(['Skeletal (antero-posterior)', 'Vertical', 'Dental', 'Soft tissue']));
  });

  it('shows a live status pill with an icon and word, and the wording of the reading', () => {
    mount(<Harness def={CEPH_SCHEMA} />);
    const sna = input(/^SNA/);
    typeInto(sna, '85');
    expect(latest!.sna).toBe(85);
    const pill = $('[data-status]', fieldBox(sna))!;
    expect(pill.getAttribute('data-status')).toBe('high');
    expect(pill.textContent).toBe('High');
    expect($('svg', pill)).toBeTruthy(); // an arrow, so colour is never the only cue
    expect(fieldBox(sna).textContent).toContain('Protrusive maxilla');
    typeInto(sna, '78');
    expect($('[data-status]', fieldBox(sna))!.getAttribute('data-status')).toBe('low');
    typeInto(sna, '82');
    expect($('[data-status]', fieldBox(sna))!.textContent).toBe('Normal');
    // beyond two SD is drawn with the danger tone, one step off with the warning tone
    typeInto(sna, '90');
    expect($('[data-status]', fieldBox(sna))!.className).toContain('bg-danger-soft');
    typeInto(sna, '84.5');
    expect($('[data-status]', fieldBox(sna))!.className).toContain('bg-warn-soft');
  });

  it('says High or Low even when a rule flags the number, and plain Flag when there is no norm', () => {
    mount(<Harness def={ORTHO_SCHEMA} />);
    const oj = input(/^Overjet/);
    typeInto(oj, '7');
    const pill = $('[data-status]', fieldBox(oj))!;
    expect(pill.getAttribute('data-status')).toBe('flag');
    expect(pill.textContent).toBe('High');
    expect(pill.className).toContain('bg-danger-soft');
    typeInto(oj, '-1');
    expect($('[data-status]', fieldBox(oj))!.textContent).toBe('Low');
    typeInto(input(/^Upper arch/), '9');
    expect($('[data-status]', fieldBox(input(/^Upper arch/)))!.textContent).toBe('Flag');
  });

  it('works ANB out while it is empty, labels it Calculated, and lets the dentist overwrite it', () => {
    mount(<Harness def={CEPH_SCHEMA} />);
    typeInto(input(/^SNA/), '86');
    typeInto(input(/^SNB/), '80');
    const anb = input(/^ANB/);
    expect(anb.value).toBe(''); // nothing typed: nothing stored…
    expect(anb.placeholder).toBe('6'); // …the calculated value is the placeholder
    expect(latest!.anb).toBeUndefined();
    expect(fieldBox(anb).textContent).toContain('Calculated');
    expect(fieldBox(anb).textContent).toContain('Skeletal Class II');
    expect($('[data-headline]')!.textContent).toContain('Skeletal Class II');
    typeInto(anb, '1');
    expect(latest!.anb).toBe(1);
    expect(fieldBox(anb).textContent).not.toContain('Calculated');
    expect(fieldBox(anb).textContent).toContain('Skeletal Class I');
  });

  it('refuses a value outside the possible range without storing it, and says why', () => {
    mount(<Harness def={CEPH_SCHEMA} />);
    const sna = input(/^SNA/);
    typeInto(sna, '85');
    typeInto(sna, '400');
    expect(latest!.sna).toBe(85); // still the last good value
    expect($('[role="alert"]', fieldBox(sna))!.textContent).toBe('Enter a value between 55 and 110.');
    expect(sna.getAttribute('aria-invalid')).toBe('true');
    blur(sna);
    expect(sna.value).toBe('85'); // leaving the field puts the stored value back
    expect($('[role="alert"]', fieldBox(sna))).toBeNull();
  });

  it('accepts a comma or Arabic digits, and does not complain while a number is half typed', () => {
    mount(<Harness def={CEPH_SCHEMA} />);
    const sna = input(/^SNA/);
    typeInto(sna, '83,5');
    expect(latest!.sna).toBe(83.5);
    typeInto(sna, '-');
    expect($('[role="alert"]', fieldBox(sna))).toBeNull();
    typeInto(sna, '٨٤');
    expect(latest!.sna).toBe(84);
    typeInto(sna, 'abc');
    expect($('[role="alert"]', fieldBox(sna))).toBeTruthy();
  });

  it('removes the value when the field is emptied', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={{ sna: 85 }} />);
    const sna = input(/^SNA/);
    expect(sna.value).toBe('85');
    typeInto(sna, '');
    expect('sna' in latest!).toBe(false);
    expect($('[data-status]', fieldBox(sna))).toBeNull();
  });

  it('counts what is filled and what is outside the norm in each section', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={{ sna: 90, snb: 80 }} />);
    const head = $('#ceph-skeletal')!.parentElement!;
    expect(head.textContent).toContain('3 of 5 filled'); // ANB is calculated, so it counts
    expect(head.textContent).toContain('2 outside the norm'); // SNA and the calculated ANB
    typeInto(input(/^SNA/), '82');
    expect($('#ceph-skeletal')!.parentElement!.textContent).toContain('3 of 5'); // still three
  });
});

describe('selects, scores and text', () => {
  it('picks one option from chips and flags a Class II molar', () => {
    mount(<Harness def={ORTHO_SCHEMA} />);
    // (the first group is “From the cephalogram”: its skeletal class fills itself; the molar relationship is the first of the bite)
    const group = $$('[role="radiogroup"][aria-labelledby]').find((g) => document.getElementById(g.getAttribute('aria-labelledby')!)?.textContent === 'Molar relationship — right')!;
    expect(group).toBeTruthy();
    click(button('Class II', group));
    expect(latest!.molarR).toBe('II');
    expect(button('Class II', group)!.getAttribute('aria-checked')).toBe('true');
    expect($('[data-status]', group.parentElement!)!.getAttribute('data-status')).toBe('flag');
    click(button('Class I', group));
    expect(latest!.molarR).toBe('I');
    click(button('Class I', group)); // a second tap clears
    expect('molarR' in latest!).toBe(false);
  });

  it('picks several habits', () => {
    mount(<Harness def={ORTHO_SCHEMA} />);
    const group = $$('[role="group"][aria-labelledby]').find((g) => document.getElementById(g.getAttribute('aria-labelledby')!)?.textContent === 'Oral habits')!;
    click(button('Digit sucking', group));
    click(button('Bruxism', group));
    expect(latest!.habits).toEqual(['digit', 'bruxism']);
    click(button('Digit sucking', group));
    expect(latest!.habits).toEqual(['bruxism']);
    click(button('Bruxism', group));
    expect('habits' in latest!).toBe(false);
  });

  it('adds up a score, shows its band, and edits short text', () => {
    mount(<Harness def={TOY} />);
    const fs = $('fieldset')!;
    expect(fs.textContent).toContain('Risk');
    click($$('input[type="checkbox"]', fs)[0]);
    expect(latest!.risk).toEqual({ snore: true });
    expect(fs.textContent).toContain('Low risk');
    click($$('input[type="checkbox"]', fs)[2]); // weight 2
    expect(fs.textContent).toContain('High risk');
    typeInto(input('Note'), 'hello');
    expect(latest!.note).toBe('hello');
    expect(input('Note').maxLength).toBe(10);
  });
});

describe('teeth field', () => {
  it('chooses teeth in the picker and reads them (crossbite)', async () => {
    mount(<Harness def={ORTHO_SCHEMA} />);
    click(button('Choose teeth'));
    await flush();
    const dlg = $('[role="dialog"]')!;
    expect(dlg).toBeTruthy();
    click($('[data-fdi="16"]', dlg));
    click($('[data-fdi="26"]', dlg));
    expect($('[data-fdi="16"]', dlg)!.getAttribute('aria-pressed')).toBe('true');
    click(button('Use 2 teeth', dlg));
    await flush(600); // the sheet slides away before it is removed
    expect(latest!.crossbite).toEqual(['16', '26']);
    expect($('[role="dialog"]')).toBeNull();
    expect(document.body.textContent).toContain('Bilateral posterior crossbite');
    expect(button('Change teeth')).toBeTruthy();
  });

  it('draws the mouth from above: a tap toggles a tooth (no pop-up), a quarter button picks eight teeth', async () => {
    mount(<Harness def={ORTHO_SCHEMA} />);
    click(button('Choose teeth'));
    await flush();
    const dlg = $('[role="dialog"]')!;
    expect($$('[data-mouth-chart]', dlg)).toHaveLength(1);
    click($('[data-fdi="16"]', dlg));
    click($('[data-fdi="16"]', dlg));
    expect($('[data-fdi="16"]', dlg)!.getAttribute('aria-pressed')).toBe('false');
    expect($('[data-tooth-popup]')).toBeNull();
    click($('[data-quadrant="LL"]', dlg));
    expect($$('[data-fdi][aria-pressed="true"]', dlg).map((g) => g.dataset.fdi)).toEqual(['31', '32', '33', '34', '35', '36', '37', '38']);
    expect(button(/^Use 8 teeth$/, dlg)).toBeTruthy();
  });

  it('a field for one tooth takes the tap only: it replaces the choice, and has no quarter buttons', async () => {
    const ONE: WidgetSchema = {
      id: 'one',
      version: 1,
      title: both('One', 'واحد'),
      slideTitle: both('One', 'واحد'),
      sections: [{ id: 'a', title: both('A', 'أ'), fields: [{ kind: 'toothPicker', key: 'tooth', label: both('Tooth', 'السن') }] }],
    };
    mount(<Harness def={ONE} />);
    click(button('Choose teeth'));
    await flush();
    const dlg = $('[role="dialog"]')!;
    expect($$('[data-quadrant]', dlg)).toHaveLength(0);
    click($('[data-fdi="16"]', dlg));
    click($('[data-fdi="26"]', dlg));
    expect($$('[data-fdi][aria-pressed="true"]', dlg).map((g) => g.dataset.fdi)).toEqual(['26']);
    click(button('Use 1 tooth', dlg));
    await flush(600);
    expect(latest!.tooth).toEqual(['26']);
  });

  it('cancelling leaves the teeth as they were', async () => {
    mount(<Harness def={ORTHO_SCHEMA} initial={{ crossbite: ['11'] }} />);
    click(button('Change teeth'));
    await flush();
    click($('[data-fdi="16"]', $('[role="dialog"]')!));
    click(button('Cancel', $('[role="dialog"]')!));
    await flush(600);
    expect(latest!.crossbite).toEqual(['11']);
  });
});

describe('suggested for this case', () => {
  const ceph = { sna: 86, snb: 79 }; // ANB 7: Class II

  const chip = (text: string) => $$<HTMLButtonElement>('section[data-suggestions] li > button:first-child').find((b) => b.textContent!.includes(text))!;

  it('two tool cards on the page never share an element id (each strip names its own title)', () => {
    mount(
      <div>
        <Harness def={CEPH_SCHEMA} initial={ceph} />
        <Harness def={ORTHO_SCHEMA} initial={{ overjet: 8, overbite: 6, molarR: 'II' }} />
      </div>,
    );
    const strips = $$('section[data-suggestions]');
    expect(strips.length).toBe(2);
    const titles = strips.map((s) => s.getAttribute('aria-labelledby')!);
    expect(new Set(titles).size).toBe(2);
    for (const id of titles) expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
    const ids = $$('[id]').map((el) => el.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i), 'duplicate ids on the page').toEqual([]);
  });

  it('shows chips with where they would go, and adds nothing by itself', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={ceph} />);
    const strip = $('section[data-suggestions]')!;
    expect(strip.textContent).toContain('Suggested for this case');
    expect(strip.textContent).toContain('Class II skeletal');
    expect(strip.textContent).toContain('Problem list · Skeletal');
    expect(strip.textContent).toContain('Key findings');
    expect(useEditor.getState().c!.problem).toEqual({});
    expect(useEditor.getState().c!.findings).toEqual([]);
  });

  it('adds a chip to the right problem column once, then shows it as added', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={ceph} />);
    click(chip('Class II skeletal'));
    const c = useEditor.getState().c!;
    // ortho problem columns: Pathology, Skeletal, Dental, Soft tissue → "Skeletal" is column 1
    expect(c.problem['1']).toEqual([{ text: 'Class II skeletal', hl: false }]);
    expect(chip('Class II skeletal').getAttribute('aria-pressed')).toBe('true');
    expect(chip('Class II skeletal').disabled).toBe(false);
    expect(chip('Class II skeletal').textContent).toContain('Added');
    expect(useEditor.getState().c!.problem['1']).toHaveLength(1);
  });

  it('takes an added chip out again when it is tapped, with a "Removed · Undo" toast that brings it back', () => {
    mount(
      <>
        <Harness def={CEPH_SCHEMA} initial={ceph} />
        <ToastHost />
      </>,
    );
    click(chip('Class II skeletal'));
    expect(chip('Class II skeletal').getAttribute('aria-label')).toBe('Remove “Class II skeletal” from Problem list · Skeletal');
    const past = useEditor.getState().past.length;
    click(chip('Class II skeletal'));
    expect(useEditor.getState().c!.problem['1']).toEqual([]);
    expect(useEditor.getState().past.length).toBe(past + 1); // one undo step
    expect(chip('Class II skeletal').getAttribute('aria-pressed')).toBe('false');
    expect(chip('Class II skeletal').getAttribute('aria-label')).toContain('Add “Class II skeletal”');
    expect(document.body.textContent).toContain('Removed “Class II skeletal” from Problem list · Skeletal');
    click(button('Undo'));
    expect(useEditor.getState().c!.problem['1']).toEqual([{ text: 'Class II skeletal', hl: false }]);
    expect(chip('Class II skeletal').getAttribute('aria-pressed')).toBe('true');
  });

  it('removes a key finding the same way, and a chip typed by hand too (the match ignores case)', () => {
    mount(<Harness def={ORTHO_SCHEMA} initial={{ overjet: 7 }} />);
    click(chip('Increased OJ'));
    expect(useEditor.getState().c!.findings).toHaveLength(1);
    click(chip('Increased OJ'));
    expect(useEditor.getState().c!.findings).toEqual([]);
  });

  it('adds a finding, flagged when the rule says so', () => {
    mount(<Harness def={ORTHO_SCHEMA} initial={{ overjet: 7 }} />);
    click(chip('Increased OJ'));
    expect(useEditor.getState().c!.findings).toEqual([{ text: 'Increased OJ', flag: true }]);
  });

  it('adds a plan chip to the matching plan row', () => {
    // No built-in ortho reading proposes an extraction any more (that is the dentist's decision), so a small schema supplies the plan chip.
    const PLAN_SCHEMA: WidgetSchema = {
      id: 'planToy',
      version: 1,
      title: both('Plan toy', 'خطة'),
      slideTitle: both('Plan toy', 'خطة'),
      sections: [{ id: 'a', title: both('A', 'أ'), fields: [{ kind: 'number', key: 'x', label: both('X', 'س'), min: 0, max: 20, bands: [{ when: { gte: 8 }, label: both('Big', 'كبير'), suggest: [{ target: 'plan', hint: 'Extractions', text: 'Therapeutic extraction' }] }] }] }],
    };
    mount(<Harness def={PLAN_SCHEMA} initial={{ x: 9 }} />);
    click(chip('Therapeutic extraction'));
    const row = useEditor.getState().c!.plan.find((r) => r.label === 'Extractions')!;
    expect(row.values).toEqual(['Therapeutic extraction']);
  });

  it('is one undo step, and the chip comes back after the undo', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={ceph} />);
    const past = useEditor.getState().past.length;
    click(chip('Class II skeletal'));
    expect(useEditor.getState().past.length).toBe(past + 1);
    act(() => useEditor.getState().undo());
    expect(useEditor.getState().c!.problem['1'] ?? []).toEqual([]);
    expect(chip('Class II skeletal').disabled).toBe(false);
  });

  it('knows a chip the case already has (typed by hand) and does not duplicate it', () => {
    const c = startCase();
    c.problem['1'] = [{ text: 'class ii skeletal', hl: true }];
    useEditor.setState({ c: structuredClone(c) });
    mount(<Harness def={CEPH_SCHEMA} initial={ceph} />);
    expect(chip('Class II skeletal').getAttribute('aria-pressed')).toBe('true');
    expect(chip('Class II skeletal').textContent).toContain('Added');
    click(chip('Class II skeletal')); // a chip typed by hand is taken out as well
    expect(useEditor.getState().c!.problem['1']).toEqual([]);
  });

  it('can be dismissed, kept with the widget data, and brought back', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={ceph} />);
    const dismiss = $$<HTMLButtonElement>('button').find((b) => b.getAttribute('aria-label') === 'Dismiss suggestion “Maxillary prognathism”')!;
    click(dismiss);
    expect(latest!._dismissed).toEqual(['problem|skeletal|maxillary prognathism']);
    expect($('section[data-suggestions]')!.textContent).not.toContain('Maxillary prognathism');
    click(button('Show 1 dismissed'));
    expect($('section[data-suggestions]')!.textContent).toContain('Maxillary prognathism');
    click(chip('Maxillary prognathism')); // tapping a dismissed chip restores it instead of adding it
    expect(latest!._dismissed).toEqual([]);
    expect(useEditor.getState().c!.problem['1']).toBeUndefined();
  });

  it('offers nothing for a specialty that has no matching column or row', () => {
    startCase('endo');
    mount(<Harness def={CEPH_SCHEMA} initial={{ sna: 86, snb: 79 }} specialty="endo" />);
    // findings still have a place (every specialty has key findings), problem chips do not
    const strip = $('section[data-suggestions]')!;
    expect(strip.textContent).toContain('Class II');
    expect(strip.textContent).not.toContain('Class II skeletal');
  });

  it('is not shown without any reading', () => {
    mount(<Harness def={CEPH_SCHEMA} />);
    expect($('section[data-suggestions]')).toBeNull();
  });
});

describe('edits go through onChange (so they are part of undo and autosave)', () => {
  it('calls onChange for every edit and never mutates what it was given', () => {
    const initial = Object.freeze({ formatVersion: 1, sna: 85 });
    mount(<Harness def={CEPH_SCHEMA} initial={initial} />);
    typeInto(input(/^SNB/), '80');
    expect(changes).toBe(1);
    expect(latest).toMatchObject({ formatVersion: 1, sna: 85, snb: 80 });
    expect(initial).toEqual({ formatVersion: 1, sna: 85 });
  });

  it('keeps keys it does not know', () => {
    mount(<Harness def={CEPH_SCHEMA} initial={{ future: 'x', sna: 85 }} />);
    typeInto(input(/^SNB/), '80');
    expect(latest!.future).toBe('x');
  });
});

describe('repeat: groups of fields', () => {
  const groupEls = () => $$<HTMLElement>('article[data-group]').filter((a) => !a.parentElement?.closest('article[data-group]'));
  const labelled = (el: HTMLElement, label: RegExp | string) => {
    const l = $$<HTMLLabelElement>('label', el).find((x) => (typeof label === 'string' ? x.textContent === label : label.test(x.textContent ?? '')));
    if (!l) throw new Error(`no label ${String(label)}`);
    return document.getElementById(l.htmlFor) as HTMLInputElement;
  };
  const sites = () => (latest!.sites ?? []) as Record<string, unknown>[];
  const initial = { sites: [{ id: 'a', tooth: ['36'], width: 7, diameter: 4.1 }, { id: 'b', width: 5, diameter: 4 }] };

  it('shows one card per group with its own heading, fields, read-only calculation and prompts', () => {
    mount(<Harness def={TOY_REPEAT} initial={{ sites: [...initial.sites, { id: 'c', diameter: 4 }] }} />);
    const cards = groupEls();
    expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual(['Site 1 — 36', 'Site 2', 'Site 3']);
    expect(labelled(cards[0], 'Bone width').value).toBe('7');
    expect(labelled(cards[1], 'Bone width').value).toBe('5');
    // the margin is worked out, shown as text, and has no input to type into
    const margin = $('[data-readonly="margin"]', cards[1])!;
    expect(margin.textContent).toContain('0.5 mm');
    expect(margin.textContent).toContain('Under 1 mm');
    expect($('input', margin)).toBeNull();
    expect($('[data-readonly="margin"]', cards[2])!.textContent).toContain('Fill in the measurements above');
    // a prompt is shown quietly in its own group
    expect($('[data-note="info"]', cards[2])!.textContent).toBe('Width not recorded: confirm');
    expect($('[data-note]', cards[0])).toBeNull();
  });

  it('typing in one group changes that group only, and the calculation follows', () => {
    mount(<Harness def={TOY_REPEAT} initial={initial} />);
    typeInto(labelled(groupEls()[1], 'Bone width'), '9');
    expect(sites().map((g) => g.width)).toEqual([7, 9]);
    expect($('[data-readonly="margin"]', groupEls()[1])!.textContent).toContain('2.5 mm');
    typeInto(labelled(groupEls()[0], 'Diameter'), '');
    expect('diameter' in sites()[0]).toBe(false);
    expect(sites()[1].diameter).toBe(4);
  });

  it('adds a group with a new id, and adds a quick choice with its values', () => {
    mount(<Harness def={TOY_REPEAT} initial={{ plan: 'molar' }} />);
    expect(document.body.textContent).toContain('No sites yet.');
    click(button('Add Site'));
    expect(sites()).toHaveLength(1);
    expect(sites()[0].id).toMatch(/^\w+$/);
    click(button('Add Molar'));
    expect(sites()).toHaveLength(2);
    expect(sites()[1].tooth).toEqual(['16']);
    expect(sites()[0].id).not.toBe(sites()[1].id);
    expect(groupEls().map((c) => c.getAttribute('aria-label'))).toEqual(['Site 1', 'Site 2 — 16']);
    // an empty group is kept (so it can be filled), but it is not "data"
    expect(button('Add Site')!.disabled).toBe(false);
  });

  it('offers quick choices that depend on the parent, nested one level down', () => {
    mount(<Harness def={TOY_REPEAT} initial={{ sites: [{ id: 'a', tooth: ['16'] }, { id: 'b', tooth: ['36'] }] }} />);
    const [a, b] = groupEls();
    expect(button('Add MB1', a)).toBeTruthy();
    expect(button('Add MB1', b)).toBeNull(); // nothing preset for this tooth
    click(button('Add MB2', a));
    const canals = (sites()[0].canals ?? []) as Record<string, unknown>[];
    expect(canals.map((c) => c.name)).toEqual(['MB2']);
    expect(sites()[1].canals).toBeUndefined();
    const nested = $$<HTMLElement>('article[data-group]', groupEls()[0]);
    expect(nested.map((n) => n.getAttribute('aria-label'))).toEqual(['Canal MB2']);
    typeInto(labelled(nested[0], 'Working length'), '22');
    expect((sites()[0].canals as Record<string, unknown>[])[0].wl).toBe(22);
  });

  it('stops adding at the maximum and says so', () => {
    mount(<Harness def={TOY_REPEAT} initial={{ sites: [1, 2, 3, 4].map((n) => ({ id: `s${n}`, width: 7 })) }} />);
    expect(button('Add Site')!.disabled).toBe(true);
    expect(document.body.textContent).toContain('Up to 4 are kept.');
  });

  it('moves a group up or down; ids stay with their values and the end buttons are disabled', () => {
    mount(<Harness def={TOY_REPEAT} initial={initial} />);
    expect(button('Move Site 1 — 36 up')!.disabled).toBe(true);
    expect(button('Move Site 2 down')!.disabled).toBe(true);
    click(button('Move Site 2 up'));
    expect(sites().map((g) => [g.id, g.width])).toEqual([['b', 5], ['a', 7]]);
    expect(groupEls().map((c) => c.getAttribute('aria-label'))).toEqual(['Site 1', 'Site 2 — 36']);
    click(button('Move Site 1 down'));
    expect(sites().map((g) => g.id)).toEqual(['a', 'b']);
  });

  it('removes a group and offers Undo, which puts it back', () => {
    mount(
      <>
        <Harness def={TOY_REPEAT} initial={initial} />
        <ToastHost />
      </>,
    );
    click(button('Remove Site 1 — 36'));
    expect(sites().map((g) => g.id)).toEqual(['b']);
    expect(document.body.textContent).toContain('Removed Site 1 — 36');
    click($$<HTMLButtonElement>('button').filter((b) => b.textContent === 'Undo').at(-1)!);
    expect(sites().map((g) => g.id)).toEqual(['a', 'b']);
    click(button('Remove Site 1 — 36'));
    click(button('Remove Site 1'));
    expect('sites' in latest!).toBe(false); // the last group takes the key with it
    expect(document.body.textContent).toContain('No sites yet.');
  });

  it('offers usual entries while typing in a text field', () => {
    mount(<Harness def={TOY_REPEAT} initial={{ sites: [{ id: 'a', tooth: ['16'], canals: [{ id: 'c', name: 'MB1' }] }] }} />);
    const name = labelled($$<HTMLElement>('article[data-group]', groupEls()[0])[0], 'Name');
    const list = document.getElementById(name.getAttribute('list')!)!;
    expect($$('option', list).map((o) => o.getAttribute('value'))).toEqual(['MB1', 'MB2']);
  });

  it('is in Arabic, with number inputs still left-to-right', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness def={TOY_REPEAT} initial={initial} />);
    expect(groupEls().map((c) => c.getAttribute('aria-label'))).toEqual(['موضع 1', 'موضع 2']);
    expect(button('إضافة موضع')).toBeTruthy();
    expect(button('نقل موضع 2 للأعلى')).toBeTruthy();
    for (const inp of $$<HTMLInputElement>('input[inputmode="decimal"]')) expect(inp.getAttribute('dir')).toBe('ltr');
    document.documentElement.dir = 'ltr';
  });
});

describe('Arabic and RTL', () => {
  it('speaks Arabic, keeps every number input left-to-right, and keeps the clinical terms in English', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness def={CEPH_SCHEMA} initial={{ sna: 86, snb: 79 }} />);
    expect($$('h4').map((h) => h.textContent)).toContain('الهيكل (أمامي–خلفي)');
    for (const inp of $$<HTMLInputElement>('input')) {
      expect(inp.getAttribute('dir')).toBe('ltr');
      expect(inp.inputMode).toBe('decimal');
      expect(inp.parentElement!.getAttribute('dir')).toBe('ltr'); // the unit stays on the right of the number
    }
    expect(document.body.textContent).toContain('علاقة هيكلية Class II');
    expect(document.body.textContent).toContain('مقترحات لهذه الحالة');
    expect(document.body.textContent).toContain('المعدل ' + String.fromCharCode(0x2066) + '82 ± 2°' + String.fromCharCode(0x2069));
    expect($('[data-status]')!.textContent).toBe('مرتفع');
    document.documentElement.dir = 'ltr';
  });
});
