import type { PartId } from '@/features/howItWorks/logic';

/**
 * THE SCREEN GUIDES. One entry here + its words (`i18n.ts`) gives a screen a "Guide" button: put `<GuideButton id="..." />` in the screen's title row and
 * it opens a small sheet with the moving tutorial, a few short points and a link to the full story. Nothing else needs to be written.
 *
 * - `titleKey`: the screen's own name (the sheet's title and the button's label), an existing translation key.
 * - `points`: translation keys of 3 to 5 short lines, an instruction each, verb first, no filler. `ordered` numbers them when the order matters.
 * - `scene`: which scene of the "How it works" story plays inline (its 1-based number as in `?scene=N`, and the part it belongs to). Leave it out when the
 *   story has no scene for the screen: the sheet then shows the points and the link only.
 * - `more`: the part the "Watch the full story" link opens. Leave it out for no link.
 *
 * This file holds no words and imports nothing at run time: it is cheap to load with the editor. The story's drawings are loaded only when a sheet opens.
 */
export interface GuideDef {
  titleKey: string;
  points: readonly string[];
  ordered?: boolean;
  scene?: { part: PartId; scene?: number };
  more?: { part: PartId };
}

/** The keys of `n` points of a guide: `guide.<id>.p1` ... `guide.<id>.p<n>`. */
const points = (id: string, n: number): string[] => Array.from({ length: n }, (_, i) => `guide.${id}.p${i + 1}`);

export const GUIDES = {
  photos: { titleKey: 'steps.photos', points: points('photos', 4), scene: { part: 1, scene: 1 }, more: { part: 1 } },
  patient: { titleKey: 'steps.patient', points: points('patient', 3), scene: { part: 1, scene: 2 }, more: { part: 1 } },
  diagnose: { titleKey: 'cycle.diagnose', points: points('diagnose', 5), ordered: true, scene: { part: 1, scene: 3 }, more: { part: 1 } },
  plan: { titleKey: 'cycle.plan', points: points('plan', 5), ordered: true, scene: { part: 1, scene: 4 }, more: { part: 1 } },
  track: { titleKey: 'cycle.track', points: points('track', 4), scene: { part: 1, scene: 5 }, more: { part: 1 } },
  notes: { titleKey: 'steps.notes', points: points('notes', 3), more: { part: 1 } },
  export: { titleKey: 'steps.export', points: points('export', 4), scene: { part: 1, scene: 8 }, more: { part: 1 } },
} as const satisfies Record<string, GuideDef>;

export type GuideId = keyof typeof GUIDES;

export const GUIDE_IDS = Object.keys(GUIDES) as GuideId[];

/** The address of the story part a guide links to. */
export function moreAddress(def: GuideDef): string | null {
  return def.more ? `/how-it-works?part=${def.more.part}` : null;
}
