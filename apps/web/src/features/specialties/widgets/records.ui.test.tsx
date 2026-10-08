import { useState } from 'react';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { ClinicalStep } from '@/features/cases/editor/ClinicalStep';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { SchemaWidgetEditor } from './SchemaWidgetEditor';
import { parseWidgetData, type WidgetData, type WidgetSchema } from './schema';
import { preloadEditors } from './editors';
import { CANALS_SCHEMA, IMPLANT_SCHEMA } from './schemas';
import { $, $$, button, click, flush, mount, setupDom, typeInto, unmount } from './ui.testkit';
import { setCycle } from '@/test/cycleSwitch';

let latest: WidgetData | undefined;

function Harness({ def, initial, specialty }: { def: WidgetSchema; initial?: unknown; specialty: string }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(def, v);
  return <SchemaWidgetEditor def={def} value={v} onChange={setV} specialty={specialty} />;
}

const cards = () => $$<HTMLElement>('article[data-group]').filter((a) => !a.parentElement?.closest('article[data-group]'));
const nested = (card: HTMLElement) => $$<HTMLElement>('article[data-group]', card);
const field = (within: HTMLElement, label: RegExp | string) => {
  const l = $$<HTMLLabelElement>('label', within).find((x) => (typeof label === 'string' ? x.textContent === label : label.test(x.textContent ?? '')));
  if (!l) throw new Error(`no label ${String(label)}`);
  return document.getElementById(l.htmlFor) as HTMLInputElement;
};
const chips = (within: HTMLElement, groupLabel: string) => {
  const g = $$<HTMLElement>('[role="radiogroup"],[role="group"]', within).find((x) => x.getAttribute('aria-labelledby') && document.getElementById(x.getAttribute('aria-labelledby')!)?.textContent === groupLabel);
  if (!g) throw new Error(`no chips ${groupLabel}`);
  return g;
};
const sites = () => (latest!.sites ?? []) as Record<string, unknown>[];
const teethList = () => (latest!.teeth ?? []) as Record<string, unknown>[];

const startCase = (specialty: string) => {
  const c = blankCase(getSpecialty(specialty));
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  return c;
};

