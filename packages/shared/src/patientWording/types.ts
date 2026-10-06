/** What a dentist's chip means for the patient, in plain words. One short fragment or sentence per language (at most 90 characters). */
export interface PlainWords {
  en: string;
  ar: string;
}

/** The plain-words twins of one specialty's preset chips, keyed by `wordingKey(chip text)`. */
export type WordingMap = Record<string, PlainWords>;
