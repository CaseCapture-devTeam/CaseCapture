import { buildChatPreviewText, isChatPreviewCard, type ChatPreviewCard, type ChatPreviewKind, type ChatPreviewLang, type ChatPreviewWords } from '@casecapture/shared';
import type { CasePreviewPhoto, CaseRecord, PhotoRecord } from '@/domain/types';
import { photoCategoriesFor, type Specialty } from '@/features/specialties/catalog';
import { formatDoctor } from '@/lib/text';
import { firstNameOf } from '@/features/patientPage/content';

/**
 * CHAT LINK PREVIEW, the device's side of the decisions (CLAUDE.md rule 7, the eighth stated exception). Pure: what the words are, which photos may be offered, and whether a saved choice still holds.
 *
 * The rules, in one place:
 *  - A photo is offered only if it is an INTRA-ORAL photo of the case (a category of kind 'intra'): never a face, a profile, a cephalogram, an OPG or any other picture of a person.
 *  - A photo is used only if the dentist picked it AND ticked "The patient agreed to show this photo in the link preview" (that is what `CaseRecord.previewPhoto` is). No tick, no photo: the branded card.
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

/** The photos a dentist may pick for the card: the intra-oral photos of the case (teeth only), in the case's order. Never a face, a profile or any other kind. */
export function teethPhotos<P extends Pick<PhotoRecord, 'category' | 'order'>>(sp: Specialty, photos: readonly P[]): P[] {
  const intra = new Set(photoCategoriesFor(sp).filter((x) => x.kind === 'intra').map((x) => x.id));
  return photos.filter((p) => intra.has(p.category)).sort((a, b) => a.order - b.order);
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
 * The photo the card may use right now: the saved choice, only if it still names an intra-oral photo of this case. Anything else (the photo was deleted or moved to another category, no agreement
 * on record) is "no photo": the branded card.
 */
export function usablePreviewPhoto<P extends Pick<PhotoRecord, 'id' | 'category' | 'order'>>(c: Pick<CaseRecord, 'previewPhoto'>, sp: Specialty, photos: readonly P[]): P | null {
  const choice = parsePreviewPhoto(c.previewPhoto);
  if (!choice) return null;
  return teethPhotos(sp, photos).find((p) => p.id === choice.id) ?? null;
}