beforeAll(async () => {
  setupDom();
  await openUserDb('records-ui-test');
  await preloadEditors();
}, 120_000); // cold-loading every form can take a while under load
afterAll(() => deleteUserDb('records-ui-test'));
beforeEach(async () => {
  setCycle(false); // the earlier ten-step editor and tap-to-add suggestions; the connected flow has its own tests (features/cases/cycle, Editor.cycle.ui.test.tsx)
  latest = undefined;
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
});
afterEach(async () => {
  setCycle(null);
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('implant site form', () => {
  beforeEach(() => startCase('implant'));

  it('adds a site, takes the measurements, and shows the margins as read-only lines with their flags', () => {
    mount(<Harness def={IMPLANT_SCHEMA} specialty="implant" />);
    expect(document.body.textContent).toContain('No implant sites yet.');
    click(button('Add Site'));
    const [card] = cards();
    typeInto(field(card, /^Bone width/), '5.9');
    typeInto(field(card, /^Planned implant diameter/), '4');
    expect(sites()[0]).toMatchObject({ boneWidth: 5.9, diameter: 4 });
    const margin = $('[data-readonly="boneEachSide"]', card)!;
    expect(margin.textContent).toContain('0.95 mm');
    expect(margin.textContent).toContain('Less than 1 mm of bone left on each side');
    expect($('input', margin)).toBeNull();
    expect($('[data-status="flag"]', margin)).toBeTruthy();
    // the width reading is flagged too, with its Misch division
    expect(card.textContent).toContain('Division B: narrow ridge');
    typeInto(field(card, /^Planned implant diameter/), '3.3');
    expect($('[data-readonly="boneEachSide"]', card)!.textContent).toContain('1.3 mm');
    expect(card.textContent).toContain('Narrow-diameter implant');
  });

  it('offers density, timing, loading, grafting and restoration as chips, and flags D4', () => {
    mount(<Harness def={IMPLANT_SCHEMA} initial={{ sites: [{ id: 'a' }] }} specialty="implant" />);
    const [card] = cards();
    click(button('D4: fine trabecular (soft)', chips(card, 'Bone density (Misch)')));
    expect(sites()[0].density).toBe('D4');
    expect($('[data-status="flag"]', chips(card, 'Bone density (Misch)').parentElement!)).toBeTruthy();
    click(button('Early (1 week to 2 months)', chips(card, 'Loading protocol (ITI)')));
    click(button('Sinus lift, lateral window', chips(card, 'Bone grafting')));
    click(button('Immediate (type 1)', chips(card, 'Placement timing (ITI)')));
    click(button('Single crown, screw-retained', chips(card, 'Planned restoration')));
    expect(sites()[0]).toMatchObject({ loading: 'early', grafting: 'sinusLateral', timing: 'immediate', restoration: 'screw' });
  });

  it('shows a flagged prompt for a nerve closer than 2 mm and a quiet one for a missing distance', () => {
    mount(<Harness def={IMPLANT_SCHEMA} initial={{ sites: [{ id: 'a', vitalStructure: 'ian' }] }} specialty="implant" />);
    const [card] = cards();
    expect($('[data-note="info"]', card)!.textContent).toBe('Distance to the nearest structure not recorded: confirm');
    typeInto(field(card, /^Distance from the planned apex/), '1.5');
    expect($('[data-note="info"]', card)).toBeNull();
    expect($('[data-note="flag"]', card)!.textContent).toContain('Less than 2 mm from the nerve canal');
    typeInto(field(card, /^Distance from the planned apex/), '2');
    expect($('[data-note]', card)).toBeNull();
  });

  it('suggests chips and adds one to the implant specialty’s own column (once, one undo step)', () => {
    mount(<Harness def={IMPLANT_SCHEMA} initial={{ sites: [{ id: 'a', boneWidth: 5, grafting: 'gbr', diameter: 3.3 }] }} specialty="implant" />);
    const strip = $('section[data-suggestions]')!;
    expect(strip.textContent).toContain('Problem list · Bone & soft tissue');
    expect(strip.textContent).toContain('Treatment plan · Bone augmentation');
    const chip = (text: string) => $$<HTMLButtonElement>('li > button:first-child', strip).find((b) => b.textContent!.includes(text))!;
    const past = useEditor.getState().past.length;
    click(chip('Insufficient bone width'));
    expect(useEditor.getState().past.length).toBe(past + 1);
    // implant problem columns: Edentulous site, Bone & soft tissue, Findings
    expect(useEditor.getState().c!.problem['1']).toEqual([{ text: 'Insufficient bone width', hl: false }]);
    click(chip('GBR / bone graft'));
    expect(useEditor.getState().c!.plan.find((r) => r.label === 'Bone augmentation')!.values).toEqual(['GBR / bone graft']);
    expect(chip('Insufficient bone width').getAttribute('aria-pressed')).toBe('true');
  });

  it('moves and removes sites and keeps the others’ numbers', () => {
    mount(<Harness def={IMPLANT_SCHEMA} initial={{ sites: [{ id: 'a', boneWidth: 7 }, { id: 'b', boneWidth: 8 }, { id: 'c', boneWidth: 9 }] }} specialty="implant" />);
    click(button('Move Site 3 up'));
    expect(sites().map((s) => s.id)).toEqual(['a', 'c', 'b']);
    click(button('Remove Site 1'));
    expect(sites().map((s) => s.id)).toEqual(['c', 'b']);
    expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual(['Site 1', 'Site 2']);
  });

  it('is in Arabic with the numbers still left-to-right', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness def={IMPLANT_SCHEMA} initial={{ sites: [{ id: 'a', tooth: ['36'], boneWidth: 5.9, diameter: 4 }] }} specialty="implant" />);
    expect(cards()[0].getAttribute('aria-label')).toBe('الموضع 1 — السن 36');
    expect(button('إضافة موضع')).toBeTruthy();
    for (const inp of $$<HTMLInputElement>('input[inputmode="decimal"]')) expect(inp.getAttribute('dir')).toBe('ltr');
    expect($('[data-readonly="boneEachSide"]')!.textContent).toContain('0.95 mm');
    expect(cards()[0].textContent).toContain('Division B');
    document.documentElement.dir = 'ltr';
  });
});

