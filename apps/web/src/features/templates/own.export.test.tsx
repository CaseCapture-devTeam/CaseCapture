import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useSpecialties } from '@/app/stores';
import { useContent } from '@/features/content/store';
import { addStage, deriveJourney, setAddedSteps } from '@/features/cases/journey';
import { buildLivePreviewContext } from '@/features/export/context';
import { buildPreviewDeck } from '@/features/export/preview/buildPreview';
import { fakeThumbs, fixtureCase } from '@/features/export/preview/fixtures';
import { patientPageContent } from '@/features/patientPage/content';
import { loadPageWording } from '@/features/patientPage/build';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { createOwnTemplate, deleteOwnTemplate, setTemplateHidden } from './repo';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `own-exp-${++n}`;
  await openUserDb(userId);
  useContent.setState({ doc: null, ready: true });
  useSpecialties.setState({ custom: [] });
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

describe('a case made with an own template', () => {
  it('exports with the template\'s own lists and titles (English and Arabic), whether or not the template is hidden', async () => {
    const row = await createOwnTemplate({ name: 'Smile lab', nameAr: 'مختبر الابتسامة', icon: 'sparkles', startFrom: 'cosmetic' });
    for (const lang of ['en', 'ar'] as const) {
      const f = fixtureCase(row.id, { lang });
      expect(f.sp.id).toBe(row.id);
      expect(f.c.specialty).toBe(row.id);
      const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
      expect(ctx.problemCols.map((c) => c.items.length).some((k) => k > 0)).toBe(true);
      const deck = buildPreviewDeck(ctx);
      expect(deck.sections.length).toBeGreaterThan(3);
      expect(deck.sections.map((s) => s.entry.kind)).toContain('cover');
    }
    // hiding it changes nothing for the case that already uses it
    await setTemplateHidden(row.id, true);
    const f = fixtureCase(row.id);
    expect(f.sp.name).toBe('Smile lab');
    expect(buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) })).sections.length).toBeGreaterThan(3);
  });

  it('a stage added from an own template is named after it on the patient page, in the page language', async () => {
    const row = await createOwnTemplate({ name: 'Smile lab', nameAr: 'مختبر الابتسامة', icon: 'sparkles', startFrom: 'cosmetic' });
    const f = fixtureCase('ortho');
    let j = addStage(undefined, getSpecialty(row.id), { newId: () => 'own1' });
    j = setAddedSteps(j, 'x:own1', [{ text: 'My own step', hl: false }]);
    f.c.journey = j;
    expect(deriveJourney(f.c, f.sp).stages.at(-1)).toMatchObject({ id: 'x:own1', specialty: row.id, title: 'Smile lab' });

    const wording = await loadPageWording(f.c);
    const make = (lang: 'en' | 'ar') =>
      patientPageContent(f.c, f.sp, wording, {
        lang,
        photoIds: [],
        showName: false,
        say: {},
        photos: [],
        clinic: '',
        doctor: '',
        logo: null,
        whatsapp: null,
        madeWith: true,
        today: '2026-10-06',
        specialtyName: (id) => {
          const sp = getSpecialty(id);
          return { en: sp.name, ar: sp.nameAr || sp.name };
        },
      });
    expect(make('en').stages.at(-1)).toMatchObject({ title: { text: 'Smile lab' } });
    expect(make('ar').stages.at(-1)).toMatchObject({ title: { text: 'مختبر الابتسامة' } });
    // a step typed in an own template has no plain twin: it is shown as the dentist wrote it
    expect(make('en').stages.at(-1)!.steps[0]).toMatchObject({ text: 'My own step', source: 'typed' });
  });

  it('a deleted template (which no case on this device used) leaves a case from another device opening with the general lists, never failing', async () => {
    const row = await createOwnTemplate({ name: 'Gone soon', icon: 'star', startFrom: 'general' });
    await deleteOwnTemplate(row.id);
    // the row is only a note now; this device still resolves it for a case that arrives later
    expect(getSpecialty(row.id).id).toBe(row.id);
    // and a device that never had the template falls back to the general specialty
    useSpecialties.setState({ custom: [] });
    expect(getSpecialty(row.id).id).toBe('general');
    expect(await db.templates.count()).toBe(1);
  });
});
