/**
 * The "shown first" lists the app shipped BEFORE the gap-filling release (copied exactly, never edited). A published document, or a dentist's
 * own options, that still holds one of these lists unchanged has not customised it: the app then uses the current built-in list instead
 * (`withoutUntouchedFirst` in the shared package). A list that differs in any way is the owner's / the dentist's own choice and wins.
 * A specialty that had no entry here has never had a built-in list, so a list for it is always a custom one.
 * No imports: the module is tiny and sits in the first download (`content/merge.ts` reads it).
 */
const PLAN: Readonly<Record<string, readonly string[]>> = {
  ortho: ['extraction', 'orthoMove', 'restoration', 'observe'],
  aligner: ['orthoMove', 'extraction', 'restoration', 'whitening'],
  endo: ['rct', 'retreatment', 'postCore', 'crown', 'onlay', 'restoration', 'extraction'],
  perio: ['scaling', 'perioSurgery', 'extraction', 'implant', 'observe'],
  prostho: ['crown', 'bridgeAbutment', 'bridgePontic', 'implant', 'onlay', 'veneer', 'postCore', 'extraction'],
  fullrehab: ['crown', 'bridgeAbutment', 'bridgePontic', 'implant', 'extraction', 'onlay', 'veneer', 'postCore', 'rct', 'scaling', 'perioSurgery'],
  implant: ['implant', 'extraction', 'bridgePontic', 'bridgeAbutment', 'crown'],
  surgery: ['extraction', 'implant', 'observe', 'restoration'],
  pedo: ['pulpotomy', 'ssc', 'spaceMaintainer', 'sealant', 'restoration', 'extraction'],
  cosmetic: ['veneer', 'whitening', 'crown', 'onlay', 'restoration'],
  resto: ['restoration', 'onlay', 'crown', 'rct', 'postCore', 'extraction'],
  general: ['restoration', 'crown', 'rct', 'extraction', 'scaling', 'implant'],
};

const FINDINGS: Readonly<Record<string, readonly string[]>> = {
  ortho: ['missing', 'impacted', 'extraction', 'caries', 'restoration', 'mobile'],
  aligner: ['missing', 'impacted', 'caries', 'restoration', 'crown', 'implant'],
  endo: ['missing', 'caries', 'restoration', 'rct', 'crown'],
  perio: ['mobile', 'missing', 'caries', 'restoration', 'crown', 'implant', 'extraction'],
  prostho: ['missing', 'crown', 'abutment', 'pontic', 'implant', 'rct', 'restoration', 'extraction'],
  fullrehab: ['missing', 'caries', 'restoration', 'crown', 'abutment', 'pontic', 'implant', 'rct', 'fractured', 'mobile', 'extraction'],
  implant: ['missing', 'implant', 'extraction', 'impacted', 'crown', 'pontic', 'abutment'],
  surgery: ['impacted', 'extraction', 'missing', 'fractured', 'implant', 'mobile'],
  pedo: ['caries', 'restoration', 'missing', 'extraction', 'fractured', 'mobile', 'crown'],
  cosmetic: ['restoration', 'crown', 'fractured', 'caries', 'missing', 'implant'],
  resto: ['caries', 'restoration', 'crown', 'rct', 'fractured', 'missing', 'extraction'],
  general: ['caries', 'restoration', 'missing', 'rct', 'crown', 'extraction', 'implant'],
};

/** The previous built-in lists in the shape of `ToothOptionTree.firstBySpecialty`. */
export const LEGACY_FIRST_BY_SPECIALTY: Readonly<Record<string, { findings: string[]; plan: string[] }>> = Object.fromEntries(
  Object.keys(PLAN).map((sp) => [sp, { findings: [...FINDINGS[sp]], plan: [...PLAN[sp]] }]),
);
