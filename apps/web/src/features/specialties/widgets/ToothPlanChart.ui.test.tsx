import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { justifyKey } from '@/domain/types';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { ToastHost } from '@/ui/overlays';
import { ToothPlanChart } from './ToothPlanChart';
import { parseToothPlan, type ToothPlanData } from './teeth/planModel';
import { $, $$, button, click, flush, key, mount, setupDom, typeInto, unmount } from './ui.testkit';

/** The chart reads and writes the open case, exactly as the Treatment plan step hosts it. */
function Host({ specialty }: { specialty: string }) {
  const value = useEditor((s) => s.c?.widgets?.teethPlan);
  return (
    <>
      <ToothPlanChart value={value} onChange={() => undefined} specialty={specialty} />
      <ToastHost />
    </>
  );
}

const start = (specialty = 'ortho', over: (c: ReturnType<typeof blankCase>) => void = () => undefined) => {
  const c = blankCase(getSpecialty(specialty));
  over(c);
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
};
const plan = (): ToothPlanData => parseToothPlan(useEditor.getState().c!.widgets.teethPlan);
const row = (label: string) => useEditor.getState().c!.plan.find((r) => r.label === label)!;
const tooth = (fdi: string) => $<HTMLButtonElement>(`[data-fdi="${fdi}"]`)!;
const popover = () => $('[role="dialog"]');
const chips = () => $$<HTMLButtonElement>('section[data-suggestions] li > button:first-child');
const chip = (text: string) => chips().find((b) => b.textContent!.includes(text))!;
const plant = (fdi: string, item: string) => {
  click(tooth(fdi));
  if (!$(`[data-plan-item="${item}"]`, popover()!)) click(button('More treatments', popover()!)); // not one of the specialty's first treatments
  click($(`[data-plan-item="${item}"]`, popover()!));
  click(tooth(fdi)); // close the picker again
};

beforeAll(async () => {
  setupDom();
  await openUserDb('tooth-plan-test');
});
afterAll(() => deleteUserDb('tooth-plan-test'));
beforeEach(async () => {
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
});
afterEach(async () => {
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
});

