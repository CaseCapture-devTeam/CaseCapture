import { EXPORT_CATALOG, contentAllows, type ContentAccess, type ContentDoc, type ExportAccessKind } from '@casecapture/shared';

/**
 * The design-access matrix rules. Access to one design is `'all'` (every plan, including plans added later) or the
 * list of plan codes that may use it. The matrix shows one tick per plan, so ticks and stored values convert here.
 */

/** May this plan use the option? A missing entry means everyone (the app's rule too). */
export function allowsPlan(access: ContentAccess | undefined, code: string): boolean {
  return access === undefined || access === 'all' || access.includes(code);
}

/** Every plan ticked gives `'all'` (so plans added later are included); otherwise exactly the ticked codes, in plan order. */
export function normaliseAccess(codes: readonly string[], allCodes: readonly string[]): ContentAccess {
  const set = new Set(codes);
  if (allCodes.length > 0 && allCodes.every((c) => set.has(c))) return 'all';
  // Codes of plans that are no longer listed are kept, so nothing set earlier is lost by a tick elsewhere.
  const known = allCodes.filter((c) => set.has(c));
  const extra = [...set].filter((c) => !allCodes.includes(c));
  return [...known, ...extra];
}

/** Tick or untick one plan for one design. */
export function toggleCell(access: ContentAccess | undefined, code: string, on: boolean, allCodes: readonly string[]): ContentAccess {
  const current = access === undefined || access === 'all' ? [...allCodes] : [...access];
  const next = on ? (current.includes(code) ? current : [...current, code]) : current.filter((c) => c !== code);
  return normaliseAccess(next, allCodes);
}

/** The "All plans" switch of a row: on = `'all'`, off = nobody until plans are ticked one by one. */
export function setRow(on: boolean): ContentAccess {
  return on ? 'all' : [];
}

export const isAllPlans = (access: ContentAccess | undefined): boolean => access === undefined || access === 'all';

/** How many of the listed plans may use a design, for "3 of 4 plans". */
export function planCount(access: ContentAccess | undefined, allCodes: readonly string[]): number {
  return allCodes.filter((c) => allowsPlan(access, c)).length;
}

/** Order for the matrix columns: the free trial first, then the plans in their own order. */
export function orderPlans<T extends { code: string }>(plans: readonly T[]): T[] {
  return [...plans.filter((p) => p.code === 'trial'), ...plans.filter((p) => p.code !== 'trial')];
}

/* ------------------------------ export defaults ------------------------------ */

/** Which default field belongs to which access kind (transitions have no access rule). */
export const DEFAULT_ACCESS_KIND = {
  theme: 'themes',
  design: 'designs',
  istyle: 'webStyles',
  ifont: 'fonts',
  motion: 'motions',
  arrange: 'arranges',
  bgfx: 'backgrounds',
} as const satisfies Record<string, ExportAccessKind>;

export type DefaultField = keyof typeof DEFAULT_ACCESS_KIND;

/** Defaults a plan may not use (the app swaps those for a design that plan does have). */
export function defaultsLockedForPlan(doc: Pick<ContentDoc, 'exportAccess' | 'exportDefaults'>, planCode: string): DefaultField[] {
  return (Object.keys(DEFAULT_ACCESS_KIND) as DefaultField[]).filter((f) => !contentAllows(doc, DEFAULT_ACCESS_KIND[f], doc.exportDefaults[f], planCode));
}

/** Every design of a kind, as `{id, name}` for the matrix rows and the selects. */
export function catalogOptions(kind: ExportAccessKind | 'transitions'): { id: string; name: string }[] {
  return Object.entries(EXPORT_CATALOG[kind] as Record<string, string>).map(([id, name]) => ({ id, name }));
}
