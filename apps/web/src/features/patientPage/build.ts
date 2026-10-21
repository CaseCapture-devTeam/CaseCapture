import { PATIENT_PAGE_MAX_BYTES, loadPatientLabels, loadPatientWording } from '@casecapture/shared';
import { publicOrigin } from '@/app/publicAddress';
import type { CasePatientPage, CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { getSpecialty } from '@/app/stores';
import { blobToDataUrl } from '@/features/photos/service';
import { shrinkDataUrl, shrinkImage } from '@/features/photos/shrink';
import { findingPhotoIds, hashOfContent, mapContents, pagePhotoIds, patientPageContents, withPhotos, type BilingualContent, type PageSay } from './content';
import { hasFacePhoto } from './photos';
import { saysOf } from './model';
import type { CreditMember } from '@/features/team/credit';
import { pageBrand, type PageBrand } from './settings';
import { retentionOption } from './retention/context';
import { renderPatientPage } from './template';
import type { PageWording, SpecialtyWords } from './wording';

/** The clinic logo is shrunk to this many pixels (the same as the shared web page). */
const LOGO_MAX = 256;

/** The encrypted page is this much larger than the page itself: "CCS1" (4) + iv (12) + tag (16). */
export const ENCRYPTION_OVERHEAD = 32;

/** What the dentist chose for the page. Saved on the case as `patientPage` once the page exists. */
export interface PageChoices {
  photoIds: readonly string[];
  showName: boolean;
  /** The dentist's own wording, for each language of the page. */
  say: PageSay;
  /** `false` = the dentist switched "Show the mouth map" off. Left out = on. */
  teeth?: false;
  /** `true` = the dentist switched "Show the specialists' names" on: the stages say "with Dr …". Left out = off (the page never names a colleague). */
  showSpecialists?: boolean;
  /** `true` = the dentist switched "Show the treatment team" on. Left out = off (the page never names the team). */
  showTeam?: boolean;
  /** The people of the shared case, read from this device's roster (not a choice: it is never saved). Missing / null = no team to show. */
  roster?: readonly CreditMember[] | null;
  /**
   * Picture B of the owner's choice, never saved and never set by the dialog: `true` = the group of photos at the top of "What we found" holds EVERY ticked photo, so a photo linked to a problem is
   * there AND under its problem. Left out (the shipped page, picture A) = the top group holds only the photos linked to no problem and on no step.
   */
  everyPhotoAtTop?: boolean;
}

/** The choices a saved page stands for (its own switches and wording); the roster is not one of them. A page made before the language switch existed brings its old `say` into the language it was written in. */
export function savedChoices(page: CasePatientPage): PageChoices {
  return { photoIds: page.photoIds, showName: page.showName, say: saysOf(page), ...(page.teeth === false ? { teeth: false as const } : {}), ...(page.specialists === true ? { showSpecialists: true } : {}), ...(page.team === true ? { showTeam: true } : {}) };
}

export interface PatientPageBuildOptions extends PageChoices {
  /** The case's photos with their full pictures (call `ensureFullPhotos` first, like the export does). */
  photos: readonly PhotoRecord[];
  /** The clinic's brand and number. Default: read from the settings. */
  brand?: PageBrand;
  /** The app's own address for the "Made with CaseCapture" link. Default: the address this app runs on. */
  origin?: string;
  /** Today as YYYY-MM-DD (tests). */
  today?: string;
  /** Already loaded wording (see `loadPageWording`), to avoid loading it twice. */
  wording?: PageWording | null;
}

export interface PatientPageBuild {
  /** The finished page, one self-contained text (pictures inside). */
  html: string;
  /** Its size in bytes as text (UTF-8). The encrypted upload is `ENCRYPTION_OVERHEAD` larger. */
  bytes: number;
  /** Fingerprint of what the patient reads (no times, no picture bytes): equal for an unchanged case. */
  hash: string;
  /** A face photo is on the page: the dentist must be told before it is sent. */
  hasFacePhotos: boolean;
  /** The words and structure the page was made from, in both languages. */
  content: BilingualContent;
  /** Pictures that had to be left out to stay under the size limit (0 normally). */
  droppedPhotos: number;
}

/** The page is too big even with no picture on it (it holds only text and a small logo, so this means something is badly wrong). */
export class PatientPageTooLargeError extends Error {
  constructor() {
    super('patient_page_too_large');
    this.name = 'PatientPageTooLargeError';
  }
}

/** Smaller and smaller pictures, tried in turn when the page does not fit. The first is the same as the share link's. */
const LEVELS: readonly { max: number; quality: number }[] = [
  { max: 1024, quality: 0.72 },
  { max: 800, quality: 0.6 },
  { max: 640, quality: 0.5 },
];

const wordingCache = new Map<string, Promise<SpecialtyWords>>();
/**
 * The plain words of ONE specialty: its chips and its labels (stage names, plan row titles), from one small file, loaded once. A failed load is NOT
 * remembered, and it throws: a page must never be made from unexplained chips because a download hiccuped.
 */
export function wordingFor(specialtyId: string): Promise<SpecialtyWords> {
  let p = wordingCache.get(specialtyId);
  if (!p) {
    p = Promise.all([loadPatientWording(specialtyId), loadPatientLabels(specialtyId)]).then(([chips, labels]) => ({ chips, labels }));
    wordingCache.set(specialtyId, p);
    p.catch(() => wordingCache.delete(specialtyId));
  }
  return p;
}

/** Every specialty a case's page draws on: its own, and one for each stage the dentist added from another specialty. */
export function specialtiesOf(c: Pick<CaseRecord, 'specialty' | 'journey'>): string[] {
  const added = (c.journey?.added ?? []).map((a) => a.specialty).filter((id): id is string => typeof id === 'string' && id !== '');
  return [...new Set([c.specialty, ...added])];
}

/** The wording of every specialty involved in the case (each stage is looked up in its own specialty's file). */
export async function loadWordingOf(own: string, ids: readonly string[]): Promise<PageWording> {
  const loaded = await Promise.all(ids.map((id) => wordingFor(id)));
  return { own, by: Object.fromEntries(ids.map((id, i) => [id, loaded[i]!])) };
}

export const loadPageWording = (c: Pick<CaseRecord, 'specialty' | 'journey'>): Promise<PageWording> => loadWordingOf(c.specialty, specialtiesOf(c));

/** A specialty's name in both languages, for the title of a stage added from it. */
const nameOfSpecialty = (id: string): { en: string; ar: string } => {
  const sp = getSpecialty(id);
  return { en: sp.name, ar: sp.nameAr || sp.name };
};

const meta = (photos: readonly PhotoRecord[]) => photos.map((p) => ({ id: p.id, category: p.category, cover: p.cover, order: p.order }));

/**
 * The content of the page for a case with these choices, without any picture work (cheap): what the dialog lists as "What the patient will read",
 * and what `needsUpdate` compares. `photos` may be the records without their pictures' worth of work, only their ids, categories and order are read.
 */
export function contentFor(c: CaseRecord, sp: Specialty, wording: PageWording | null, choices: PageChoices, photos: readonly Pick<PhotoRecord, 'id' | 'category' | 'cover' | 'order'>[], brand: PageBrand = pageBrand(), today?: string): BilingualContent {
  return patientPageContents(c, sp, wording, { ...choices, photos, ...brand, today, specialtyName: nameOfSpecialty, retention: retentionOption(c) });
}

/**
 * The patient page for a case, in English and in Arabic (the patient switches on the page): the words (from the case, the plain-language twins and the dentist's own edits), the chosen pictures at 1024 px / JPEG 72 %
 * (smaller if the page would not fit), rendered as one document. Nothing here talks to the server.
 */
export async function buildPatientPage(c: CaseRecord, sp: Specialty, opts: PatientPageBuildOptions): Promise<PatientPageBuild> {
  const brand = opts.brand ?? pageBrand();
  const wording = opts.wording !== undefined ? opts.wording : await loadPageWording(c);
  const origin = opts.origin ?? publicOrigin();
  const choices: PageChoices = { photoIds: opts.photoIds, showName: opts.showName, say: opts.say, ...(opts.teeth === false ? { teeth: false as const } : {}), ...(opts.showSpecialists ? { showSpecialists: true } : {}), ...(opts.showTeam ? { showTeam: true } : {}), ...(opts.roster ? { roster: opts.roster } : {}), ...(opts.everyPhotoAtTop ? { everyPhotoAtTop: true } : {}) };
  // The pages of the same case must give the same fingerprint wherever they are built, so it comes from the content that was ASKED for.
  const asked = contentFor(c, sp, wording, choices, meta(opts.photos), brand, opts.today);
  const hash = hashOfContent(asked);

  const byId = new Map(opts.photos.map((p) => [p.id, p]));
  const logo = asked.en.clinic.logo ? await shrinkDataUrl(asked.en.clinic.logo, LOGO_MAX) : null;
  const base = mapContents(asked, (x) => ({ ...x, clinic: { ...x.clinic, logo } }));
  const hasFacePhotos = hasFacePhoto(
    pagePhotoIds(asked.en),
    sp,
    meta(opts.photos),
  );

  // Pictures are turned into text ONE AT A TIME (a case holds dozens of multi-megabyte photos; doing them all at once runs a phone out of memory).
  const made = new Map<string, Map<string, string>>();
  const imagesAt = async (level: number, ids: readonly string[]): Promise<Record<string, string>> => {
    const { max, quality } = LEVELS[level]!;
    const store = made.get(`${level}`) ?? new Map<string, string>();
    made.set(`${level}`, store);
    const out: Record<string, string> = {};
    for (const id of ids) {
      const rec = byId.get(id);
      if (!rec) continue;
      if (!store.has(id)) {
        const small = await shrinkImage(rec.blob, max, quality);
        store.set(id, await blobToDataUrl(small?.blob ?? rec.blob));
      }
      out[id] = store.get(id)!;
    }
    return out;
  };

  const size = (html: string) => new TextEncoder().encode(html).length + ENCRYPTION_OVERHEAD;
  const render = (content: BilingualContent, images: Record<string, string>) => renderPatientPage(content, images, { origin });
  // Drop order when even the smallest pictures do not fit. A picture that is in several places (under its problem, under a step, in a sheet, in the top group of picture B) is only another `<use>`
  // of the same bytes, so each picture has ONE entry here and leaves every place at once. First the photos that are linked to nothing (last ticked first), then the ones linked to a
  // finding only, then a photo taken during a step, then the "after" and the "before" of the case, and the before / after pairs of the steps last.
  const stepRole = new Map<string, 'before' | 'after' | 'other'>();
  for (const s of base.en.stages) for (const x of s.steps) for (const p of x.photos ?? []) stepRole.set(p.id, p.role);
  const pairRole = new Map<string, 'before' | 'after' | 'other'>();
  for (const p of [...base.en.photos, ...base.en.found.flatMap((l) => l.photos ?? []), ...(base.en.alsoNoted ?? []).flatMap((l) => l.photos ?? [])]) if (p.role !== 'other') pairRole.set(p.id, p.role);
  const findingIds = new Set(findingPhotoIds(base.en));
  const rank = (id: string): number => {
    const onStep = stepRole.get(id);
    if (onStep === 'before') return 5;
    if (onStep === 'after') return 4;
    if (onStep === 'other') return 1;
    const role = pairRole.get(id);
    if (role === 'before') return 3;
    if (role === 'after') return 2;
    return findingIds.has(id) ? 1 : 0;
  };
  // The dentist's order of the photos: the one ticked last is dropped first among equals.
  const ticked = new Map<string, number>();
  opts.photoIds.forEach((id, i) => ticked.has(id) || ticked.set(id, i));
  const dropOrder = pagePhotoIds(base.en).map((id) => ({ id, i: ticked.get(id) ?? 0 })).sort((a, b) => rank(a.id) - rank(b.id) || b.i - a.i);

  let ids = pagePhotoIds(base.en);
  for (let level = 0; level < LEVELS.length; level++) {
    const images = await imagesAt(level, ids);
    const html = render(base, images);
    if (size(html) <= PATIENT_PAGE_MAX_BYTES) return { html, bytes: new TextEncoder().encode(html).length, hash, hasFacePhotos, content: base, droppedPhotos: 0 };
  }
  const last = LEVELS.length - 1;
  let dropped = 0;
  for (const { id: dropId } of dropOrder) {
    ids = ids.filter((id) => id !== dropId);
    dropped++;
    const keep = new Set(ids);
    const content = mapContents(base, (x) => withPhotos(x, keep));
    const html = render(content, await imagesAt(last, ids));
    if (size(html) <= PATIENT_PAGE_MAX_BYTES) return { html, bytes: new TextEncoder().encode(html).length, hash, hasFacePhotos: hasFacePhoto(ids, sp, meta(opts.photos)), content, droppedPhotos: dropped };
  }
  throw new PatientPageTooLargeError();
}
