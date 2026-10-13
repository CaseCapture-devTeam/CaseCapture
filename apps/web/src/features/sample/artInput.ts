/** What the drawing kit is given for a picture of a sample: the recipe's tooth chart of findings, the treatments it decides, and its look. Pure and light (no drawing code). */
import type { ArtInput } from './art/types';
import type { RecipePhoto, SampleRecipe } from './recipe';

export function artInputOfRecipe(recipe: SampleRecipe, spec?: Pick<RecipePhoto, 'tooth'>): ArtInput {
  const chart: ArtInput['chart'] = { teeth: {} };
  for (const [option, teeth] of Object.entries(recipe.teeth?.findings ?? {})) {
    for (const fdi of teeth) (chart.teeth[fdi] ??= { status: [] }).status.push(option);
  }
  const plan: ArtInput['plan'] = { teeth: {} };
  for (const t of recipe.treatments ?? []) for (const fdi of t.teeth) (plan.teeth[fdi] ??= { plan: [] }).plan.push(t.item);
  const dentition = recipe.teeth?.dentition;
  const look = { ...(dentition && !recipe.look.dentition ? { dentition } : {}), ...recipe.look, ...(spec?.tooth ? { focusTooth: spec.tooth } : {}) };
  return { look, chart, plan };
}
