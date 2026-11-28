import { buildChatPreviewText, isChatPreviewCard, type ChatPreviewCard, type ChatPreviewKind, type ChatPreviewLang, type ChatPreviewWords } from '@casecapture/shared';
import type { CasePreviewPhoto, CaseRecord, PhotoRecord } from '@/domain/types';
import { photoCategoriesFor, type Specialty } from '@/features/specialties/catalog';
import { formatDoctor } from '@/lib/text';
import { firstNameOf } from '@/features/patientPage/content';

/**
 * CHAT LINK PREVIEW, the device's side of the decisions (CLAUDE.md rule 7, the eighth stated exception). Pure: what the words are, which photos may be offered, and whether a saved choice still holds.
 *
 * The rules, in one place:
 *  - Any photo of the case may be offered (a mouth photo, a face, a profile, an X-ray), except a photo set to "Don't use". (Changed 2026-11-25 from "intra-oral only"; the privacy paragraph and CLAUDE.md rule 7 must say so before release.)
 *  - A photo is used only if it is the case's choice (`CaseRecord.previewPhoto`; its `at` is stamped automatically). Since 2026-11-27 the dialog STARTS with the most fitting photo picked by
 *    itself (`bestPreviewPhoto`: a teeth photo first), and the dentist may change it or choose "no photo", which is kept as `NO_PREVIEW_PHOTO` so it is never picked again for him. A case
 *    with no choice saved yet (links made before) keeps the branded card on its automatic updates: an old link is not re-judged. The case agreement is confirmed when personal content is shared.
 *  - The patient's FIRST name is in the words only when the dentist's own switch for that link ("Show the patient's name" on a shared link, "Show the first name" on a patient page) is on. Never a surname, an age, a number.
 *  - A shared case link's words are English (shared cases are English-only); a patient page's follow the case's language.
 */

/** The language a link's preview is written in. */
export const previewLangOf = (kind: ChatPreviewKind, c: Pick<CaseRecord, 'output'>): ChatPreviewLang => (kind === 'share' ? 'en' : c.output?.lang === 'ar' ? 'ar' : 'en');

/** The specialty whose ready-made card a link falls back to (a specialty the dentist made up uses the general one). */
export const cardOf = (sp: Pick<Specialty, 'id'>): ChatPreviewCard => (isChatPreviewCard(sp.id) ? sp.id : 'general');

/** What the dentist's own switch decides about the patient's name, and the dentist's name: the inputs of the words. */
export interface WordsOptions {
  kind: ChatPreviewKind;
  /** The dentist's switch "Show the patient's name" for this link. */
  showName: boolean;
  /** The doctor as saved in Settings (the case's own doctor wins). */
  settingsDoctor: string;
}

/** The words of a card for this case and this kind of link. */
export function previewWords(c: Pick<CaseRecord, 'output' | 'casetype' | 'doctor' | 'patient'>, sp: Pick<Specialty, 'name' | 'nameAr'>, o: WordsOptions): ChatPreviewWords {
  const lang = previewLangOf(o.kind, c);
  return buildChatPreviewText({
    kind: o.kind,
    lang,
    specialty: lang === 'ar' ? sp.nameAr || sp.name : sp.name,
    caseType: c.casetype ?? '',
    doctor: formatDoctor(c.doctor || o.settingsDoctor || '', lang),
    firstName: o.showName ? firstNameOf(c.patient?.name ?? '') : null,
  });
}

/**
 * The photos a dentist may pick for the card: ANY photo of the case (the owner's decision of 2026-11-24 and 2026-11-25: faces, profiles and X-rays too, not only the mouth), in the case's order.
 * Only a photo set to "Don't use" is left out. The pick's time (`CaseRecord.previewPhoto.at`) is stamped automatically; a face photo is only sent after the case agreement is confirmed.
 */
