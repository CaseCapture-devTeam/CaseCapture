/** ROUND 26 PROTOTYPE: draws the cosmetic sample's pictures with the app's own drawing kit (made-up drawings, no patient). */
import { drawing } from '@/features/sample/art';
import { artInputOfRecipe } from '@/features/sample/artInput';
import { recipe } from '@/features/sample/recipes/cosmetic';
import { PICS, type PicKey } from './story';

export interface Pic {
  url: string;
  w: number;
  h: number;
}

export function drawPictures(): Record<PicKey, Pic> {
  const out = {} as Record<PicKey, Pic>;
  for (const key of Object.keys(PICS) as PicKey[]) {
    const spec = recipe.photos.find((p) => p.name === PICS[key]);
    if (!spec) throw new Error(`no picture ${PICS[key]}`);
    const d = drawing(spec.kind, spec.phase, artInputOfRecipe(recipe, spec), 'en');
    out[key] = { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(d.svg)}`, w: d.w, h: d.h };
  }
  return out;
}
