import { plainAnalysisWords, plainLabel, plainShort, plainWords, shortened, type LabelKind, type LabelWording, type WordingMap } from '@casecapture/shared';

/**
 * The plain-language wording a page is made from. A case can involve SEVERAL specialties: its own, and one more for every stage the dentist added
 * from another specialty (an endodontic stage in a periodontal case). Each specialty has its own small wording file (chips, stage names, plan row
 * titles), so a page loads every one of them and looks each line up in the file of the specialty it belongs to. Pure lookups: loading is in `build.ts`.
 */

/** One specialty's wording: its chips and its labels. Null = that specialty has none (a custom one). */
export interface SpecialtyWords {
  chips: WordingMap | null;
  labels: LabelWording | null;
}

export interface PageWording {
  /** The case's own specialty. */
  own: string;
  /** Every specialty involved, by id. */
  by: Readonly<Record<string, SpecialtyWords>>;
}

/** The ids to try, most specific first: the line's own specialty, then the case's, then every other one that was loaded (each once). */
function order(w: PageWording, specialtyId: string): string[] {
  return [...new Set([specialtyId, w.own, ...Object.keys(w.by)])];
}

/**
 * The plain words of a chip: the file of the specialty the chip belongs to, else the case's own, else any loaded file (the same chip means the same
 * thing in every specialty: the glossary keeps it so). Null when no file knows it: the caller shows the chip as typed.
 */
export function chipTwin(w: PageWording | null, specialtyId: string, chip: string, lang: 'en' | 'ar'): string | null {
  if (!w) return null;
  for (const id of order(w, specialtyId)) {
    const twin = plainWords(w.by[id]?.chips ?? null, chip, lang);
    if (twin) return twin;
  }
  // a problem a clinical tool suggests (the analyses) is no preset of any specialty: its twin is in the shared table of those
  return plainAnalysisWords(chip, lang);
}

/**
 * A SHORT name for a problem chip, for a line that only names it ("for Flat jaw angle"): the chip's own short name, else its twin cut short, else null (the caller then uses the chip as typed).
 * Never the whole sentence of the twin.
 */
export function chipShortName(w: PageWording | null, specialtyId: string, chip: string, lang: 'en' | 'ar'): string | null {
  const own = plainShort(chip, lang);
  if (own) return own;
  const twin = chipTwin(w, specialtyId, chip, lang);
  return twin ? shortened(twin) : null;
}

/** The plain words of a stage name or a plan row title, looked up the same way as a chip. */
export function labelTwin(w: PageWording | null, kind: LabelKind, label: string, lang: 'en' | 'ar', specialtyId: string = w?.own ?? ''): string | null {
  if (!w) return null;
  for (const id of order(w, specialtyId)) {
    const twin = plainLabel(w.by[id]?.labels ?? null, kind, label, lang);
    if (twin) return twin;
  }
  return null;
}

/** A wording with one specialty's chips only (tests, and callers that have just the chips). */
export function chipsOnly(own: string, chips: WordingMap | null): PageWording {
  return { own, by: { [own]: { chips, labels: null } } };
}