export function usablePreviewPhotos<P extends Pick<PhotoRecord, 'category' | 'order'>>(sp: Specialty, photos: readonly P[]): P[] {
  const known = new Set(photoCategoriesFor(sp).map((x) => x.id));
  return photos.filter((p) => p.category !== 'unused' && known.has(p.category)).sort((a, b) => a.order - b.order);
}

/** The saved choice "no photo on the card" (the dentist removed the automatic pick): the branded card, and no automatic pick for this case again. */
export const NO_PREVIEW_PHOTO = 'none';

type PickablePhoto = Pick<PhotoRecord, 'id' | 'category' | 'order'> & Partial<Pick<PhotoRecord, 'cover' | 'phase' | 'unsure'>>;

/**
 * The most fitting photo for the card, picked by itself (the dentist can change it): a teeth photo first (it says "dentistry" at a glance and shows no face), the one the dentist made a
 * COVER photo, then a final-result one, then the case's first; with no teeth photo, a face or profile photo the same way; else the first usable photo. A photo still waiting in "Not sorted
 * yet" comes last (its kind is only a guess). Null when the case has no usable photo.
 */
export function bestPreviewPhoto<P extends PickablePhoto>(sp: Specialty, photos: readonly P[]): P | null {
  const usable = usablePreviewPhotos(sp, photos);
  if (!usable.length) return null;
  const kindOf = new Map(photoCategoriesFor(sp).map((x) => [x.id, x.kind]));
  const score = (p: P): number => {
    const kind = kindOf.get(p.category);
    const group = kind === 'intra' && p.category !== 'scan' ? 0 : kind === 'face' || kind === 'profile' ? 1 : kind === 'final' ? 2 : 3;
    return group * 1000 + (p.unsure ? 500 : 0) + (p.cover ? 0 : 100) + (p.phase === 'f' ? 0 : 10);
  };
  return [...usable].sort((a, b) => score(a) - score(b) || a.order - b.order)[0] ?? null;
}

/** What the dialog starts with: the case's own choice when it still holds, nothing when the dentist chose "no photo", else the most fitting photo. */
export function initialPreviewPick<P extends PickablePhoto>(c: Pick<CaseRecord, 'previewPhoto'>, sp: Specialty, photos: readonly P[]): string | null {
  if (c.previewPhoto?.id === NO_PREVIEW_PHOTO) return null;
  return usablePreviewPhoto(c, sp, photos)?.id ?? bestPreviewPhoto(sp, photos)?.id ?? null;
}

/** The choice to keep on the case for the dialog's pick: the photo, or "no photo" when there were photos to pick from and the dentist chose none (so he is not overruled next time). */
export function choiceToKeep(pick: string | null, at: number | null, offered: number): CasePreviewPhoto | null {
  if (pick) return { id: pick, at: at ?? Date.now() };
  return offered > 0 ? { id: NO_PREVIEW_PHOTO, at: Date.now() } : null;
}

/** Is this record a well-formed choice? (Used when a case is read from a file or from another device: a damaged record is dropped, never half-read.) */
export function parsePreviewPhoto(raw: unknown): CasePreviewPhoto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<CasePreviewPhoto>;
  if (typeof r.id !== 'string' || r.id.length === 0 || r.id.length > 64) return null;
  if (typeof r.at !== 'number' || !Number.isFinite(r.at) || r.at <= 0) return null;
  return { id: r.id, at: r.at };
}

/**
 * The photo the card may use right now: the saved choice, only if it still names a usable photo of this case. Anything else (the photo was deleted or moved to another category) is "no photo": the branded card.
 */
export function usablePreviewPhoto<P extends Pick<PhotoRecord, 'id' | 'category' | 'order'>>(c: Pick<CaseRecord, 'previewPhoto'>, sp: Specialty, photos: readonly P[]): P | null {
  const choice = parsePreviewPhoto(c.previewPhoto);
  if (!choice) return null;
  return usablePreviewPhotos(sp, photos).find((p) => p.id === choice.id) ?? null;
}
