import { describe, expect, it } from 'vitest';
import { buildPreviewContext, phasesFor, type DeckContext } from './context';
import { CHIP_DASH, CHIP_SEP, JOURNEY_BOTTOM, JOURNEY_COLS, JOURNEY_FS, JOURNEY_MAX_ROWS, JOURNEY_TOP, chipFor, chipText, hasJourneySlide, journeyOutline, planJourney, planSteps, stepsPageCount } from './journeyPlan';
import { deckLabels, fillLabel, formatShortDate } from './labels';
import { fixtureCase, journeyCase, journeyDay } from './preview/fixtures';
import { slotKey } from '@/features/templates/identity';

const ctxOf = (o: Parameters<typeof journeyCase>[1] & { specialty?: string } = {}) => {
  const f = journeyCase(o.specialty ?? 'ortho', o);
  return buildPreviewContext(f.c, f.sp, f.photos);
};

describe('labels and dates for the journey', () => {
  it('fills the holes of a template, and leaves a missing one empty', () => {
    expect(fillLabel(deckLabels('en').withOwner, { name: 'Dr. Sara' })).toBe('with Dr. Sara');
    expect(fillLabel(deckLabels('ar').withOwner, { name: 'د. سارة' })).toBe('مع د. سارة');
    expect(fillLabel(deckLabels('en').more, { n: 3 })).toBe('+3 more');
    expect(fillLabel(deckLabels('en').stageProgress, { done: 3, total: 5 })).toBe('3/5');
    expect(fillLabel(deckLabels('ar').stageProgress, { done: 3, total: 5 })).toBe('3 من 5');
    expect(fillLabel('a {{x}} b', {})).toBe('a  b');
  });

  it('writes a short date in the deck language, with Latin digits in both', () => {
    const ms = journeyDay(12);
    expect(formatShortDate(ms, 'en')).toBe('12 Oct');
    const ar = formatShortDate(ms, 'ar');
    expect(ar).toMatch(/^12 /);
    expect(ar).toMatch(/[؀-ۿ]/);
    expect(ar).not.toMatch(/[٠-٩]/);
    expect(formatShortDate(Number.NaN, 'en')).toBe('');
  });
});

describe('what the journey slide says about a step', () => {
  const L = deckLabels('en');
  const step = (status: 'planned' | 'done' | 'skipped', doneAt: number | null) => ({ key: 'k', text: 'Bonding', hl: false, status, doneAt });
  it('gives a done step its date, or the word when it has none, a skipped step its word, and a planned step nothing', () => {
    expect(chipFor(step('done', journeyDay(12)), L, 'en')).toMatchObject({ text: 'Bonding', suffix: '12 Oct', status: 'done' });
    expect(chipFor(step('done', null), L, 'en').suffix).toBe('Done');
    expect(chipFor(step('skipped', null), L, 'en').suffix).toBe('Skipped');
    expect(chipFor(step('planned', null), L, 'en').suffix).toBe('');
    expect(chipFor(step('done', journeyDay(12)), deckLabels('ar'), 'ar').suffix).toMatch(/^12 /);
  });
});

describe('the phases of the context', () => {
  /** What the context always held: the specialty's named phases with the chips of each slot. */
  const legacy = (c: DeckContext['c'], sp: DeckContext['sp']) => sp.steps.map((col, i) => ({ label: col.label, items: c.steps[slotKey(col, i)] ?? [] })).filter((x) => x.label);

  it('is exactly the old value for a case whose journey has not started, in every built-in specialty', () => {
    for (const id of ['ortho', 'endo', 'perio', 'prostho', 'implant', 'general']) {
      const f = fixtureCase(id);
      const ctx = buildPreviewContext(f.c, f.sp, f.photos);
      expect(ctx.journey.started).toBe(false);
      expect(ctx.phases.map(({ label, items }) => ({ label, items }))).toEqual(legacy(f.c, f.sp));
      // the very same chip lists, not copies
      ctx.phases.forEach((p, i) => expect(p.items).toBe(f.c.steps[slotKey(f.sp.steps.filter((c) => c.label)[i]!, f.sp.steps.indexOf(f.sp.steps.filter((c) => c.label)[i]!))]));
    }
  });

  it('is the old value when the journey is switched off, whatever the case holds', () => {
    const f = journeyCase('ortho', { stages: 4 });
    const on = buildPreviewContext(f.c, f.sp, f.photos);
    const off = buildPreviewContext(f.c, f.sp, f.photos, { journey: false });
    expect(on.journey.started).toBe(true);
    expect(off.journey.started).toBe(false);
    expect(off.journey.stages.every((s) => s.kind === 'phase' && s.steps.every((x) => x.status === 'planned'))).toBe(true);
    expect(off.phases.map(({ label, items }) => ({ label, items }))).toEqual(legacy(f.c, f.sp));
    expect(on.phases.length).toBeGreaterThan(off.phases.length);
  });

  it('brings the stages added from other specialties, in the journey order, once started', () => {
    const f = journeyCase('ortho', { stages: 4 });
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect(ctx.phases.map((p) => p.kind)).toEqual(['phase', 'phase', 'phase', 'added']);
    const added = ctx.phases[3]!;
    expect(added).toMatchObject({ label: 'Root canal stage 1', owner: 'Dr. Sara', total: 3, done: 1, state: 'todo' });
    expect(added.items).toHaveLength(3);
    expect(added.steps.map((s) => s.status)).toEqual(['done', 'planned', 'planned']);
    // …and the order the dentist chose
    f.c.journey = { ...f.c.journey!, order: ['x:added0', 'p:0'] };
    expect(buildPreviewContext(f.c, f.sp, f.photos).phases.map((p) => p.id).slice(0, 2)).toEqual(['x:added0', 'p:0']);
  });

  it('keeps a phase the template has lost, once started, with a title in the deck language', () => {
    const f = journeyCase('ortho', { stages: 3, lang: 'ar' });
    f.c.steps['9'] = [{ text: 'خطوة قديمة', hl: false }];
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    const lost = ctx.phases.find((p) => p.id === 'p:9')!;
    expect(lost.label).toMatch(/^مرحلة \d+$/);
    // a case that has not started does not show it (as before)
    const g = fixtureCase('ortho');
    g.c.steps['9'] = [{ text: 'old', hl: false }];
    expect(buildPreviewContext(g.c, g.sp, g.photos).phases.some((p) => p.id === 'p:9')).toBe(false);
  });

  it('can be rebuilt from a journey view with the exported helper (the real and the preview context share it)', () => {
    const f = journeyCase('ortho', { stages: 4 });
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect(phasesFor(f.c, f.sp, ctx.journey)).toEqual(ctx.phases);
  });
});

