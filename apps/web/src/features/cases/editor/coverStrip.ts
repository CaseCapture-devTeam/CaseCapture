/** The cover slide shows at most this many photos. */
export const COVER_MAX = 5;

interface Pic {
  id: string;
  category: string;
  cover: boolean;
  order: number;
}
interface Cat {
  id: string;
  kind: string;
}

/**
 * What the cover strip will contain. The photos the dentist ticked come first, in gallery order; when none are ticked
 * the export picks for them (profile, then face photos, then a few intraoral ones), so the same guess is shown as "auto".
 */
export function coverPreview<P extends Pic>(photos: readonly P[], cats: readonly Cat[]): { chosen: P[]; auto: P[]; over: number } {
  const sorted = [...photos].filter((p) => p.category !== 'unused').sort((a, b) => a.order - b.order);
  const chosen = sorted.filter((p) => p.cover);
  if (chosen.length) return { chosen: chosen.slice(0, COVER_MAX), auto: [], over: Math.max(0, chosen.length - COVER_MAX) };

  const inKind = (kind: string) => {
    const ids = new Set(cats.filter((c) => c.kind === kind).map((c) => c.id));
    return sorted.filter((p) => ids.has(p.category));
  };
  const face = inKind('face');
  const intra = inKind('intra');
  const lead = sorted.find((p) => p.category === 'profile') ?? face[0] ?? intra[0];
  const pick = [lead, ...face, ...intra.slice(0, 3)].filter((p): p is P => !!p);
  return { chosen: [], auto: pick.filter((p, i) => pick.indexOf(p) === i).slice(0, COVER_MAX), over: 0 };
}
