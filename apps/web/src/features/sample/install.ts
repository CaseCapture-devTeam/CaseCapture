/**
 * Making the sample real on this device: build the case from its recipe, draw its pictures, put them in the normal photo pipeline, link the cover and the before / after
 * pair, and remember the case. Everything here is lazily imported (the recipes and the drawing kit are never part of the first load).
 *
 * The sample stays on this device: it is saved through the ordinary `saveCase`, but it is never counted (`countedAt` stays empty), never announced (`trackCaseCreated` is not
 * called; its own `sample_case_open` event is), and every doorway that sends cases anywhere skips it (see `flag.ts` and `guards.test.ts`).
 */
import { db } from '@/storage/db';
import { getSpecialty, useEditor } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useContent } from '@/features/content/store';
import { newCaseOutput, planCodeOf } from '@/features/content/access';
import { DEFAULT_OUTPUT, saveCase } from '@/features/cases/repo';
import { BUILT_IN_SPECIALTIES, photoCategoriesFor } from '@/features/specialties/catalog';
import { addPhotos, placePhotos, setPhotoCover } from '@/features/photos/service';
import { dayKey, visitIdOfDay, type Place } from '@/features/photos/phase/phases';
import { dropTiny } from '@/features/photos/tinyStore';
import { dropKept } from '@/features/export/kept';
import { trackFeature } from '@/features/sync/caseEvents';
import { pickDoctorName } from '@/lib/text';
import { useSettings } from '@/app/stores';
import i18n from '@/i18n';
import type { CaseRecord } from '@/domain/types';
import type { Lang } from '@/features/specialties/widgets/schema';
import { drawing } from './art';
import { rasterize } from './art/render';
import { artInputOfRecipe } from './artInput';
import { buildSampleCase, linkSamplePhotos, standardSpecialty, type MadePhoto } from './build';
import { isSample } from './flag';
import { loadRecipe } from './recipes';
import type { RecipePhoto, SampleRecipe } from './recipe';

const langNow = (): Lang => (i18n.language === 'ar' ? 'ar' : 'en');

/** The picture of one recipe photo, as a file ready for the photo pipeline. */
async function pictureFile(recipe: SampleRecipe, spec: RecipePhoto, lang: Lang): Promise<File> {
  const blob = await rasterize(drawing(spec.kind, spec.phase, artInputOfRecipe(recipe, spec), lang), { type: 'image/jpeg', quality: 0.9 });
  return new File([blob], spec.name, { type: 'image/jpeg' });
}

/** Draw every picture of the recipe and put it in the case's photos (in the recipe's order, in its category), then return what was made. */
async function addPictures(c: CaseRecord, recipe: SampleRecipe, lang: Lang): Promise<MadePhoto[]> {
  const cats = photoCategoriesFor(standardSpecialty(c.specialty));
  const made: MadePhoto[] = [];
  for (const spec of recipe.photos) {
    const file = await pictureFile(recipe, spec, lang);
    const [rec] = await addPhotos(c.id, c.specialty, cats, [file], undefined, { category: spec.cat });
    if (!rec) continue;
    // Where the drawing sits in the treatment: the sample's pictures are start, during or final records, so its album is arranged by visit from the first look.
    const place: Place = spec.phase === 'before' ? { phase: 's' } : spec.phase === 'after' ? { phase: 'f' } : { phase: 'd', visit: visitIdOfDay(dayKey(Date.now())) };
    await placePhotos([{ id: rec.id, place }]);
    if (spec.cover) await setPhotoCover(rec.id, true);
    made.push({ spec, photo: { id: rec.id, category: rec.category } });
  }
  return made;
}

/** The look the dentist's files start with (the owner's defaults as far as the plan allows), like a new case. */
function startingOutput() {
  return { ...DEFAULT_OUTPUT, ...newCaseOutput(useContent.getState().doc, planCodeOf(useSession.getState().licence)) };
}

/** The words the app writes for a stage with no name, in the sample's language. */
const untitledIn = (lang: Lang) => (n: number) => i18n.t('journey.untitled', { n, lng: lang });

/** The sample of this specialty that is on this device (not in the trash), if there is one. */
export async function findSample(specialtyId: string): Promise<CaseRecord | undefined> {
  return db.cases.filter((c) => isSample(c) && !c.deletedAt && c.specialty === specialtyId && c.sample?.story === specialtyId).first();
}