describe('the journey slide plan', () => {
  it('is empty for a case that has not started, with the journey off, and when no stage has a step', () => {
    const f = fixtureCase('ortho');
    expect(planJourney(buildPreviewContext(f.c, f.sp, f.photos))).toEqual([]);
    const g = journeyCase('ortho');
    expect(hasJourneySlide(buildPreviewContext(g.c, g.sp, g.photos))).toBe(true);
    expect(hasJourneySlide(buildPreviewContext(g.c, g.sp, g.photos, { journey: false }))).toBe(false);
    const empty = fixtureCase('ortho');
    empty.c.steps = {};
    empty.c.journey = { v: 1, added: [{ id: 'x:a', specialty: 'endo', title: 'Root canal', steps: [] }] };
    const ctx = buildPreviewContext(empty.c, empty.sp, empty.photos);
    expect(ctx.journey.started).toBe(true);
    expect(hasJourneySlide(ctx)).toBe(false);
  });

  it('puts up to six stages on one slide and shares more evenly over further slides', () => {
    const rows = (stages: number) => planJourney(ctxOf({ stages, steps: 2 })).map((p) => p.rows.length);
    expect(rows(1)).toEqual([1]);
    expect(rows(3)).toEqual([3]);
    expect(rows(JOURNEY_MAX_ROWS)).toEqual([6]);
    expect(rows(7)).toEqual([4, 3]);
    expect(rows(9)).toEqual([5, 4]);
    expect(rows(13)).toEqual([5, 4, 4]);
    const pages = planJourney(ctxOf({ stages: 9, steps: 2 }));
    expect(pages.map((p) => [p.index, p.count])).toEqual([[1, 2], [2, 2]]);
    // every page uses the same row height
    expect(new Set(pages.map((p) => p.rowH)).size).toBe(1);
  });

  it('keeps every row inside the area between the title bar and the footer', () => {
    for (const stages of [1, 2, 3, 6, 7, 9, 14]) {
      for (const p of planJourney(ctxOf({ stages, steps: 3 }))) {
        expect(JOURNEY_TOP + p.rows.length * p.rowH).toBeLessThanOrEqual(JOURNEY_BOTTOM + 1e-9);
        expect(p.rowH).toBeLessThanOrEqual(1.5);
        expect(p.rowH).toBeGreaterThan(0.8);
      }
    }
    expect(JOURNEY_COLS.stepsX + JOURNEY_COLS.stepsW).toBeLessThan(13.333 - 0.4);
  });

  it('marks the stages: done, now (the first unfinished one), next; a stage skipped as a whole says so', () => {
    const rows = planJourney(ctxOf({ stages: 4 }))[0]!.rows;
    expect(rows.map((r) => [r.mark, r.word, r.progress])).toEqual([
      ['done', 'Done', '3/3'],
      ['now', 'Now', '2/3'],
      ['next', 'Next', '0/3'],
      ['next', 'Next', '1/3'],
    ]);
    expect(rows[1]!.owner).toBe('with Dr. Mona');
    expect(rows[0]!.owner).toBe('');
    // a stage whose steps were all skipped
    const f = journeyCase('ortho', { stages: 3, steps: 1 });
    f.c.journey = { ...f.c.journey!, marks: { ...f.c.journey!.marks, 'p:1|check 2.1': { s: 'skipped' } } };
    const skipped = planJourney(buildPreviewContext(f.c, f.sp, f.photos))[0]!.rows;
    expect(skipped.map((r) => r.mark)).toContain('skipped');
    expect(skipped.find((r) => r.mark === 'skipped')!.word).toBe('Skipped');
  });

  it('writes the same words in Arabic', () => {
    const rows = planJourney(ctxOf({ stages: 4, lang: 'ar' }))[0]!.rows;
    expect(rows.map((r) => r.word)).toEqual(['تم', 'الآن', 'التالي', 'التالي']);
    expect(rows[1]!.owner).toBe('مع د. منى');
    expect(rows[1]!.progress).toBe('2 من 3');
  });

  it('writes the date or the word after an en dash and never in brackets (a bracket would face outwards in a right-to-left line)', () => {
    for (const lang of ['en', 'ar'] as const) {
      const rows = planJourney(ctxOf({ stages: 4, lang }))[0]!.rows;
      expect(rows.flatMap((r) => r.chips).filter((c) => c.suffix).length).toBeGreaterThan(3);
      expect(JSON.stringify(rows.map((r) => r.chips))).not.toMatch(/[()]/);
    }
    expect(chipText(chipFor({ key: 'k', text: 'Bonding', hl: false, status: 'done', doneAt: journeyDay(12) }, deckLabels('en'), 'en'))).toBe('Bonding' + CHIP_DASH + '12 Oct');
  });

  it('lists each step with its date, the word Skipped, or nothing while it is still to do', () => {
    const row = planJourney(ctxOf({ stages: 4 }))[0]!.rows[1]!;
    expect(row.chips.map((c) => [c.status, c.suffix])).toEqual([['done', '12 Oct'], ['skipped', 'Skipped'], ['planned', '']]);
  });

  it('shrinks the text for a long step list before it cuts anything, and cuts with "+N more" only below the smallest size', () => {
    const few = planJourney(ctxOf({ stages: 6, steps: 2 }))[0]!.rows[0]!;
    expect(few.fs).toBe(JOURNEY_FS.max);
    const many = planJourney(ctxOf({ stages: 6, steps: 8 }))[0]!.rows;
    expect(many.every((r) => r.fs >= JOURNEY_FS.min)).toBe(true);
    // 30 long steps cannot fit one row at any size: the last ones are cut and counted
    const f = journeyCase('ortho', { stages: 6, steps: 30 });
    f.c.steps['0'] = f.c.steps['0']!.map((t) => ({ ...t, text: t.text + ' with a long description of the work' }));
    const cut = planJourney(buildPreviewContext(f.c, f.sp, f.photos))[0]!.rows[0]!;
    expect(cut.fs).toBe(JOURNEY_FS.min);
    expect(cut.more).toMatch(/^\+\d+ more$/);
    expect(cut.chips.length + Number(/\d+/.exec(cut.more)![0])).toBe(30);
    expect(cut.chips.length).toBeGreaterThan(0);
  });

  it('never shrinks below the smallest size, and the patient-friendly deck keeps bigger type and leaves out skipped steps', () => {
    const f = journeyCase('ortho', { stages: 4 });
    f.c.output = { ...f.c.output, style: 'patient' };
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect(ctx.look.patient).toBe(true);
    const row = planJourney(ctx)[0]!.rows[1]!;
    expect(row.chips.map((c) => c.status)).toEqual(['done', 'planned']);
    expect(row.fs).toBeGreaterThan(JOURNEY_FS.max - 1);
  });

  it('describes every stage whole for the web page (nothing cut)', () => {
    const out = journeyOutline(ctxOf({ stages: 6, steps: 8 }));
    expect(out).toHaveLength(6);
    expect(out.every((r) => r.chips.length === 8)).toBe(true);
    expect(CHIP_SEP.trim()).toBe('•');
  });
});

describe('the treatment-steps slide plan', () => {
  it('is one slide drawn at the size it always had when the phases fit', () => {
    const f = fixtureCase('ortho');
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    const pages = planSteps(ctx);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({ fs: 14.5, labelFs: 16, rowH: null });
    expect(stepsPageCount(ctx)).toBe(1);
  });

  it('is still one slide, with no table, for a case with no steps at all', () => {
    const f = fixtureCase('ortho');
    f.c.steps = {};
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect(planSteps(ctx)).toEqual([]);
    expect(stepsPageCount(ctx)).toBe(1);
  });

  it('draws a long list smaller, with rows as tall as they need, and splits a very long one over slides', () => {
    const tall = planSteps(ctxOf({ stages: 6, steps: 3 }));
    expect(tall).toHaveLength(1);
    const big = planSteps(ctxOf({ stages: 9, steps: 8 }));
    expect(big.length).toBeGreaterThan(1);
    expect(big.reduce((n, p) => n + p.phases.length, 0)).toBe(9);
    // the phases keep their order and their colour index across slides
    expect(big.flatMap((p) => p.phases.map((x) => x.index))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    for (const p of big) expect(p.fs).toBeGreaterThanOrEqual(8);
  });
});
