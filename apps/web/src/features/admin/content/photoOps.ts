import { CONTENT_LIMITS, KNOWN_WIDGET_IDS, RESERVED_PHOTO_CAT_IDS, WIDGET_CATALOGUE, type ContentPhotoCat, type ContentShot, type SpecialtyContent } from '@casecapture/shared';
import { lc } from './chips';

/** Pure edits for a specialty's photo categories, shot checklist and widget list. */

/** Same rule as the shared checker for a photo category id. */
export const PHOTO_CAT_ID_RE = /^[a-z][a-z0-9_-]{0,30}$/;

export type CategoryIdProblem = 'invalid' | 'reserved' | 'duplicate' | null;

/** What is wrong with `id` as the id of category number `index` (null = fine). */
export function checkCategoryId(cats: readonly ContentPhotoCat[], index: number, id: string): CategoryIdProblem {
  if (!PHOTO_CAT_ID_RE.test(id)) return 'invalid';
  if ((RESERVED_PHOTO_CAT_IDS as readonly string[]).includes(id)) return 'reserved';
  if (cats.some((c, i) => i !== index && lc(c.id) === lc(id))) return 'duplicate';
  return null;
}

/** The shots that belong to a category. */
export const shotsUsing = (shots: readonly ContentShot[], catId: string): number => shots.filter((s) => s.cat === catId).length;

/** Give a category a new id; the shots that pointed at the old id follow it. */
export function renameCategoryId(sp: SpecialtyContent, index: number, id: string): SpecialtyContent {
  const old = sp.photoCats[index]?.id;
  if (old === undefined || old === id) return sp;
  return {
    ...sp,
    photoCats: sp.photoCats.map((c, i) => (i === index ? { ...c, id } : c)),
    shots: sp.shots.map((s) => (s.cat === old ? { ...s, cat: id } : s)),
  };
}

/** Delete a category and the shots that belonged to it (a shot cannot point at nothing). */
export function removeCategory(sp: SpecialtyContent, index: number): SpecialtyContent {
  const cat = sp.photoCats[index];
  if (!cat) return sp;
  return { ...sp, photoCats: sp.photoCats.filter((_, i) => i !== index), shots: sp.shots.filter((s) => s.cat !== cat.id) };
}

/** An id for a new category that no other category has ("category-2", "category-3" …). */
export function nextCategoryId(cats: readonly ContentPhotoCat[]): string {
  const taken = new Set(cats.map((c) => lc(c.id)));
  for (let n = cats.length + 1; n < 1000; n++) {
    const id = `category-${n}`;
    if (!taken.has(id)) return id;
  }
  return `category-${Date.now() % 100000}`;
}

export const canAddCategory = (sp: Pick<SpecialtyContent, 'photoCats'>): boolean => sp.photoCats.length < CONTENT_LIMITS.photoCats.max;
export const canAddShot = (sp: Pick<SpecialtyContent, 'shots'>): boolean => sp.shots.length < CONTENT_LIMITS.shots.max;

/* ------------------------------ widgets ------------------------------ */

const KNOWN = new Set<string>(KNOWN_WIDGET_IDS);
const CATALOGUE = new Map(WIDGET_CATALOGUE.map((w) => [w.id as string, w] as const));

/** How the console names a clinical tool (its catalogue entry, in the language shown); an id the app does not know is shown as it is. */
export const widgetName = (id: string, lang: string): string => CATALOGUE.get(id)?.name[lang.startsWith('ar') ? 'ar' : 'en'] ?? id;
export const widgetHelp = (id: string, lang: string): string => CATALOGUE.get(id)?.help[lang.startsWith('ar') ? 'ar' : 'en'] ?? '';
export const isKnownWidget = (id: string): boolean => KNOWN.has(id);

/** Tick or untick a widget, keeping the order of the ones already there (new ones go last). */
export function toggleWidget(widgets: readonly string[], id: string, on: boolean): string[] {
  if (on) return widgets.includes(id) ? [...widgets] : [...widgets, id];
  return widgets.filter((w) => w !== id);
}

/** Widget ids in the list that this version of the app does not know (it ignores them; the owner can clean them up). */
export const unknownWidgets = (widgets: readonly string[]): string[] => widgets.filter((w) => !KNOWN.has(w));
