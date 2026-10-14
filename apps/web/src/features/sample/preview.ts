/**
 * The before / after pair a sample's card shows before the sample exists: the recipe's own before and after pictures, drawn by the same kit, as image addresses.
 * Lazily imported (it pulls the drawing kit), so the Home page only pays for it when the card is on screen.
 */
import type { Lang } from '@/features/specialties/widgets/schema';
import { drawing } from './art';
import { artInputOfRecipe } from './artInput';
import { loadRecipe } from './recipes';
import type { RecipePhoto } from './recipe';

const asUrl = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const LOOKS = new Set(['smile', 'retracted']);

export interface PreviewPair {
  before: string;
  after: string;
}

/** The first before picture and the first after picture of the recipe, preferring the ones that show a mouth (a smile or a retracted view) over an X-ray. */
export function pickPair(photos: readonly RecipePhoto[]): { before: RecipePhoto; after: RecipePhoto } | null {
  const rank = (p: RecipePhoto) => (LOOKS.has(p.kind) ? 0 : 1);
  const best = (role: 'before' | 'after') => [...photos].filter((p) => p.role === role).sort((a, b) => rank(a) - rank(b))[0];
  const before = best('before');
  const after = best('after');
  return before && after ? { before, after } : null;
}

export async function previewPair(specialtyId: string, lang: Lang): Promise<PreviewPair | null> {
  const recipe = await loadRecipe(specialtyId);
  const pair = recipe ? pickPair(recipe.photos) : null;
  if (!recipe || !pair) return null;
  const make = (p: RecipePhoto) => asUrl(drawing(p.kind, p.phase, artInputOfRecipe(recipe, p), lang).svg);
  return { before: make(pair.before), after: make(pair.after) };
}
