/**
 * WHERE a recorded tooth-chart item goes in THIS specialty's problem list. Every specialty names its problem columns its own way ("Missing / failing teeth",
 * "Pulpal diagnosis", "Dental"...), so the table below says, per specialty and per option (or branch), which column to try, best first. Each name is the
 * STANDARD column's label; it is resolved through the same `placementOf` the suggestion chips use, so a dentist's own template that renamed, moved or
 * dropped a column still works (a column is found by its slot, then by its label).
 *
 * Order of tries: the option's own hints (the most specific entry: `pulp.apicalPeriodontitis` before `pulp`), then the specialty's default hints, then a few
 * generic names, then any column of this case's specialty whose label reads like findings. Nothing found = the item is not placed in the problem list (it
 * can still be a key finding). Never throws. The owner's review document can be generated from `COLUMN_HINTS`.
 */
import { ancestorsOf } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import type { Suggested } from '@/features/specialties/widgets/schema';
import { placementOf, type Placement } from '@/features/specialties/widgets/suggest';

export interface ColumnHints {
  /** Tried when no entry of `by` covers the option. */
  default: readonly string[];
  /** Option id (or the root, which covers its whole branch) → the columns to try. */
  by?: Readonly<Record<string, readonly string[]>>;
}

export const COLUMN_HINTS: Readonly<Record<string, ColumnHints>> = {
  // Problem list: Pathology / Skeletal / Dental / Soft tissue
  ortho: {
    default: ['Dental'],
    by: { caries: ['Pathology', 'Dental'], pulp: ['Pathology', 'Dental'], rct: ['Pathology', 'Dental'], fractured: ['Pathology', 'Dental'], trauma: ['Pathology', 'Dental'], periodontal: ['Soft tissue', 'Dental'], recession: ['Soft tissue', 'Dental'] },
  },
  // Dental / Skeletal / Esthetic / (unnamed)
  aligner: { default: ['Dental'], by: { discoloured: ['Esthetic', 'Dental'], enamelDefect: ['Esthetic', 'Dental'] } },
  // Pulpal diagnosis / Periapical diagnosis / Clinical / Radiographic / (unnamed)
  endo: {
    default: ['Clinical / Radiographic'],
    by: {
      pulp: ['Pulpal diagnosis'],
      'pulp.apicalPeriodontitis': ['Periapical diagnosis'],
      'pulp.acuteAbscess': ['Periapical diagnosis'],
      'pulp.sinusTract': ['Periapical diagnosis'],
      'rct.periapical': ['Periapical diagnosis'],
    },
  },
  // Diagnosis / Risk factors / Clinical findings / (unnamed)
  perio: { default: ['Clinical findings'] },
  // Missing / failing teeth / Occlusion & function / Findings / (unnamed)
  prostho: {
    default: ['Findings'],
    by: {
      missing: ['Missing / failing teeth'],
      abutment: ['Missing / failing teeth'],
      pontic: ['Missing / failing teeth'],
      crown: ['Missing / failing teeth'],
      implant: ['Missing / failing teeth'],
      extraction: ['Missing / failing teeth'],
      fractured: ['Missing / failing teeth'],
      wear: ['Occlusion & function', 'Findings'],
    },
  },
  // Teeth & restorations / Occlusion & TMJ / Periodontium / Aesthetics & function
  fullrehab: {
    default: ['Teeth & restorations'],
    by: {
      wear: ['Occlusion & TMJ'],
      mobile: ['Periodontium'],
      periodontal: ['Periodontium'],
      recession: ['Periodontium'],
      discoloured: ['Aesthetics & function'],
      enamelDefect: ['Aesthetics & function'],
    },
  },
  // Edentulous site / Bone & soft tissue / Findings / (unnamed)
  implant: {
    default: ['Findings'],
    by: { missing: ['Edentulous site'], periodontal: ['Bone & soft tissue'], recession: ['Bone & soft tissue'], 'implant.periImplantitis': ['Bone & soft tissue'], 'implant.mucositis': ['Bone & soft tissue'] },
  },
  // Diagnosis / Clinical / Radiographic / Medical considerations / (unnamed)
  surgery: {
    default: ['Clinical / Radiographic'],
    by: { impacted: ['Diagnosis'], extraction: ['Diagnosis'], trauma: ['Diagnosis'], pulp: ['Diagnosis'], developmental: ['Diagnosis'], 'fractured.root': ['Diagnosis'], 'fractured.verticalRoot': ['Diagnosis'] },
  },
  // Behaviour / Dental findings / Caries risk / (unnamed)
  pedo: { default: ['Dental findings'] },
  // Esthetic concerns / Tooth findings / Gingival / soft tissue / (unnamed)
  cosmetic: {
    default: ['Tooth findings'],
    by: { discoloured: ['Esthetic concerns', 'Tooth findings'], malposition: ['Esthetic concerns', 'Tooth findings'], recession: ['Gingival / soft tissue'], periodontal: ['Gingival / soft tissue'] },
  },
  // Caries / defects / Clinical findings / Caries risk
  resto: {
    default: ['Clinical findings'],
    by: { caries: ['Caries / defects'], restoration: ['Caries / defects'], enamelDefect: ['Caries / defects'], fractured: ['Caries / defects'], 'wear.erosion': ['Caries / defects', 'Clinical findings'] },
  },
  // Lesion description / Site / Risk factors / Differential diagnosis
  oralmed: { default: ['Site'] },
  // Symptoms / Examination / Contributing factors / Diagnosis (DC/TMD)
  tmd: { default: ['Examination'], by: { wear: ['Contributing factors', 'Examination'] } },
  // Symptoms / Screening / Oral findings / (unnamed)
  sleep: { default: ['Oral findings'] },
  // Findings / Diagnosis / Notes / (unnamed)
  general: { default: ['Findings'] },
};

