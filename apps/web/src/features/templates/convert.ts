import {
  CONTENT_ICONS,
  defaultContentDoc,
  validateContent,
  type ContentColumn,
  type ContentIssue,
  type ContentPlanRow,
  type ContentDoc,
  type SpecialtyContent,
} from '@casecapture/shared';
import type { Column, PhotoCategory, PlanRowSpec, ShotSpec, Specialty } from '@/features/specialties/catalog';
import { effectiveWidgets, isStandardClinical, type ClinicalConfig } from '@/features/specialties/widgets/clinicalConfig';
import { SECTION_KEYS, type NextSlots } from './types';

/**
 * A specialty as the editor tabs see it (the shape of the owner's content), carrying the hidden identity of each column
 * and plan row (`slot`, `key`) so the generic list editors keep it when they move, rename or patch a row. The checker
 * (the SAME rules the owner's content must follow) never sees those two fields: `validateDraft` strips them.
 */
export type DraftColumn = ContentColumn & { slot?: number };
export type DraftPlanRow = ContentPlanRow & { key?: string };
export interface DraftSpecialty extends Omit<SpecialtyContent, 'problem' | 'steps' | 'plan'> {
  problem: DraftColumn[];
  steps: DraftColumn[];
  plan: DraftPlanRow[];
  /** The dentist's choice of clinical tools and their settings. Missing = the template follows the standard tools. */
  clinical?: ClinicalConfig;
}

const ICONS = new Set<string>(CONTENT_ICONS);

/** Standard specialty (or the dentist's copy) → draft. Every column gets the slot it has now, every plan row its first name. */
export function toDraft(sp: Specialty): DraftSpecialty {
  const col = (c: Column, i: number): DraftColumn => ({ label: c.label, presets: [...c.presets], ...(c.neutral ? { neutral: [...c.neutral] } : {}), slot: c.slot ?? i });
  return {
    id: sp.id,
    enabled: true,
    builtIn: sp.builtIn,
    name: { en: sp.name, ar: sp.nameAr },
    desc: { en: sp.desc, ar: sp.descAr },
    icon: (ICONS.has(sp.icon) ? sp.icon : 'stethoscope') as SpecialtyContent['icon'],
    titles: { ...sp.titles },
    caseTypes: [...sp.caseTypes],
    problem: sp.problem.map(col),
    steps: sp.steps.map(col),
    plan: sp.plan.map((r) => ({ label: r.label, presets: [...r.presets], why: [...(r.why ?? [])], key: r.key ?? r.label })),
    findings: [...sp.findings],
    cc: [...sp.cc],
    photoCats: sp.photoCats.map((c) => ({ id: c.id, label: c.label, kind: c.kind as SpecialtyContent['photoCats'][number]['kind'] })),
    shots: sp.shots.map((s) => ({ label: s.label, cat: s.cat, icon: s.icon })),
    widgets: [...sp.widgets],
    ...(sp.clinical ? { clinical: structuredClone(sp.clinical) } : {}),
  };
}

/** The first unused slots for a specialty's columns (one more than the highest in use). */
export function initialNextSlots(sp: Pick<Specialty, 'problem' | 'steps'>): NextSlots {
  const next = (cols: Column[]) => cols.reduce((n, c, i) => Math.max(n, (c.slot ?? i) + 1), 0);
  return { problem: next(sp.problem), steps: next(sp.steps) };
}

/**
 * Give every column that has no slot yet the next free one (a new column), and every named plan row without a key its
 * name. Returns the same object when nothing needed doing.
 */
export function normalizeDraft(draft: DraftSpecialty, next: NextSlots): { draft: DraftSpecialty; next: NextSlots } {
  const cursor = { ...next };
  let changed = false;
  const slots = (cols: DraftColumn[], kind: keyof NextSlots): DraftColumn[] => {
    if (cols.every((c) => c.slot !== undefined)) return cols;
    changed = true;
    return cols.map((c) => (c.slot === undefined ? { ...c, slot: cursor[kind]++ } : c));
  };
  const problem = slots(draft.problem, 'problem');
  const steps = slots(draft.steps, 'steps');
  // A slot is never reused: make sure the cursor is beyond every slot in use (e.g. after an undo that brought a column back).
  for (const [kind, cols] of [['problem', problem], ['steps', steps]] as const) {
    for (const c of cols) if (c.slot !== undefined && c.slot >= cursor[kind]) cursor[kind] = c.slot + 1;
  }
  return changed ? { draft: { ...draft, problem, steps }, next: cursor } : { draft, next: cursor };
}

const tidy = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * Draft → the specialty the app uses (`base` supplies everything a dentist cannot edit). Labels are trimmed; plan rows get their key.
 * `identity` is for the dentist's OWN template: its name, Arabic name (the same as the name when none was given) and icon are the dentist's too.
 */
