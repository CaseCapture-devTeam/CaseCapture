import { describe, expect, it } from 'vitest';
import { buildPreviewContext } from './context';
import { addStepPhoto } from '@/features/cases/journey';
import { stepPhotoCase, fixtureCase } from './preview/fixtures';
import { CHIP_DASH } from './journeyPlan';
import { JP_COLS, JP_MAX_PICS, JP_MAX_ROWS, hasJourneyPhotos, planJourneyPhotos, planStepGallery, stepPairPhotoIds, stepPhotoGroups } from './journeyPhotoPlan';

const ctxOf = (o: Parameters<typeof stepPhotoCase>[1] = {}, mutate?: (f: ReturnType<typeof stepPhotoCase>) => void) => {
  const f = stepPhotoCase('ortho', o);
  mutate?.(f);
  return buildPreviewContext(f.c, f.sp, f.photos);
};
/** `n` single pictures, one per step, all "during". */
const singles = (n: number) => Array.from({ length: n }, () => 'd' as const);
const cells = (ctx: ReturnType<typeof ctxOf>) => planJourneyPhotos(ctx).flatMap((p) => p.rows.flatMap((r) => r.cells));

describe('which slides the step photos make', () => {
  it('none for a case without a picture on any step, and none when the pictures are not in the file', () => {
    const f = fixtureCase('ortho');
    const none = buildPreviewContext(f.c, f.sp, f.photos);
    expect(planJourneyPhotos(none)).toEqual([]);
    expect(hasJourneyPhotos(none)).toBe(false);
    const gone = ctxOf({ plan: ['ba'] }, (g) => (g.photos = g.photos.filter((p) => !p.id.startsWith('sp'))));
    expect(hasJourneyPhotos(gone)).toBe(false);
  });

  it('one picture: one slide, one row, one cell, captioned with its role and step', () => {
    const ctx = ctxOf({ plan: ['d'] });
    const pages = planJourneyPhotos(ctx);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({ index: 1, count: 1, pictures: 1 });
    expect(pages[0]!.rows).toHaveLength(1);
    expect(pages[0]!.rows[0]!.cells[0]).toMatchObject({ role: 'during', step: 'Check 1.1', stage: 'Phase 1' });
    expect(pages[0]!.rows[0]!.cells[0]!.caption).toBe(`During · Check 1.1${CHIP_DASH}5 Oct`);
  });

  it('six pictures fill one slide: two rows of three', () => {
    const pages = planJourneyPhotos(ctxOf({ plan: singles(6) }));
    expect(pages).toHaveLength(1);
    expect(pages[0]!.rows.map((r) => r.cells.length)).toEqual([3, 3]);
    expect(pages[0]!.stages).toBe(`Phase 1${CHIP_DASH}Phase 2`); // three steps a stage: six pictures reach the second stage
  });

  it('seven pictures are shared over two slides, never more than six on one', () => {
    const pages = planJourneyPhotos(ctxOf({ plan: singles(7) }));
    expect(pages.map((p) => p.pictures)).toEqual([4, 3]);
    expect(pages.map((p) => `${p.index}/${p.count}`)).toEqual(['1/2', '2/2']);
  });

  it('thirteen pictures make three slides, every one of them shown exactly once', () => {
    const ctx = ctxOf({ plan: singles(13), stages: 6, steps: 3 });
    const pages = planJourneyPhotos(ctx);
    expect(pages).toHaveLength(3);
    for (const p of pages) {
      expect(p.pictures).toBeLessThanOrEqual(JP_MAX_PICS);
      expect(p.rows.length).toBeLessThanOrEqual(JP_MAX_ROWS);
      for (const r of p.rows) expect(r.cells.length).toBeLessThanOrEqual(JP_COLS);
    }
    const ids = cells(ctx).map((c) => c.photo.id);
    expect(ids).toHaveLength(13);
    expect(new Set(ids).size).toBe(13);
  });

  it('a before / after pair is always side by side in one row and never split over slides, however many there are', () => {
    for (const pairs of [1, 2, 3, 4, 5, 6]) {
      for (const lead of [0, 1, 2]) {
        const plan = [...singles(lead), ...Array.from({ length: pairs }, () => 'ba' as const)];
        const ctx = ctxOf({ plan, stages: 6, steps: 4 });
        const pages = planJourneyPhotos(ctx);
        let seen = 0;
        for (const p of pages)
          for (const r of p.rows) {
            const first = r.cells.findIndex((c) => c.pair === 'first');
            if (first >= 0) {
              expect(r.cells[first + 1]?.pair, `pairs ${pairs} after ${lead} singles`).toBe('second');
              expect(r.cells[first]!.role).toBe('before');
              expect(r.cells[first + 1]!.role).toBe('after');
              seen++;
            }
            for (const c of r.cells) if (c.pair === 'second') expect(r.cells[r.cells.indexOf(c) - 1]?.pair).toBe('first');
          }
        expect(seen, `pairs ${pairs} after ${lead} singles`).toBe(pairs);
        for (const p of pages) expect(p.pictures).toBeLessThanOrEqual(JP_MAX_PICS);
      }
    }
  });

  it('captions: "Before · Step – date" on the first of a pair, just "After" on the second, and a step not yet done has no date', () => {
    const ctx = ctxOf({ plan: ['ba'] });
    const [b, a] = cells(ctx);
    expect(b!.caption).toBe(`Before · Check 1.1${CHIP_DASH}5 Oct`);
    expect(a!.caption).toBe('After');
    // a step still to do carries no date
    const todo = ctxOf({ plan: ['d'] }, (f) => (f.c.journey = { ...f.c.journey!, marks: {} }));
    expect(cells(todo)[0]!.caption).toBe('During · Check 1.1');
    expect(cells(ctx).map((c) => c.caption).join(' ')).not.toMatch(/[()[\]]/);
  });

  it('the Arabic captions use the Arabic words and the same en dash', () => {
    const ctx = ctxOf({ plan: ['ba'], lang: 'ar' });
    const [b, a] = cells(ctx);
    expect(b!.caption.startsWith('قبل · ')).toBe(true);
    expect(b!.caption).toContain(CHIP_DASH);
    expect(a!.caption).toBe('بعد');
    expect(planJourneyPhotos(ctx)[0]!.rows[0]!.cells).toHaveLength(2);
  });

  it('keeps the order of the journey: by stage, then by step, then before, during, after', () => {
    const ctx = ctxOf({ plan: ['d', 'a', 'b'] }, (f) => {
      f.c.journey = addStepPhoto(f.c.journey, 'p:0', 'Check 1.1', 'ph0', 'after');
      f.photos[0]!.category = 'steps';
    });
    const order = cells(ctx).map((c) => `${c.step}:${c.role}`);
    expect(order).toEqual(['Check 1.1:during', 'Check 1.1:after', 'Prepare 1.2:after', 'Place 1.3:before']);
  });

  it('skips pictures in "Don\'t use", and a skipped step when the deck is for the patient', () => {
    const hidden = ctxOf({ plan: ['d', 'd'] }, (f) => (f.photos.find((p) => p.id === 'sp0')!.category = 'unused'));
    expect(cells(hidden).map((c) => c.photo.id)).toEqual(['sp1']);
    // the fixture's second stage has one step done and one skipped: the fifth picture is on the skipped step
    expect(cells(ctxOf({ plan: singles(5) }, (f) => (f.c.output.style = 'patient' as never))).length).toBe(4);
    expect(cells(ctxOf({ plan: singles(5) })).length).toBe(5);
  });

  it('a stage label on the slide: the one stage, or the first and last', () => {
    const one = planJourneyPhotos(ctxOf({ plan: singles(2) }))[0]!;
    expect(one.stages).toBe('Phase 1');
    const many = planJourneyPhotos(ctxOf({ plan: singles(6), stages: 4, steps: 2 }))[0]!;
    expect(many.stages).toContain(CHIP_DASH);
  });
});

