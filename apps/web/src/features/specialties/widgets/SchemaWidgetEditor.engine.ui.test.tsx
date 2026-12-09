import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { ToastHost } from '@/ui/overlays';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { parseWidgetData, type WidgetData, type WidgetSchema } from './schema';
import { TOY_ENGINE } from './testSchema';
import { $, $$, button, click, mount, setupDom, typeInto, unmount } from './ui.testkit';

let latest: WidgetData | undefined;

function Harness({ def = TOY_ENGINE, initial }: { def?: WidgetSchema; initial?: unknown }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(def, v);
  return (
    <>
      <SchemaWidgetEditor def={def} value={v} onChange={setV} specialty="ortho" />
      <ToastHost />
    </>
  );
}

const input = (label: RegExp | string) => {
  const l = $$<HTMLLabelElement>('label').find((x) => (typeof label === 'string' ? x.textContent === label : label.test(x.textContent ?? '')));
  if (!l) throw new Error(`no label ${String(label)}`);
  return document.getElementById(l.htmlFor) as HTMLInputElement;
};
const hasField = (label: RegExp) => $$<HTMLLabelElement>('label').some((x) => label.test(x.textContent ?? ''));
const box = (inp: HTMLInputElement) => inp.closest('div.flex.flex-col') as HTMLElement;
const chip = (name: string) => $<HTMLButtonElement>(`[data-set-chooser] button[data-set="${name}"]`)!;

const startCase = (patch: { gender?: string; age?: string } = {}, widgets: Record<string, unknown> = {}) => {
  const c = blankCase(getSpecialty('ortho'));
  c.patient = { ...c.patient, ...patch };
  c.widgets = widgets;
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  return c;
};

beforeAll(async () => {
  setupDom();
  await openUserDb('engine-ui-test');
});
afterAll(() => deleteUserDb('engine-ui-test'));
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
});

describe('analysis set chooser', () => {
  it('shows the sets as toggle buttons, the default one on, and only its fields (plus the always-shown ones)', () => {
    mount(<Harness />);
    expect(chip('steiner').getAttribute('aria-pressed')).toBe('true');
    expect(chip('tweed').getAttribute('aria-pressed')).toBe('false');
    expect($('[data-set-chooser]')!.textContent).toContain('Analyses to use');
    expect(hasField(/^SNA/) && hasField(/^SNB/) && hasField(/^IMPA/) && hasField(/^Always shown/)).toBe(true);
    expect(hasField(/^FMA/)).toBe(false);
  });

  it('switching a set on shows its fields at once; a measurement shared by two sets is one field', () => {
    mount(<Harness />);
    click(chip('tweed'));
    expect(latest!._sets).toEqual(['steiner', 'tweed']);
    expect(hasField(/^FMA/)).toBe(true);
    expect($$<HTMLLabelElement>('label').filter((l) => /^IMPA/.test(l.textContent ?? ''))).toHaveLength(1);
  });

  it('switching a set off hides its fields but KEEPS their values, and they are back when it is switched on again', () => {
    mount(<Harness />);
    typeInto(input(/^SNA/), '85');
    expect(latest!.sna).toBe(85);
    click(chip('steiner'));
    expect(latest!._sets).toEqual([]);
    expect(hasField(/^SNA/)).toBe(false);
    expect(latest!.sna).toBe(85); // kept in the case
    click(chip('steiner'));
    expect(latest!._sets).toEqual(['steiner']);
    expect(input(/^SNA/).value).toBe('85');
  });

  it('a value of a set that is on a case from before the choice (no _sets stored) follows the default', () => {
    mount(<Harness initial={{ fma: 30, sna: 85 }} />);
    expect(hasField(/^FMA/)).toBe(false);
    expect(input(/^SNA/).value).toBe('85');
    expect(latest!._sets).toBeUndefined(); // nothing is written until the dentist chooses
  });
});