describe('planning tooth chart', () => {
  it('draws the same 32 focusable teeth as the findings chart, in a left-to-right box, with an empty state that explains the faded marks', () => {
    start();
    mount(<Host specialty="ortho" />);
    const all = $$<HTMLButtonElement>('[data-fdi]');
    expect(all).toHaveLength(32);
    expect(all.slice(0, 4).map((b) => b.dataset.fdi)).toEqual(['18', '17', '16', '15']);
    expect(all.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    expect($('[data-tooth-chart]')!.getAttribute('dir')).toBe('ltr');
    expect(document.body.textContent).toContain('Nothing planned yet');
    expect(document.body.textContent).toContain('faded marks');
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16');
  });

  it('opens a picker on tap with the specialty’s own treatments first, and plans one in one tap', () => {
    start('endo');
    mount(<Host specialty="endo" />);
    click(tooth('16'));
    const pop = popover()!;
    expect(pop.textContent).toContain('Upper right first molar');
    const shown = $$('[data-plan-item]', pop).map((b) => b.dataset.planItem);
    expect(shown.slice(0, 3)).toEqual(['rct', 'retreatment', 'postCore']);
    expect(shown).not.toContain('whitening'); // behind "More"
    click(button('More treatments', pop));
    expect($('[data-plan-item="whitening"]', popover()!)).toBeTruthy();
    click(button('Root canal treatment', pop));
    click(button('Crown', pop));
    expect(plan().teeth['16'].plan).toEqual(['rct', 'crown']);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: planned root canal, crown');
    expect(button('Crown', pop)!.getAttribute('aria-pressed')).toBe('true');
    click(button('Crown', pop)); // toggles off
    expect(plan().teeth['16'].plan).toEqual(['rct']);
  });

  it('applies one treatment to several teeth at once', () => {
    start();
    mount(<Host specialty="ortho" />);
    click(button('Select several teeth'));
    click(tooth('18'));
    click(tooth('28'));
    click(tooth('38'));
    expect(document.body.textContent).toContain('3 teeth selected');
    click($('[data-apply-item="extraction"]'));
    expect(Object.keys(plan().teeth).sort()).toEqual(['18', '28', '38']);
    expect(plan().teeth['28'].plan).toEqual(['extraction']);
    expect($('[data-plan-summary]')!.textContent).toContain('Extraction:');
    click($('[data-apply-item="extraction"]')); // all have it: removes it from all
    expect(Object.keys(plan().teeth)).toEqual([]);
  });

  it('clears one tooth', () => {
    start();
    mount(<Host specialty="ortho" />);
    plant('16', 'crown');
    plant('26', 'crown');
    click(tooth('16'));
    click(button('Clear this tooth', popover()!));
    expect(Object.keys(plan().teeth)).toEqual(['26']);
    expect(popover()).toBeNull();
  });

  it('"Other" takes a short note that shows in the summary', () => {
    start();
    mount(<Host specialty="ortho" />);
    click(tooth('13'));
    const pop = popover()!;
    expect($('input', pop)).toBeNull();
    click(button('Other (note)', pop));
    typeInto($('input', pop) as HTMLInputElement, 'wait for healing');
    expect(plan().teeth['13']).toEqual({ plan: ['other'], note: 'wait for healing' });
    expect($('[data-plan-summary]')!.textContent).toContain('13 (wait for healing)');
  });

  it('offers to copy the teeth the findings chart marks "Extraction planned", once', () => {
    start('ortho', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 18: { status: ['extraction'] }, 28: { status: ['caries', 'extraction'] }, 36: { status: ['crown'] } } };
    });
    mount(<Host specialty="ortho" />);
    const copy = $<HTMLButtonElement>('[data-copy-extraction]')!;
    expect(copy.textContent).toContain('Copy teeth marked “Extraction planned”: 18, 28');
    click(copy);
    expect(plan().teeth['18'].plan).toEqual(['extraction']);
    expect(plan().teeth['28'].plan).toEqual(['extraction']);
    expect($('[data-copy-extraction]')).toBeNull();
  });

  it('shows the findings faded under the plan, and a tooth recorded as missing can still be planned (implant)', () => {
    start('implant', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 36: { status: ['missing'] } } };
    });
    mount(<Host specialty="implant" />);
    expect(tooth('36').getAttribute('aria-label')).toBe('Tooth 36, today: missing');
    expect(tooth('36').querySelector('g[opacity="0.35"]')).toBeTruthy(); // today's finding is drawn faded
    const before = tooth('36').querySelectorAll('path').length;
    click(tooth('36'));
    click($('[data-plan-item="implant"]', popover()!));
    expect(plan().teeth['36'].plan).toEqual(['implant']);
    expect(tooth('36').getAttribute('aria-label')).toBe('Tooth 36, today: missing; planned implant');
    expect(tooth('36').querySelector('g[opacity="0.35"]')).toBeTruthy(); // the finding stays, faded
    expect(tooth('36').querySelectorAll('path').length).toBeGreaterThan(before); // and the planned marks sit on top
  });

  it('follows the numbering system of the findings chart', () => {
    start('ortho', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'Universal', dentition: 'permanent', teeth: {} };
    });
    mount(<Host specialty="ortho" />);
    expect(tooth('18').textContent).toBe('1');
    expect(tooth('18').getAttribute('aria-label')).toBe('Tooth 1 (FDI 18)');
    plant('18', 'extraction');
    expect($('[data-plan-summary]')!.textContent).toContain('1');
    expect(chip('Extraction: 1')).toBeTruthy();
  });

  it('keyboard: arrow keys move between teeth', () => {
    start();
    mount(<Host specialty="ortho" />);
    key(tooth('18'), 'ArrowRight');
    expect(document.activeElement).toBe(tooth('17'));
    key(tooth('17'), 'ArrowDown');
    expect(document.activeElement).toBe(tooth('47'));
  });
});