/** Names tried after a specialty's own hints (a specialty of the dentist's own, or one whose columns were renamed beyond recognition). */
export const GENERIC_HINTS: readonly string[] = ['Findings', 'Clinical findings', 'Clinical / Radiographic', 'Dental findings', 'Tooth findings', 'Dental', 'Examination', 'Diagnosis'];

/** The last resort: a column of the case's specialty that reads like a list of findings. */
const FINDINGS_LIKE = /find|clinical|diagnos|exam|dental|teeth|tooth|problem/i;

/** The hint names for an option in a specialty: its own (most specific first), the specialty default, then the generic ones, without repeats. */
export function hintsFor(specialtyId: string, optionId: string): string[] {
  const table = COLUMN_HINTS[specialtyId];
  let own: readonly string[] = [];
  for (const a of [...ancestorsOf(optionId)].reverse()) {
    const hit = table?.by?.[a];
    if (hit) {
      own = hit;
      break;
    }
  }
  return [...new Set([...own, ...(table?.default ?? []), ...GENERIC_HINTS])];
}

/**
 * The problem-list column an item goes in for THIS case and specialty, or null. `text` is the chip text (only used to tell whether it is already there).
 * `specialtyId` is the standard specialty the hints are written for (the template's own id keeps it; a template made from scratch only gets the generic names).
 */
export function problemPlacement(c: Pick<CaseRecord, 'problem' | 'findings'>, sp: Specialty, optionId: string, text: string): Placement | null {
  const fake = (hint: string): Suggested => ({ id: `problem|${hint.toLowerCase()}|${text.toLowerCase()}`, target: 'problem', hint: [hint], text, flag: false, from: [] });
  try {
    const caseLike = c as CaseRecord;
    for (const hint of hintsFor(sp.id, optionId)) {
      const found = placementOf(caseLike, sp, fake(hint));
      if (found && sp.problem[found.index]?.label.trim()) return found;
    }
    const index = sp.problem.findIndex((col) => col.label.trim() && FINDINGS_LIKE.test(col.label));
    if (index >= 0) {
      // let placementOf build the placement of that very column (its slot and learning field), through its own label
      return placementOf(caseLike, sp, fake(sp.problem[index].label));
    }
  } catch {
    /* a damaged specialty: not placed */
  }
  return null;
}