describe('norm by the patient’s sex and age', () => {
  const impaBox = () => box(input(/^IMPA/));

  it('shows the norm for the patient on the case, and says who it is for', () => {
    startCase({ gender: 'Male', age: '30' });
    mount(<Harness initial={{ impa: 97 }} />);
    expect(impaBox().textContent!.replace(/[⁦⁩]/g, '')).toContain('Norm 92 ± 5°');
    expect($('[data-norm-basis="matched"]', impaBox())!.textContent).toBe('Norm for male, 18+ years');
    expect($('[data-norm-basis="general"]', impaBox())).toBeNull();
    expect($('[data-status]', impaBox())!.getAttribute('data-status')).toBe('normal'); // 97 is inside 92 ± 5
  });

  it('another patient, another norm, another status', () => {
    startCase({ gender: 'Female', age: '30' });
    mount(<Harness initial={{ impa: 97 }} />);
    expect(impaBox().textContent!.replace(/[⁦⁩]/g, '')).toContain('Norm 88 ± 5°');
    expect($('[data-status]', impaBox())!.getAttribute('data-status')).toBe('high');
    expect(impaBox().textContent).toContain('Proclined lower incisors');
  });

  it('without a matching sex or age it uses the general norm and says so', () => {
    startCase({ gender: '', age: '' });
    mount(<Harness initial={{ impa: 97 }} />);
    expect(impaBox().textContent!.replace(/[⁦⁩]/g, '')).toContain('Norm 90 ± 5°');
    const hint = $('[data-norm-basis="general"]', impaBox())!;
    expect(hint.textContent).toBe('General norm');
    expect(hint.getAttribute('title')).toMatch(/no matching sex or age/);
  });

  it('with no case in the editor at all it still works (the general norm)', () => {
    useEditor.setState({ c: null });
    mount(<Harness />);
    expect($('[data-norm-basis="general"]', impaBox())).not.toBeNull();
  });
});

