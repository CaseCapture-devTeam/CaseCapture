import type { ContentDoc, SpecialtyContent } from '@casecapture/shared';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES, type Specialty } from '@/features/specialties/catalog';

/**
 * How the published content and the built-in content become the specialties the app uses.
 *  - A published document wins over the built-ins. With no document (first run, offline) the built-ins are used.
 *  - Only ENABLED specialties are offered for a new case, in the published order …
 *  - … but a case that already exists always opens: a disabled specialty still resolves from the document, and one
 *    that is missing from the document falls back to the built-in copy (then to "general").
 *  - The dentist's own templates (custom) sit on top of everything and are never touched.
 */

const converted = new WeakMap<SpecialtyContent, Specialty>();

/** One specialty of the published content, in the shape the rest of the app already uses. */
export function specialtyFromContent(item: SpecialtyContent): Specialty {
  const hit = converted.get(item);
  if (hit) return hit;
  const sp: Specialty = {
    id: item.id,
    name: item.name.en,
    nameAr: item.name.ar,
    // Lucide icon key (the built-in copies still carry the old emoji; nothing draws either directly).
    icon: item.icon,
    desc: item.desc.en,
    descAr: item.desc.ar,
    titles: { ...item.titles },
    problem: item.problem.map((c) => ({ label: c.label, presets: [...c.presets] })),
    steps: item.steps.map((c) => ({ label: c.label, presets: [...c.presets] })),
    plan: item.plan.map((r) => ({ label: r.label, presets: [...r.presets], why: [...r.why] })),
    findings: [...item.findings],
    cc: [...item.cc],
    caseTypes: [...item.caseTypes],
    photoCats: item.photoCats.map((c) => ({ id: c.id, label: c.label, kind: c.kind })),
    shots: item.shots.map((s) => ({ label: s.label, cat: s.cat, icon: s.icon })),
    widgets: [...item.widgets],
    builtIn: item.builtIn,
  };
  converted.set(item, sp);
  return sp;
}

/** Find one specialty by id, whatever its state. Custom templates first, then the document, then the built-ins. */
export function resolveSpecialty(id: string, doc: ContentDoc | null, custom: readonly Specialty[]): Specialty {
  const mine = custom.find((c) => c.id === id);
  if (mine) return mine;
  const item = doc?.specialties.items[id];
  if (item) return specialtyFromContent(item);
  const builtIn = BUILT_IN_SPECIALTIES[id];
  if (builtIn) return builtIn;
  const general = doc?.specialties.items.general;
  return general ? specialtyFromContent(general) : BUILT_IN_SPECIALTIES.general;
}

/** The specialties a dentist can pick for a NEW case: enabled ones in the published order, then their own templates. */
export function listSpecialties(doc: ContentDoc | null, custom: readonly Specialty[]): Specialty[] {
  const base = doc
    ? doc.specialties.order
        .map((id) => doc.specialties.items[id])
        .filter((s): s is SpecialtyContent => !!s && s.enabled)
        .map(specialtyFromContent)
    : BUILT_IN_ORDER.map((id) => BUILT_IN_SPECIALTIES[id]);
  return [...base, ...custom];
}