describe('plan chips', () => {
  it('offers "Extraction: 18, 28" for the specialty’s matching plan row and adds nothing by itself', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('28', 'extraction');
    plant('18', 'extraction');
    const strip = $('section[data-suggestions]')!;
    expect(strip.textContent).toContain('Extraction: 18, 28');
    expect(strip.textContent).toContain('Treatment plan · Extractions');
    expect(row('Extractions').values).toEqual([]);
    click(chip('Extraction: 18, 28'));
    expect(row('Extractions').values).toEqual(['Extraction: 18, 28']);
    expect(plan()._applied).toEqual({ extraction: 'Extraction: 18, 28' });
    expect(chip('Extraction: 18, 28').getAttribute('aria-pressed')).toBe('true');
    expect(row('Extractions').values).toHaveLength(1);
  });

  it('takes its chip out when tapped again: out of the row, forgotten by the chart, dismissed (not offered straight back), and Undo restores all of it', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('28', 'extraction');
    plant('18', 'extraction');
    click(chip('Extraction: 18, 28'));
    expect(row('Extractions').values).toEqual(['Extraction: 18, 28']);
    const past = useEditor.getState().past.length;
    click(chip('Extraction: 18, 28')); // a second tap removes it
    expect(row('Extractions').values).toEqual([]);
    expect(useEditor.getState().past.length).toBe(past + 1); // ONE undo step
    expect(plan()._applied).toBeUndefined();
    expect(plan()._dismissed).toHaveLength(1);
    expect(Object.keys(plan().teeth).sort()).toEqual(['18', '28']); // the chart itself is untouched
    expect(document.body.textContent).toContain('Removed “Extraction: 18, 28” from Treatment plan · Extractions');
    // it is dismissed: not on offer, and a change of ANOTHER item does not put it back
    expect($('section[data-suggestions]')!.textContent).toContain('Show 1 dismissed');
    plant('26', 'crown');
    expect(row('Extractions').values).toEqual([]);
    expect(chips().some((b) => b.textContent!.includes('Extraction: 18, 28') && !b.closest('li')!.className.includes('opacity-60'))).toBe(false);
    // Undo (the toast's button) brings back the chip, the memory and the offer
    click(button('Undo'));
    useEditor.getState().undo(); // …and the crown planted after it
    expect(row('Extractions').values).toEqual(['Extraction: 18, 28']);
    expect(plan()._applied).toEqual({ extraction: 'Extraction: 18, 28' });
    expect(plan()._dismissed ?? []).toEqual([]);
  });

  it('a removed chip that is brought back from the dismissed list can be added again', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('18', 'extraction');
    click(chip('Extraction: 18'));
    click(chip('Extraction: 18')); // removed (and dismissed)
    click(button('Show 1 dismissed'));
    click(chip('Extraction: 18')); // tapping a dismissed chip restores it…
    expect(row('Extractions').values).toEqual([]);
    click(chip('Extraction: 18')); // …and the next tap adds it
    expect(row('Extractions').values).toEqual(['Extraction: 18']);
    expect(plan()._applied).toEqual({ extraction: 'Extraction: 18' });
  });

  it('puts a chip with no matching row into a new row named after the treatment, and reuses that row afterwards', () => {
    start('endo');
    mount(<Host specialty="endo" />);
    plant('47', 'implant');
    expect($('section[data-suggestions]')!.textContent).toContain('new row “Implant”');
    const before = useEditor.getState().c!.plan.length;
    click(chip('Implant: 47'));
    const c = useEditor.getState().c!;
    expect(c.plan).toHaveLength(before + 1);
    expect(c.plan[c.plan.length - 1]).toMatchObject({ label: 'Implant', values: ['Implant: 47'] });
    plant('46', 'implant');
    const after = useEditor.getState().c!;
    expect(after.plan).toHaveLength(before + 1); // replaced by itself inside the same row (no second chip, no second row)
    expect(after.plan[after.plan.length - 1].values).toEqual(['Implant: 47, 46']);
  });

  it('replaces its chip when the teeth change, and moves the rationale with it, in one undoable update', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('18', 'extraction');
    click(chip('Extraction: 18'));
    useEditor.getState().update((d) => {
      d.justify[justifyKey('Extractions', 'Extraction: 18')] = 'Impacted, unfavourable position';
    });
    plant('28', 'extraction');
    const c = useEditor.getState().c!;
    expect(row('Extractions').values).toEqual(['Extraction: 18, 28']);
    expect(plan()._applied).toEqual({ extraction: 'Extraction: 18, 28' });
    expect(c.justify[justifyKey('Extractions', 'Extraction: 18, 28')]).toBe('Impacted, unfavourable position');
    expect(c.justify[justifyKey('Extractions', 'Extraction: 18')]).toBeUndefined();
    // Undo takes the tooth AND the chip back together
    useEditor.getState().undo();
    const back = useEditor.getState().c!;
    expect(row('Extractions').values).toEqual(['Extraction: 18']);
    expect(Object.keys(plan().teeth)).toEqual(['18']);
    expect(back.justify[justifyKey('Extractions', 'Extraction: 18')]).toBe('Impacted, unfavourable position');
  });

  it('removes its chip when nothing is planned for the item any more', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('18', 'extraction');
    click(chip('Extraction: 18'));
    click(tooth('18'));
    click(button('Clear this tooth', popover()!));
    expect(row('Extractions').values).toEqual([]);
    expect(plan()._applied).toBeUndefined();
  });

  it('never touches a chip the dentist edited by hand, and offers the new one beside it', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('18', 'extraction');
    click(chip('Extraction: 18'));
    useEditor.getState().update((d) => {
      d.plan.find((r) => r.label === 'Extractions')!.values = ['Extraction: 18 (after the antibiotic course)'];
    });
    plant('28', 'extraction');
    expect(row('Extractions').values).toEqual(['Extraction: 18 (after the antibiotic course)']);
    expect(plan()._applied).toBeUndefined();
    expect(chip('Extraction: 18, 28').getAttribute('aria-pressed')).toBe('false');
  });

  it('does not offer a dismissed chip again until the teeth change', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('18', 'extraction');
    click($<HTMLButtonElement>('button[aria-label^="Dismiss suggestion"]')!);
    expect($('section[data-suggestions]')!.textContent).toContain('Show 1 dismissed');
    expect(chips().filter((b) => !b.closest('li')!.className.includes('opacity-60'))).toHaveLength(0);
    plant('26', 'crown'); // another item changes: the dismissed one stays dismissed
    expect(chips().some((b) => b.textContent!.includes('Extraction: 18') && !b.closest('li')!.className.includes('opacity-60'))).toBe(false);
    expect(chip('Crown: 26')).toBeTruthy();
    plant('28', 'extraction'); // its teeth changed: it is a new suggestion
    const fresh = chip('Extraction: 18, 28');
    expect(fresh.closest('li')!.className).not.toContain('opacity-60');
    expect(plan()._dismissed ?? []).not.toContain('plan|extractions|extraction: 18');
  });

  it('writes the chip in the language of the case (Arabic) and the chart stays left to right', async () => {
    await i18n.changeLanguage('ar');
    start('ortho', (c) => {
      c.output = { ...c.output, lang: 'ar' };
    });
    mount(<Host specialty="ortho" />);
    click(tooth('18'));
    click($('[data-plan-item="extraction"]', popover()!));
    expect($('[data-plan-item="extraction"]', popover()!)!.textContent).toContain('خلع');
    expect(chips().map((b) => b.textContent).join(' ')).toContain('خلع: 18');
    expect($('[data-tooth-chart]')!.getAttribute('dir')).toBe('ltr');
    click(chips().find((b) => b.textContent!.includes('خلع: 18'))!);
    expect(row('Extractions').values).toEqual(['خلع: 18']);
    await flush();
  });
});
