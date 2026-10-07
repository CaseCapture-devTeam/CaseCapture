import { describe, expect, it } from 'vitest';
import { buildPreviewContext } from './context';
import { deckLabels } from './labels';
import { defaultSlides, orderIds, repairStepPhotoOrder, slidePlan } from './slidePlan';
import { fixtureCase, journeyCase, stepPhotoCase } from './preview/fixtures';

const planOf = (f: ReturnType<typeof stepPhotoCase>, mutate?: (f: ReturnType<typeof stepPhotoCase>) => void) => {
  mutate?.(f);
  return slidePlan(buildPreviewContext(f.c, f.sp, f.photos));
};
const ids = (plan: ReturnType<typeof slidePlan>) => plan.map((e) => e.id);

describe('the slide of the step photos in the plan', () => {
  it('is in by default, after the journey and the "during" record, once a step holds a picture', () => {
    const plan = planOf(stepPhotoCase('ortho', { plan: ['ba', 'd'] }));
    const at = ids(plan).indexOf('journeyPhotos');
    expect(at).toBeGreaterThan(0);
    expect(plan[at - 1]!.id).toBe('record:during');
    expect(ids(plan).indexOf('journey')).toBeLessThan(ids(plan).indexOf('record:during'));
    expect(plan[at]).toMatchObject({ kind: 'journeyPhotos', title: 'Treatment photos by step', hidden: false, pages: 1 });
  });

  it('is not there for a case without step pictures (nothing changes for it), with or without a started journey', () => {
    const plain = ids(slidePlan(buildPreviewContext(...(([f]) => [f.c, f.sp, f.photos] as const)([fixtureCase('ortho')]))));
    expect(plain).not.toContain('journeyPhotos');
    expect(plain).not.toContain('photos:steps');
    const g = journeyCase('ortho');
    expect(ids(slidePlan(buildPreviewContext(g.c, g.sp, g.photos)))).not.toContain('journeyPhotos');
  });

  it('is in even when the journey itself is not started (only the pictures are on the steps), and then has no journey slide before it', () => {
    const plan = planOf(stepPhotoCase('ortho', { plan: ['ba'], stages: 2 }), (f) => delete f.c.journey!.marks);
    expect(ids(plan)).toContain('journeyPhotos');
    expect(ids(plan)).not.toContain('journey');
  });

  it('can be hidden like any slide, and its page count follows the pictures', () => {
    const hidden = planOf(stepPhotoCase('ortho', { plan: ['ba'] }), (f) => (f.c.slides.hidden = ['journeyPhotos']));
    expect(hidden.find((e) => e.id === 'journeyPhotos')!.hidden).toBe(true);
    const many = planOf(stepPhotoCase('ortho', { plan: Array.from({ length: 7 }, () => 'd' as const), stages: 6 }));
    expect(many.find((e) => e.id === 'journeyPhotos')!.pages).toBe(2);
  });

  it('takes the name the dentist gave it, and the deck language\'s name by default', () => {
    const custom = planOf(stepPhotoCase('ortho', { plan: ['ba'] }), (f) => (f.c.slides.titles = { journeyPhotos: 'How it went' }));
    expect(custom.find((e) => e.id === 'journeyPhotos')!.title).toBe('How it went');
    const ar = planOf(stepPhotoCase('ortho', { plan: ['ba'], lang: 'ar' }));
    expect(ar.find((e) => e.id === 'journeyPhotos')!.title).toBe(deckLabels('ar').journeyPhotosTitle);
  });

  it('keeps the slide where the dentist moved it', () => {
    const f = stepPhotoCase('ortho', { plan: ['ba'] });
    f.c.slides.order = ['cover', 'journeyPhotos', 'problem'];
    const plan = ids(slidePlan(buildPreviewContext(f.c, f.sp, f.photos)));
    expect(plan.indexOf('journeyPhotos')).toBeLessThan(plan.indexOf('problem'));
  });

  it('the patient-friendly deck has it after the journey, in the patient\'s words', () => {
    const f = stepPhotoCase('ortho', { plan: ['ba'] });
    f.c.output.style = 'patient' as never;
    const plan = slidePlan(buildPreviewContext(f.c, f.sp, f.photos));
    expect(ids(plan)).toEqual(['cover', 'before', 'steps', 'journey', 'journeyPhotos', 'after']);
    expect(plan.find((e) => e.id === 'journeyPhotos')!.title).toBe('Your treatment in pictures');
  });
});

describe('the gallery of the step photos no step holds', () => {
  it('is a photos slide of its own with every loose picture, paged, and absent when the bucket is empty', () => {
    const none = planOf(stepPhotoCase('ortho', { plan: ['ba'] }));
    expect(ids(none)).not.toContain('photos:steps');
    const some = planOf(stepPhotoCase('ortho', { plan: ['ba'], loose: 7 }));
    expect(some.find((e) => e.id === 'photos:steps')).toMatchObject({ kind: 'photos', ref: 'steps', title: 'Treatment photos', pages: 2, hidden: false, note: '7 photos' });
    // after the by-step slide
    expect(ids(some).indexOf('photos:steps')).toBe(ids(some).indexOf('journeyPhotos') + 1);
  });

  it('can be hidden, and the patient-friendly deck has none', () => {
    const hidden = planOf(stepPhotoCase('ortho', { plan: [], loose: 2 }), (f) => (f.c.slides.hidden = ['photos:steps']));
    expect(hidden.find((e) => e.id === 'photos:steps')!.hidden).toBe(true);
    const f = stepPhotoCase('ortho', { plan: [], loose: 2 });
    f.c.output.style = 'patient' as never;
    expect(ids(slidePlan(buildPreviewContext(f.c, f.sp, f.photos)))).not.toContain('photos:steps');
  });

  it('a step photo a step holds is not in it; the same photo with no link is', () => {
    const f = stepPhotoCase('ortho', { plan: ['ba'] });
    expect(defaultSlides(buildPreviewContext(f.c, f.sp, f.photos)).some((e) => e.id === 'photos:steps')).toBe(false);
    delete f.c.journey!.photos;
    expect(defaultSlides(buildPreviewContext(f.c, f.sp, f.photos)).find((e) => e.id === 'photos:steps')!.note).toBe('2 photos');
  });
});