describe('a proposal: the app suggests, the dentist confirms', () => {
  const proposal = () => $('[data-proposal="grade"]')!;
  const grade = (name: string) => button(name, proposal())!;

  it('shows the suggestion with its reason, and stores nothing until the dentist acts', () => {
    mount(<Harness initial={{ boneLoss: 3, age: 5 }} />);
    expect($('[data-proposal-suggestion]', proposal())!.textContent).toContain('Suggested: Grade B, because bone loss / age = 0.6');
    expect(latest!.grade).toBeUndefined();
    expect($$<HTMLButtonElement>('[role="radio"]', proposal()).every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
  });

  it('accepts with one tap and remembers it was accepted', () => {
    mount(<Harness initial={{ boneLoss: 3, age: 5 }} />);
    click(button('Accept Grade B', proposal()));
    expect(latest!.grade).toEqual({ value: 'B', decision: 'accepted', suggested: 'B' });
    expect($('[data-decision="accepted"]', proposal())!.textContent).toContain('Accepted');
    expect(button('Accept Grade B', proposal())).toBeNull(); // nothing left to accept
    expect(grade('Grade B').getAttribute('aria-checked')).toBe('true');
  });

  it('lets the dentist pick another value, and remembers that the suggestion was overridden', () => {
    mount(<Harness initial={{ boneLoss: 3, age: 5 }} />);
    click(grade('Grade C'));
    expect(latest!.grade).toEqual({ value: 'C', decision: 'overridden', suggested: 'B' });
    expect($('[data-decision="overridden"]', proposal())!.textContent).toContain('You chose Grade C instead of the suggestion (Grade B)');
    // the suggestion is still offered; accepting it later replaces the override
    click(button('Accept Grade B', proposal()));
    expect(latest!.grade).toEqual({ value: 'B', decision: 'accepted', suggested: 'B' });
    // tapping the chosen value again clears the choice
    click(grade('Grade B'));
    expect(latest!.grade).toBeUndefined();
  });

  it('with no suggestion the dentist chooses by hand, and the app says what it needs', () => {
    mount(<Harness initial={{ boneLoss: 3 }} />);
    expect($('[data-proposal-suggestion]', proposal())).toBeNull();
    expect(proposal().textContent).toContain('To get a suggestion, add: Age at diagnosis');
    click(grade('Grade A'));
    expect(latest!.grade).toEqual({ value: 'A', decision: 'chosen' });
  });

  it('tells the dentist, in a visible notice, when the suggestion moved after they accepted (their value stays until they decide)', () => {
    mount(<Harness initial={{ boneLoss: 12, age: 10, grade: { value: 'B', decision: 'accepted', suggested: 'B' } }} />);
    const notice = $('[data-stale-proposal]', proposal())!;
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain('Out of date: you accepted Grade B');
    expect(notice.textContent).toContain('The app now suggests Grade C');
    expect(latest!.grade).toMatchObject({ value: 'B', decision: 'accepted' });
    expect($('[data-decision]', proposal())!.textContent).not.toContain('Accepted'); // no reassuring "Accepted" next to a contradiction
  });

  it('"Keep mine" keeps the value and stops the notice; "Use Grade C" takes the new suggestion', () => {
    mount(<Harness initial={{ boneLoss: 12, age: 10, grade: { value: 'B', decision: 'accepted', suggested: 'B' } }} />);
    click(button('Keep mine', proposal()));
    expect(latest!.grade).toEqual({ value: 'B', decision: 'overridden', suggested: 'C' });
    expect($('[data-stale-proposal]', proposal())).toBeNull();
    unmount();
    mount(<Harness initial={{ boneLoss: 12, age: 10, grade: { value: 'B', decision: 'accepted', suggested: 'B' } }} />);
    click(button('Use Grade C', proposal()));
    expect(latest!.grade).toEqual({ value: 'C', decision: 'accepted', suggested: 'C' });
    expect($('[data-stale-proposal]', proposal())).toBeNull();
  });

  it('no notice when the dentist chose another value on purpose, or the accepted one is still what is suggested', () => {
    mount(<Harness initial={{ boneLoss: 12, age: 10, grade: { value: 'B', decision: 'overridden', suggested: 'C' } }} />);
    expect($('[data-stale-proposal]', proposal())).toBeNull();
    unmount();
    mount(<Harness initial={{ boneLoss: 12, age: 10, grade: { value: 'C', decision: 'accepted', suggested: 'C' } }} />);
    expect($('[data-stale-proposal]', proposal())).toBeNull();
  });
});

describe('inputs from other tools: what is missing is said, nothing is guessed', () => {
  const complexity = () => box(input(/^Complexity points/));

  it('names the missing inputs', () => {
    mount(<Harness />);
    expect(complexity().textContent).toContain('Needs: ANB (cephalometric analysis), SN–MP (cephalometric analysis), Overjet (orthodontic analysis)');
    expect(input(/^Complexity points/).placeholder).toBe('');
  });

  it('once the other tools have the values, the result is worked out and shown as calculated', () => {
    startCase({}, { ceph: { sna: 86, snb: 79, snmp: 40 }, orthoAnalysis: { overjet: 5 } });
    mount(<Harness />);
    expect(complexity().textContent).not.toContain('Needs:');
    expect(input(/^Complexity points/).placeholder).toBe('8');
    expect(complexity().textContent).toContain('Complex');
  });

  it('one input still missing: only that one is named', () => {
    startCase({}, { ceph: { sna: 86, snb: 79, snmp: 40 } });
    mount(<Harness />);
    expect(complexity().textContent).toContain('Needs: Overjet (orthodontic analysis)');
  });

  it('a read-only value from the tooth chart (a DMFT count)', () => {
    mount(<Harness />);
    expect($('[data-readonly="dmft"]')!.textContent).toContain('Needs: Tooth chart');
    unmount();
    startCase({}, { teeth: { teeth: { '16': { status: ['caries'] }, '36': { status: ['restoration'] } } } });
    mount(<Harness />);
    expect($('[data-readonly="dmft"] output')!.textContent).toBe('2');
  });
});

describe('values kept but not used', () => {
  it('says what was kept and why, can remove it, and the field is usable again', () => {
    mount(<Harness initial={{ sna: 400, molar: 'IV', future: { a: 1 } }} />);
    const box_ = $('[data-flagged]')!;
    expect(box_.textContent).toContain('Kept but not used');
    expect($('[data-flagged-key="sna"]', box_)!.textContent).toContain('SNA: 400 is outside 50 to 110');
    expect($('[data-flagged-key="molar"]', box_)!.textContent).toMatch(/Molar: IV is not an option of this form/);
    expect(latest!._flagged).toEqual({ sna: 400, molar: 'IV' });
    click(button('Remove SNA', box_));
    expect(latest!._flagged).toEqual({ molar: 'IV' });
    expect(latest!.future).toEqual({ a: 1 }); // unknown keys are never touched
  });

  it('typing a valid value replaces the one that was kept for that field', () => {
    mount(<Harness initial={{ sna: 400 }} />);
    typeInto(input(/^SNA/), '84');
    expect(latest!.sna).toBe(84);
    expect(latest!._flagged).toBeUndefined();
    expect($('[data-flagged]')).toBeNull();
  });

  it('shows nothing when there is nothing to say', () => {
    mount(<Harness initial={{ sna: 84 }} />);
    expect($('[data-flagged]')).toBeNull();
  });
});

describe('in Arabic', () => {
  it('the set chooser, the norm hint and the proposal speak Arabic', async () => {
    await i18n.changeLanguage('ar');
    startCase({ gender: '', age: '' });
    mount(<Harness initial={{ boneLoss: 3, age: 5, impa: 97 }} />);
    expect($('[data-set-chooser]')!.textContent).toContain('التحاليل المستخدمة');
    expect($('[data-norm-basis="general"]')!.textContent).toBe('معدل عام');
    expect($('[data-proposal-suggestion]')!.textContent).toContain('المقترح: الدرجة B، لأن فقد العظم / العمر = 0.6');
  });
});
