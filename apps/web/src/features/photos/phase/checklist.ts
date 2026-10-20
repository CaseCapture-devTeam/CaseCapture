import type { PhotoPhase, PhotoRecord } from '@/domain/types';
import type { PhotoCategory, ShotSpec } from '@/features/specialties/catalog';
import { takesPart, visitIdOf, type VisitInfo } from './phases';

/**
 * The shot checklist, kept per phase. A specialty lists its standard shots once; most of them are taken at the start AND again at the end (the same views), so they count in both
 * "Start records" and "Final records". A few belong to one phase only: a shot whose category is a "during treatment" one is a visit's shot, and the endodontic films are one
 * per phase (the pre-op film at the start, the working-length film during, the post-op film at the end). Everything else is the same shot twice.
 */

/** Which phases a category's shots belong to, when it is not both start and final: by category id (the built-in endodontic films), then by the kind of the category. */
const PHASES_BY_CAT: Readonly<Record<string, readonly PhotoPhase[]>> = {
  preop: ['s'],
  worklen: ['d'],
  postop: ['f'],
};

export function phasesOfShot(shot: Pick<ShotSpec, 'cat'>, cats: readonly Pick<PhotoCategory, 'id' | 'kind'>[]): readonly PhotoPhase[] {
  const byId = PHASES_BY_CAT[shot.cat];
  if (byId) return byId;
  const kind = cats.find((c) => c.id === shot.cat)?.kind;
  if (kind === 'during') return ['d'];
  if (kind === 'final') return ['f'];
  return ['s', 'f'];
}

/** One shot of the list and whether it is taken in this phase (or visit). */
export interface ShotRow {
  shot: ShotSpec;
  done: boolean;
}

/** The shots of one phase (or one visit) with how many are taken. */
export interface ShotList {
  rows: ShotRow[];
  done: number;
  total: number;
  /** The rows still to take first, then the taken ones (the order the list is shown in). */
  missing: ShotRow[];
  taken: ShotRow[];
}

/** The n-th shot of a category is taken once the category holds more than n photos of the phase. */
function listOf(shots: readonly ShotSpec[], photos: readonly PhotoRecord[], keep: (p: PhotoRecord) => boolean): ShotList {
  const counts = new Map<string, number>();
  for (const p of photos) if (keep(p)) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
  const seen = new Map<string, number>();
  const rows = shots.map((shot) => {
    const nth = seen.get(shot.cat) ?? 0;
    seen.set(shot.cat, nth + 1);
    return { shot, done: (counts.get(shot.cat) ?? 0) > nth };
  });
  return { rows, done: rows.filter((r) => r.done).length, total: rows.length, missing: rows.filter((r) => !r.done), taken: rows.filter((r) => r.done) };
}

export interface VisitList extends ShotList {
  visit: VisitInfo;
}

export interface Checklist {
  /** `plain`: no photo has a place yet (an old case, or nothing placed), so the one old list of the specialty is shown as it always was. */
  mode: 'plain' | 'phased';
  /** The old single list (every photo counts, whatever its phase); the only list in `plain` mode. */
  all: ShotList;
  start: ShotList;
  final: ShotList;
  /** The fixed shots of a visit (empty = a "during" phase has no fixed list: only its count is shown). */
  duringShots: ShotSpec[];
  /** Every visit with a photo, with its own list when the specialty has fixed visit shots. */
  visits: VisitList[];
  /** The photos taken during treatment, and in how many visits. */
  duringPhotos: number;
}

export function checklistOf(shots: readonly ShotSpec[], cats: readonly PhotoCategory[], photos: readonly PhotoRecord[], visits: readonly VisitInfo[]): Checklist {
  const usable = photos.filter(takesPart);
  const all = listOf(shots, usable, () => true);
  const placed = usable.some((p) => p.phase);
  const startShots = shots.filter((s) => phasesOfShot(s, cats).includes('s'));
  const finalShots = shots.filter((s) => phasesOfShot(s, cats).includes('f'));
  const duringShots = shots.filter((s) => phasesOfShot(s, cats).includes('d'));
  return {
    mode: placed ? 'phased' : 'plain',
    all,
    start: listOf(startShots, usable, (p) => p.phase === 's'),
    final: listOf(finalShots, usable, (p) => p.phase === 'f'),
    duringShots,
    visits: visits.map((v) => ({ visit: v, ...listOf(duringShots, usable, (p) => p.phase === 'd' && visitIdOf(p) === v.id) })),
    duringPhotos: usable.filter((p) => p.phase === 'd').length,
  };
}