export function fromDraft(draft: DraftSpecialty, base: Specialty, opts: { identity?: boolean } = {}): Specialty {
  const col = (c: DraftColumn): Column => ({ label: tidy(c.label), presets: [...c.presets], ...(c.neutral ? { neutral: [...c.neutral] } : {}), ...(c.slot !== undefined ? { slot: c.slot } : {}) });
  const row = (r: DraftPlanRow): PlanRowSpec => {
    const label = tidy(r.label);
    const key = r.key ?? (label || undefined);
    return { label, presets: [...r.presets], why: [...r.why], ...(key ? { key } : {}) };
  };
  const cats: PhotoCategory[] = draft.photoCats.map((c) => ({ id: c.id, label: tidy(c.label), kind: c.kind }));
  const shots: ShotSpec[] = draft.shots.map((s) => ({ label: tidy(s.label), cat: s.cat, icon: s.icon }));
  // A clinical section that is just the standard tools, unchanged, is not kept: the template then follows the standard list again.
  const clinical = draft.clinical && !isStandardClinical(draft.clinical, base.widgets) ? tidyClinical(draft.clinical) : undefined;
  const identity: Partial<Specialty> = opts.identity
    ? { name: tidy(draft.name.en), nameAr: tidy(draft.name.ar) || tidy(draft.name.en), icon: draft.icon, desc: tidy(draft.desc.en), descAr: tidy(draft.desc.ar) || tidy(draft.desc.en) }
    : {};
  return {
    ...base,
    ...identity,
    problem: draft.problem.map(col),
    steps: draft.steps.map(col),
    plan: draft.plan.map(row),
    findings: [...draft.findings],
    cc: [...draft.cc],
    caseTypes: draft.caseTypes.map(tidy),
    photoCats: cats,
    shots,
    ...(clinical ? { clinical, widgets: effectiveWidgets(clinical) } : {}),
  };
}

/** The labels the dentist typed, tidied the way they are stored (spaces collapsed). Nothing else changes. */
function tidyClinical(cfg: ClinicalConfig): ClinicalConfig {
  return {
    ...cfg,
    tools: cfg.tools.map((t) =>
      t.own
        ? { ...t, own: t.own.map((o) => ({ ...o, label: tidy(o.label), ...(o.unit !== undefined ? { unit: tidy(o.unit) } : {}), ...(o.options ? { options: o.options.map((c) => ({ ...c, label: tidy(c.label) })) } : {}) })) }
        : t,
    ),
  };
}

/* ------------------------------ checking with the owner's rules ------------------------------ */

let skeleton: ContentDoc | null = null;

/**
 * The problems in a draft, found with the very same checker the server uses for the owner's content (lengths, list sizes,
 * duplicates, shots pointing at missing categories ...). Only the sections a dentist can edit are reported.
 */
export function validateDraft(draft: DraftSpecialty): ContentIssue[] {
  skeleton ??= defaultContentDoc();
  const id = draft.id;
  const item: SpecialtyContent = {
    id,
    enabled: true,
    builtIn: false,
    name: { en: 'x', ar: 'x' },
    desc: { en: 'x', ar: 'x' },
    icon: 'stethoscope',
    titles: { problem: 'x', steps: 'x', plan: 'x' },
    caseTypes: draft.caseTypes,
    problem: draft.problem.map(({ label, presets, neutral }) => ({ label, presets, ...(neutral ? { neutral } : {}) })),
    steps: draft.steps.map(({ label, presets }) => ({ label, presets })),
    plan: draft.plan.map(({ label, presets, why }) => ({ label, presets, why })),
    findings: draft.findings,
    cc: draft.cc,
    photoCats: draft.photoCats,
    shots: draft.shots,
    widgets: [],
  };
  const doc: ContentDoc = { ...skeleton, specialties: { order: [id], items: { [id]: item } } };
  const prefix = `specialties.items.${id}.`;
  return validateContent(doc).filter((i) => i.path.startsWith(prefix) && (SECTION_KEYS as readonly string[]).includes(i.path.slice(prefix.length).split('.')[0] ?? ''));
}

/* ------------------------------ a dentist's own template: its name ------------------------------ */

/** The longest name of an own template (it is printed on slides, cards and in the pickers). */
export const OWN_NAME_MAX = 40;

/**
 * Problems with the name of an own template: the English name is required and at most OWN_NAME_MAX characters; the Arabic one is optional (the
 * English is then shown in both languages) and has the same limit. The paths are the ones the shared checker would use, so the screen finds them.
 */
export function validateOwnName(draft: Pick<DraftSpecialty, 'id' | 'name'>): ContentIssue[] {
  const base = `specialties.items.${draft.id}.name`;
  const out: ContentIssue[] = [];
  const en = tidy(draft.name.en);
  const ar = tidy(draft.name.ar);
  if (!en) out.push({ path: `${base}.en`, code: 'required', message: 'This cannot be empty.' });
  else if ([...en].length > OWN_NAME_MAX) out.push({ path: `${base}.en`, code: 'too_long', message: 'This is too long.' });
  if ([...ar].length > OWN_NAME_MAX) out.push({ path: `${base}.ar`, code: 'too_long', message: 'This is too long.' });
  return out;
}