describe('root canal form', () => {
  beforeEach(() => startCase('endo'));
  const withTooth = (extra: Record<string, unknown> = {}) => ({ teeth: [{ id: 't1', tooth: ['16'], ...extra }] });

  it('offers the canal names of the tooth as quick buttons and adds the chosen one, nested inside the tooth', () => {
    mount(<Harness def={CANALS_SCHEMA} initial={withTooth()} specialty="endo" />);
    const [tooth] = cards();
    expect($$('button', tooth).filter((b) => /^Add (MB1|MB2|DB|P)$/.test(b.textContent ?? '')).map((b) => b.textContent)).toEqual(['Add MB1', 'Add MB2', 'Add DB', 'Add P']);
    click(button('Add MB1', tooth));
    click(button('Add DB', tooth));
    const canals = (teethList()[0].canals ?? []) as Record<string, unknown>[];
    expect(canals.map((c) => c.name)).toEqual(['MB1', 'DB']);
    // used names are no longer offered
    expect(button('Add MB1', tooth)).toBeNull();
    expect(button('Add MB2', tooth)).toBeTruthy();
    expect(nested(tooth).map((n) => n.getAttribute('aria-label'))).toEqual(['Canal MB1', 'Canal DB']);
  });

  it('a lower molar is offered different names, and an incisor just one', () => {
    mount(<Harness def={CANALS_SCHEMA} initial={{ teeth: [{ id: 'a', tooth: ['36'] }, { id: 'b', tooth: ['11'] }] }} specialty="endo" />);
    const [lower, incisor] = cards();
    expect($$('button', lower).filter((b) => /^Add (MB|ML|D|DB|DL)$/.test(b.textContent ?? '')).map((b) => b.textContent)).toEqual(['Add MB', 'Add ML', 'Add D', 'Add DB', 'Add DL']);
    expect($$('button', incisor).filter((b) => /^Add (Main|L)$/.test(b.textContent ?? '')).map((b) => b.textContent)).toEqual(['Add Main']);
  });

  it('asks about MB2 gently for an upper first molar, and stops asking once it is added', () => {
    mount(<Harness def={CANALS_SCHEMA} initial={withTooth()} specialty="endo" />);
    const [tooth] = cards();
    expect($('[data-note="info"]', tooth)!.textContent).toBe('No canals recorded for this tooth yet');
    click(button('Add MB1', tooth));
    const notes = () => $$('[data-note]', tooth).filter((n) => !nested(tooth).some((c) => c.contains(n))).map((n) => [n.getAttribute('data-note'), n.textContent]);
    expect(notes()).toEqual([['info', 'MB2 not recorded for an upper first molar: confirm'], ['info', 'Working length not recorded for MB1']]);
    click(button('Add MB2', tooth));
    expect(notes().map((n) => n[1])).toEqual(['Working length not recorded for MB1, MB2']);
    const [mb1] = nested(tooth);
    typeInto(field(mb1, /^Working length/), '20.5');
    expect(notes().map((n) => n[1])).toEqual(['Working length not recorded for MB2']);
    expect($$('[data-note="flag"]', tooth)).toHaveLength(0); // never an error
  });

  it('marks an unusual working length with a pill and “please re-check”, and refuses an impossible one', () => {
    mount(<Harness def={CANALS_SCHEMA} initial={withTooth({ canals: [{ id: 'c1', name: 'MB1' }] })} specialty="endo" />);
    const [mb1] = nested(cards()[0]);
    const wl = field(mb1, /^Working length/);
    typeInto(wl, '7');
    const box = wl.closest('div.flex.flex-col') as HTMLElement;
    expect($('[data-status]', box)!.textContent).toBe('Low');
    expect(box.textContent).toContain('Unusually short: please re-check the measurement');
    typeInto(wl, '21');
    expect($('[data-status]', box)!.textContent).toBe('Normal');
    typeInto(wl, '60');
    expect($('[role="alert"]', box)!.textContent).toBe('Enter a value between 5 and 35.');
    expect((teethList()[0].canals as Record<string, unknown>[])[0].wl).toBe(21);
  });

  it('records irrigants as several chips, the diagnosis as one, and suggests the endo plan chips', () => {
    mount(<Harness def={CANALS_SCHEMA} initial={withTooth({ canals: [{ id: 'c1', name: 'MB1', system: 'ProTaper Gold' }] })} specialty="endo" />);
    const [tooth] = cards();
    const [mb1] = nested(tooth);
    const irrigation = chips(mb1, 'Irrigation');
    click(button('NaOCl', irrigation));
    click(button('EDTA', irrigation));
    expect((teethList()[0].canals as Record<string, unknown>[])[0].irrigation).toEqual(['naocl', 'edta']);
    click(button('Pulp necrosis', chips(tooth, 'Pulpal diagnosis')));
    const strip = $('section[data-suggestions]')!;
    const texts = $$('li > button:first-child', strip).map((b) => b.textContent!);
    expect(texts.some((x) => x.includes('NaOCl + EDTA'))).toBe(true);
    expect(texts.some((x) => x.includes('Rotary NiTi'))).toBe(true);
    expect(texts.some((x) => x.includes('Pulp necrosis') && x.includes('Problem list · Pulpal diagnosis'))).toBe(true);
    const chip = $$<HTMLButtonElement>('li > button:first-child', strip).find((b) => b.textContent!.includes('Pulp necrosis'))!;
    click(chip);
    expect(useEditor.getState().c!.problem['0']).toEqual([{ text: 'Pulp necrosis', hl: false }]); // endo problem column 0 is the pulpal diagnosis
  });

  it('offers usual file systems, reference points and sealers while typing', () => {
    mount(<Harness def={CANALS_SCHEMA} initial={withTooth({ canals: [{ id: 'c1', name: 'MB1' }] })} specialty="endo" />);
    const [mb1] = nested(cards()[0]);
    for (const [label, first] of [['Technique / file system', 'ProTaper Gold'], ['Reference point', 'Incisal edge'], ['Sealer', 'AH Plus']] as const) {
      const input = field(mb1, label);
      expect($$('option', document.getElementById(input.getAttribute('list')!)!)[0].getAttribute('value')).toBe(first);
    }
  });

  it('keeps several teeth apart, removes a canal, and removes a tooth', () => {
    mount(<Harness def={CANALS_SCHEMA} initial={{ teeth: [{ id: 'a', tooth: ['16'], canals: [{ id: 'c1', name: 'MB1' }, { id: 'c2', name: 'DB' }] }, { id: 'b', tooth: ['26'] }] }} specialty="endo" />);
    expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual(['Tooth 16', 'Tooth 26']);
    click(button('Remove Canal MB1'));
    expect((teethList()[0].canals as Record<string, unknown>[]).map((c) => c.name)).toEqual(['DB']);
    click(button('Remove Tooth 26'));
    expect(teethList().map((t) => t.id)).toEqual(['a']);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness def={CANALS_SCHEMA} initial={withTooth({ canals: [{ id: 'c1', name: 'MB1', wl: 20 }] })} specialty="endo" />);
    expect(cards()[0].getAttribute('aria-label')).toBe('السن 16');
    expect(nested(cards()[0])[0].getAttribute('aria-label')).toBe('القناة MB1');
    expect(button('إضافة MB2')).toBeTruthy();
    expect(cards()[0].textContent).toContain('لم تُسجَّل القناة MB2 للرحى العلوية الأولى');
    document.documentElement.dir = 'ltr';
  });
});

