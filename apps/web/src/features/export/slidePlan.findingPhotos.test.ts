import { describe, expect, it } from 'vitest';
import { buildPreviewContext } from './context';
import { deckLabels } from './labels';
import { slidePlan } from './slidePlan';
import { findingPhotoCase, fixtureCase, type FindingPhotoFixtureOptions } from './preview/fixtures';

const planOf = (o: FindingPhotoFixtureOptions = {}, mutate?: (f: ReturnType<typeof findingPhotoCase>) => void) => {
  const f = findingPhotoCase('ortho', o);
  mutate?.(f);
  return slidePlan(buildPreviewContext(f.c, f.sp, f.photos));
};
const ids = (plan: ReturnType<typeof slidePlan>) => plan.map((e) => e.id);

describe('the findings-in-pictures slide in the plan', () => {
  it('is in by default, right after the problem list and before the plan, once a finding holds a picture', () => {
    const plan = planOf({ plan: [2, 1] });
    const at = ids(plan).indexOf('findingPhotos');
    expect(at).toBeGreaterThan(0);
    expect(plan[at - 1]!.id).toBe('problem');
    expect(plan[at + 1]!.id).toBe('plan');
    expect(plan[at]).toMatchObject({ kind: 'findingPhotos', title: 'Findings in pictures', hidden: false, pages: 1 });
  });

  it('is never there without a picture on a finding: the deck of such a case is exactly what it was', () => {
    const plain = fixtureCase('ortho');
    const before = slidePlan(buildPreviewContext(plain.c, plain.sp, plain.photos));
    expect(ids(before)).not.toContain('findingPhotos');
    // links to pictures that are all gone change nothing either
    const dead = findingPhotoCase('ortho', { plan: [2, 1] });
    dead.photos = dead.photos.filter((p) => !p.id.startsWith('fp'));
    expect(slidePlan(buildPreviewContext(dead.c, dead.sp, dead.photos))).toEqual(before);
    // …and neither does a pointless "Diagnosis photos" bucket: its pictures are one gallery
    expect(ids(planOf({ plan: [] , loose: 2 }))).toContain('photos:diagnosis');
    expect(ids(planOf({ plan: [] , loose: 2 }))).not.toContain('findingPhotos');
  });

  it('can be hidden like any slide, and its page count follows the findings', () => {
    const hidden = planOf({ plan: [2] }, (f) => (f.c.slides.hidden = ['findingPhotos']));
    expect(hidden.find((e) => e.id === 'findingPhotos')!.hidden).toBe(true);
    const many = planOf({ plan: [1, 1, 1, 1, 1, 1, 1] });
    expect(many.find((e) => e.id === 'findingPhotos')!.pages).toBe(3);
  });

  it('takes the name the dentist gave it, and the deck language\'s name by default', () => {
    expect(planOf({ plan: [1] }, (f) => (f.c.slides.titles = { findingPhotos: 'What the pictures show' })).find((e) => e.id === 'findingPhotos')!.title).toBe('What the pictures show');
    expect(planOf({ plan: [1], lang: 'ar' }).find((e) => e.id === 'findingPhotos')!.title).toBe(deckLabels('ar').findingPhotosTitle);
  });

  it('keeps the slide where the dentist moved it', () => {
    const plan = ids(planOf({ plan: [1] }, (f) => (f.c.slides.order = ['cover', 'findingPhotos', 'problem'])));
    expect(plan.indexOf('findingPhotos')).toBeLessThan(plan.indexOf('problem'));
  });

  it('the patient-friendly deck has no such slide (nothing clinical there)', () => {
    const plan = planOf({ plan: [2] }, (f) => (f.c.output.style = 'patient' as never));
    expect(ids(plan)).toEqual(['cover', 'before', 'steps', 'after']);
  });

  it('the "Diagnosis photos" gallery slide holds only the pictures no finding holds, and is absent when none is left', () => {
    const none = planOf({ plan: [2] });
    expect(ids(none)).not.toContain('photos:diagnosis');
    const some = planOf({ plan: [2], loose: 3 });
    expect(some.find((e) => e.id === 'photos:diagnosis')).toMatchObject({ kind: 'photos', ref: 'diagnosis', note: '3 photos' });
    expect(ids(some).indexOf('photos:diagnosis')).toBeLessThan(ids(some).indexOf('problem'));
    // a picture of another category stays in that category's slide
    const own = planOf({ plan: [2], category: 'own' });
    expect(own.find((e) => e.id === 'photos:extraoral')!.note).toBe('3 photos');
    expect(ids(own)).toContain('findingPhotos');
  });
});
