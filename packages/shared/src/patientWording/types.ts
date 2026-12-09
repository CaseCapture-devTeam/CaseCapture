/** What a dentist's chip means for the patient, in plain words. One short fragment or sentence per language (at most 90 characters). */
export interface PlainWords {
  en: string;
  ar: string;
}

/** The plain-words twins of one specialty's preset chips, keyed by `wordingKey(chip text)`. */
export type WordingMap = Record<string, PlainWords>;

/** What a label of a stage (a steps column) or of a plan row means for the patient: plain-language twins keyed by `wordingKey(label)`. */
export interface LabelWording {
  stage: WordingMap;
  planRow: WordingMap;
}

/** Which kind of label: the name of a treatment stage (a steps column) or the title of a plan row. */
export type LabelKind = 'stage' | 'planRow';