describe('the order of the treatment photos in the plan follows the treatment', () => {
  const tail = (plan: ReturnType<typeof slidePlan>) => ids(plan).filter((id) => ['steps', 'journey', 'record:during', 'journeyPhotos', 'photos:steps', 'record:final'].includes(id));

  it('a cosmetic case reads Before, the photos by step, the other treatment photos, After', () => {
    const plan = planOf(stepPhotoCase('cosmetic', { plan: ['ba', 'd'], loose: 2 }));
    expect(tail(plan)).toEqual(['steps', 'journey', 'record:during', 'journeyPhotos', 'photos:steps', 'record:final']);
    expect(plan.find((e) => e.id === 'record:during')!.title).toBe('Before');
    expect(plan.find((e) => e.id === 'record:final')!.title).toBe('After');
  });

  it('a perio case reads During therapy, the photos by step, the other treatment photos, the re-evaluation', () => {
    const plan = planOf(stepPhotoCase('perio', { plan: ['ba', 'd'], loose: 2 }));
    expect(tail(plan)).toEqual(['steps', 'journey', 'record:during', 'journeyPhotos', 'photos:steps', 'record:final']);
    expect(plan.find((e) => e.id === 'record:during')!.title).toBe('During therapy');
    expect(plan.find((e) => e.id === 'record:final')!.title).toBe('Re-evaluation / result');
  });

  it('the journal style still ends with the references', () => {
    const f = stepPhotoCase('cosmetic', { plan: ['ba'] });
    f.c.output.style = 'journal' as never;
    const plan = ids(slidePlan(buildPreviewContext(f.c, f.sp, f.photos)));
    expect(plan.slice(-3)).toEqual(['journeyPhotos', 'record:final', 'references']);
  });

  it('the patient-friendly deck keeps its own order', () => {
    const f = stepPhotoCase('cosmetic', { plan: ['ba'] });
    f.c.output.style = 'patient' as never;
    expect(ids(slidePlan(buildPreviewContext(f.c, f.sp, f.photos)))).toEqual(['cover', 'before', 'steps', 'journey', 'journeyPhotos', 'after']);
  });
});

describe('a saved order that still has the step photos in front of the "during" record', () => {
  const head = ['cover', 'problem', 'plan', 'steps', 'journey'];
  const OLD = [...head, 'journeyPhotos', 'photos:steps', 'record:during', 'record:final'];
  const NEW = [...head, 'record:during', 'journeyPhotos', 'photos:steps', 'record:final'];

  it('is repaired when both slides sit right before it', () => {
    expect(repairStepPhotoOrder(OLD)).toEqual(NEW);
  });

  it('is repaired when only one of the two sits right before it', () => {
    expect(repairStepPhotoOrder([...head, 'journeyPhotos', 'record:during', 'record:final'])).toEqual([...head, 'record:during', 'journeyPhotos', 'record:final']);
    expect(repairStepPhotoOrder([...head, 'photos:steps', 'record:during', 'record:final'])).toEqual([...head, 'record:during', 'photos:steps', 'record:final']);
  });

  it('is repaired by the plan of a real case, and the repair does not write to the case', () => {
    const f = stepPhotoCase('cosmetic', { plan: ['ba'], loose: 2 });
    f.c.slides.order = [...OLD];
    const before = structuredClone(f.c.slides);
    const plan = ids(slidePlan(buildPreviewContext(f.c, f.sp, f.photos)));
    expect(plan.slice(plan.indexOf('journey'))).toEqual(['journey', 'record:during', 'journeyPhotos', 'photos:steps', 'record:final']);
    expect(f.c.slides).toEqual(before);
  });

  it('is repaired once: the repaired order, repaired again, does not change', () => {
    const once = repairStepPhotoOrder(OLD);
    expect(repairStepPhotoOrder(once)).toEqual(once);
    const ordered = orderIds(NEW, OLD);
    expect(orderIds(NEW, ordered)).toEqual(ordered);
  });

  it('is left alone when the dentist put something between them and the "during" record', () => {
    const own = [...head, 'journeyPhotos', 'photos:steps', 'problem', 'record:during', 'record:final'];
    expect(repairStepPhotoOrder(own)).toEqual(own);
  });

  it('is left alone when the dentist placed the two slides in another order or away from it', () => {
    const swapped = [...head, 'photos:steps', 'journeyPhotos', 'record:during', 'record:final'];
    expect(repairStepPhotoOrder(swapped)).toEqual(swapped);
    const after = [...head, 'record:during', 'record:final', 'journeyPhotos', 'photos:steps'];
    expect(repairStepPhotoOrder(after)).toEqual(after);
  });

  it('an order saved before the step-photo slides existed gets them after the "during" record, before the final one', () => {
    const f = stepPhotoCase('cosmetic', { plan: ['ba'], loose: 2 });
    f.c.slides.order = ['cover', 'problem', 'plan', 'steps', 'journey', 'record:during', 'record:final'];
    const plan = ids(slidePlan(buildPreviewContext(f.c, f.sp, f.photos)));
    expect(plan.slice(plan.indexOf('journey'))).toEqual(['journey', 'record:during', 'journeyPhotos', 'photos:steps', 'record:final']);
  });
});