describe('the pictures of a step for the web page and the shared page', () => {
  it('groups by stage and step; a pair is two cells; "pairs only" keeps just the pairs', () => {
    const ctx = ctxOf({ plan: ['ba', 'd', 'b'] });
    const groups = stepPhotoGroups(ctx);
    expect(groups.map((g) => g.stageId)).toEqual(['p:0']);
    expect(groups[0]!.steps.map((s) => [s.step, s.units.map((u) => u.length)])).toEqual([['Check 1.1', [2]], ['Prepare 1.2', [1]], ['Place 1.3', [1]]]);
    const pairs = stepPhotoGroups(ctx, true);
    expect(pairs[0]!.steps.map((s) => s.step)).toEqual(['Check 1.1']);
    expect(stepPairPhotoIds(ctx)).toEqual(['sp0', 'sp1']);
  });
});

describe('the gallery of step photos no step holds', () => {
  const bucket = (n: number) => ctxOf({ plan: [], loose: n }).stepBucket;
  it('has no slide when the bucket is empty, and one for up to six', () => {
    expect(planStepGallery(bucket(0))).toEqual([]);
    expect(planStepGallery(bucket(1))).toHaveLength(1);
    expect(planStepGallery(bucket(6))).toHaveLength(1);
  });
  it('shares more than six evenly, and drops none of them', () => {
    expect(planStepGallery(bucket(7)).map((p) => p.length)).toEqual([4, 3]);
    const pages = planStepGallery(bucket(13));
    expect(pages.map((p) => p.length)).toEqual([5, 4, 4]);
    expect(pages.flat().map((p) => p.id)).toEqual(bucket(13).map((p) => p.id));
  });
  it('holds only the unclaimed pictures: a photo a step holds is not in it', () => {
    const ctx = ctxOf({ plan: ['ba', 'd'], loose: 2 });
    expect(ctx.stepBucket.map((p) => p.id)).toEqual(['loose0', 'loose1']);
    // take the links away: all the pictures are loose again
    const free = ctxOf({ plan: ['ba', 'd'], loose: 2 }, (f) => delete f.c.journey!.photos);
    expect(free.stepBucket.map((p) => p.id).sort()).toEqual(['loose0', 'loose1', 'sp0', 'sp1', 'sp2']);
  });
  it('a photo whose link is to a step that is not printed is not lost: it stays in the gallery', () => {
    const ctx = ctxOf({ plan: [], loose: 0 }, (f) => {
      f.c.journey = addStepPhoto(f.c.journey, 'p:99', 'Ghost step', 'ph0');
      f.photos[0]!.category = 'steps';
    });
    expect(ctx.stepBucket.map((p) => p.id)).toEqual(['ph0']);
  });
});
