/** The parts of the Plan page the dentist goes through in order (see `PlanChapter`). A link can lead into one of them. */
export type FoldName = 'choose' | 'steps' | 'summary' | 'why';
export const FOLDS: readonly FoldName[] = ['choose', 'steps', 'summary', 'why'];

/** `#choose`, `#steps`, `#summary` or `#why` at the end of the address: the part it names. */
export const foldOfHash = (hash: string): FoldName | null => FOLDS.find((k) => hash === `#${k}`) ?? null;