describe('the Clinical step for the new records', () => {
  it('shows the gum chart for perio, with the tooth chart, and saves typed depths into the case through the editor (undo works)', async () => {
    startCase('perio');
    mount(<ClinicalStep />);
    expect($$('h3').map((h) => h.textContent)).toEqual(['Tooth chart', 'Gum chart', 'Medical risk']);
    const first = $<HTMLButtonElement>('[data-site="17.2"]')!;
    first.focus();
    act(() => {
      first.dispatchEvent(new KeyboardEvent('keydown', { key: '5', bubbles: true, cancelable: true }));
    });
    await flush();
    const stored = () => useEditor.getState().c!.widgets.perioChart as { teeth: Record<string, { pd: (number | null)[] }>; system?: string };
    expect(stored().teeth['17'].pd[2]).toBe(5);
    expect(stored().system).toBe('FDI');
    expect(useEditor.getState().save).toBe('saving');
    act(() => useEditor.getState().undo());
    expect(useEditor.getState().c!.widgets.perioChart).toBeUndefined();
  });

  it('shows the implant and root canal records for their specialties', () => {
    startCase('implant');
    mount(<ClinicalStep />);
    expect($$('h3').map((h) => h.textContent)).toEqual(['Tooth chart', 'Implant site', 'Medical risk', 'Implant esthetic risk and complexity', 'Implant surgery record']);
    unmount();
    startCase('endo');
    mount(<ClinicalStep />);
    expect($$('h3').map((h) => h.textContent)).toEqual(['Tooth chart', 'Root canals', 'Medical risk']);
  });
});
