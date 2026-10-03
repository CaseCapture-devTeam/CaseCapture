import {
  BUILTIN_EXPORT_DEFAULTS,
  EXPORT_CATALOG,
  contentAllows,
  type ContentDoc,
  type ExportAccessKind,
  type ExportDefaults,
  type LicenceClaims,
} from '@casecapture/shared';
import type { OutputSettings } from '@/domain/types';
import { useSession } from '@/features/auth/session';
import { useContent } from './store';

/**
 * Export designs per plan, export defaults and the watermark line — all decided by the owner in the published content.
 * Exports are generated on the dentist's device, so this is a product rule (what the pickers offer), not a security
 * boundary; the server only ever enforces case counts and formats.
 */

/** The output settings that are a choice of design (the ones a plan can lock). */
export type DesignKey = 'style' | 'theme' | 'design' | 'istyle' | 'motion' | 'ifont' | 'arrange' | 'bgfx';
export const DESIGN_KEYS: readonly DesignKey[] = ['style', 'theme', 'design', 'istyle', 'motion', 'ifont', 'arrange', 'bgfx'];

export const ACCESS_KIND: Record<DesignKey, ExportAccessKind> = {
  style: 'exportStyles',
  theme: 'themes',
  design: 'designs',
  istyle: 'webStyles',
  motion: 'motions',
  ifont: 'fonts',
  arrange: 'arranges',
  bgfx: 'backgrounds',
};

/**
 * The plan code the licence card carries ('trial' for the free trial). null = a card without plan details (an old one):
 * nothing is locked for it.
 */
export function planCodeOf(licence: Pick<LicenceClaims, 'plan'> | null | undefined): string | null {
  return licence?.plan?.id ?? null;
}

export function isDesignAllowed(doc: ContentDoc | null, key: DesignKey, id: string | undefined, planCode: string | null): boolean {
  // No style chosen ("my own look", every older case) is never locked.
  if (planCode === null || id === undefined) return true;
  return contentAllows(doc, ACCESS_KIND[key], id, planCode);
}

/** The design ids in the app, in their catalogue order. */
const idsOf = (key: DesignKey): string[] => Object.keys(EXPORT_CATALOG[ACCESS_KIND[key]]);

/**
 * Replace every locked choice with one the plan may use: the owner's default when the plan may use it, otherwise the first
 * design it may use. A choice nobody may use is left as it is (there is nothing better to offer).
 */
export function resolveOutput(
  output: OutputSettings,
  doc: ContentDoc | null,
  planCode: string | null,
): { output: OutputSettings; changed: DesignKey[] } {
  const next = { ...output };
  const changed: DesignKey[] = [];
  for (const key of DESIGN_KEYS) {
    if (isDesignAllowed(doc, key, output[key], planCode)) continue;
    if (key === 'style') {
      // A style the plan does not include falls back to no style: the case's own theme, layout and web style (never another style by surprise).
      delete next.style;
      changed.push('style');
      continue;
    }
    const preferred = (doc?.exportDefaults ?? BUILTIN_EXPORT_DEFAULTS)[key];
    const pick = isDesignAllowed(doc, key, preferred, planCode)
      ? preferred
      : idsOf(key).find((id) => isDesignAllowed(doc, key, id, planCode));
    if (pick && pick !== output[key]) {
      next[key] = pick;
      changed.push(key);
    }
  }
  return { output: next, changed };
}

/** What a NEW case starts with (the owner's export defaults, adjusted to what this plan may use). */
export function newCaseOutput(doc: ContentDoc | null, planCode: string | null): Pick<OutputSettings, DesignKey | 'transition' | 'lang'> {
  const d: ExportDefaults = doc?.exportDefaults ?? BUILTIN_EXPORT_DEFAULTS;
  const base = {
    theme: d.theme,
    design: d.design,
    istyle: d.istyle,
    motion: d.motion,
    ifont: d.ifont,
    arrange: d.arrange,
    bgfx: d.bgfx,
    transition: d.transition,
    lang: d.lang,
  };
  const { output } = resolveOutput({ formats: ['pptx'], ...base }, doc, planCode);
  return {
    theme: output.theme,
    design: output.design,
    istyle: output.istyle,
    motion: output.motion,
    ifont: output.ifont,
    arrange: output.arrange,
    bgfx: output.bgfx,
    transition: output.transition,
    lang: output.lang,
  };
}

/** The line printed on exports of plans that have a watermark. */
export function watermarkFor(doc: ContentDoc | null, lang: 'en' | 'ar'): string {
  const w = (doc?.exportDefaults ?? BUILTIN_EXPORT_DEFAULTS).watermarkText;
  return (lang === 'ar' ? w.ar : w.en) || BUILTIN_EXPORT_DEFAULTS.watermarkText.en;
}

/** Current plan code + a lock test, for screens. Re-renders when the content or the licence changes. */
export function useDesignAccess() {
  const doc = useContent((s) => s.doc);
  const planCode = planCodeOf(useSession((s) => s.licence));
  return {
    doc,
    planCode,
    allows: (key: DesignKey, id: string) => isDesignAllowed(doc, key, id, planCode),
  };
}