/**
 * Make the sample of a specialty and return its id. Throws when the specialty has no sample (a dentist's own template) or a picture could not be made; a half-made sample is
 * removed again, so a failed try leaves nothing behind.
 */
export async function createSample(specialtyId: string, lang: Lang = langNow()): Promise<string> {
  const recipe = await loadRecipe(specialtyId);
  if (!recipe) throw new Error(`no sample for ${specialtyId}`);
  const settings = useSettings.getState();
  const c = await buildSampleCase(recipe, {
    lang,
    now: Date.now(),
    doctor: pickDoctorName(settings.doctor, useSession.getState().user?.name),
    output: startingOutput(),
    untitled: untitledIn(lang),
  });
  await saveCase(c);
  try {
    const made = await addPictures(c, recipe, lang);
    await saveCase(linkSamplePhotos((await db.cases.get(c.id)) ?? c, made));
  } catch (e) {
    await removeSampleRows([c.id]).catch(() => undefined);
    throw e;
  }
  return c.id;
}

/** The sample of this specialty: the one already here, else a new one. Counts as "the dentist opened a sample" (its own usage event: no case, no patient, no text). */
export async function openSample(specialtyId: string, lang: Lang = langNow()): Promise<string> {
  const have = await findSample(specialtyId);
  const id = have?.id ?? (await createSample(specialtyId, lang));
  void trackFeature('sample_case_open', specialtyId);
  return id;
}

/** Take the rows of samples off this device (their photos, saved versions and kept files), with no deletion note: a sample was never anywhere else. */
async function removeSampleRows(ids: string[]): Promise<void> {
  const photoIds = (await db.photos.where('caseId').anyOf(ids).primaryKeys()) as string[];
  await db.transaction('rw', db.cases, db.photos, db.snapshots, async () => {
    await db.photos.where('caseId').anyOf(ids).delete();
    await db.snapshots.where('caseId').anyOf(ids).delete();
    await db.cases.bulkDelete(ids);
  });
  await dropTiny(photoIds).catch(() => undefined);
  await Promise.all(ids.map((id) => dropKept(id).catch(() => undefined)));
}

/**
 * Put the sample back as it was made: the same case (same address, same place in the Library), its content and pictures built again from the recipe in the language in use.
 * What the dentist did in it is gone. The editor, if it has the case open, reads the new copy.
 */
export async function resetSample(caseId: string, lang: Lang = langNow()): Promise<void> {
  const old = await db.cases.get(caseId);
  if (!old || !isSample(old)) throw new Error('not a sample');
  const story = old.sample?.story ?? old.specialty;
  const recipe = await loadRecipe(story);
  if (!recipe) throw new Error(`no sample for ${story}`);
  const settings = useSettings.getState();
  const fresh = await buildSampleCase(recipe, {
    lang,
    now: Date.now(),
    doctor: pickDoctorName(settings.doctor, useSession.getState().user?.name),
    output: startingOutput(),
    untitled: untitledIn(lang),
  });
  // the same case: its id, its anonymous id, when it was first made
  const next: CaseRecord = { ...fresh, id: caseId, syncId: old.syncId ?? fresh.syncId, createdAt: old.createdAt };
  const photoIds = (await db.photos.where('caseId').equals(caseId).primaryKeys()) as string[];
  await db.transaction('rw', db.cases, db.photos, db.snapshots, async () => {
    await db.photos.where('caseId').equals(caseId).delete();
    await db.snapshots.where('caseId').equals(caseId).delete();
    await db.cases.put(next);
  });
  await dropTiny(photoIds).catch(() => undefined);
  await dropKept(caseId).catch(() => undefined);
  const made = await addPictures(next, recipe, lang);
  await saveCase(linkSamplePhotos((await db.cases.get(caseId)) ?? next, made));
  if (useEditor.getState().c?.id === caseId) await useEditor.getState().reloadFromDb(caseId);
}

/** The sample specialties a dentist can pick from: the built-in ones that have a recipe, in the New case order. */
export const sampleSpecialty = (id: string) => BUILT_IN_SPECIALTIES[id] ?? getSpecialty(id);
